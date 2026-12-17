const { app, BrowserWindow, ipcMain, Menu, session, shell, dialog } = require("electron");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { autoUpdater } = require("electron-updater");
const log = require("electron-log");
const { spawn } = require("child_process");
const fs = require("fs-extra");
const Store = require("electron-store").default;
const secureStore = require("./secureStore");
const { waitForBackendHealth } = require("./backendHealth");
const { readStatus: readUpdateWorkerStatus } = require("./updateWorkerState");
const {
  validateDatabaseUrl,
  validatePostgresCaCertificate,
} = require("./secureConfig");

const isDev = !app.isPackaged;

if (process.platform === "win32") {
  app.setAppUserModelId("com.smartstock.pos");
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else if (secureSetupWindow && !secureSetupWindow.isDestroyed()) {
    secureSetupWindow.show();
    secureSetupWindow.focus();
  }
});

/* ======================================================
   🔐 CONFIG
====================================================== */
const FORCE_UPDATE = false;
const UPDATE_CHANNEL = process.env.UPDATE_CHANNEL || "latest";

const BACKEND_PORT = 3333;
const HEALTH_URL = `http://127.0.0.1:${BACKEND_PORT}/api/health`;

let mainWindow;
let splashWindow;
let secureSetupWindow;
let secureSetupOptions;
let secureSetupRecoveryConfig = null;
let secureSetupSaved = false;
let backendProcess;
let backendSpawnError = null;
let backendOutput = "";
let updateWindow;

let updateState = "idle";
let updateStatus = { state: "idle", current: app.getVersion() };
let updateTimeout;
let updateWorkerPoll;
let updateWorkerStatusStartedAt = 0;
let updateWorkerCacheLoadStarted = false;

app.isQuitting = false;

/* ======================================================
   🪵 LOGGER
====================================================== */
log.transports.file.level = "info";
autoUpdater.logger = log;
log.info("SmartStock Electron process started", { packaged: app.isPackaged });

/* ======================================================
   💾 STORE
====================================================== */
const appStore = new Store();

/* ======================================================
   🎨 ICON
====================================================== */
function getIcon() {
  if (process.platform === "win32") return path.join(__dirname, "icon.ico");
  if (process.platform === "darwin") return path.join(__dirname, "icon.icns");
  return path.join(__dirname, "icon.png");
}

/* ======================================================
   🧭 MENU
====================================================== */
function buildMenu() {
  const labels = {
    checking: "Checking for Updates…",
    available: "Update Available",
    downloading: "Downloading Update…",
    downloaded: "Restart to Install Update",
  };
  const updateItem = {
    label: labels[updateState] || "Check for Updates",
    click: () => {
      createUpdateWindow();
      if (updateState === "idle") startUpdateCheck();
    },
  };

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: "SmartStock",
      submenu: [updateItem, { type: "separator" }, { role: "quit" }]
    }
  ]));
}

/* ======================================================
   🖥 SPLASH
====================================================== */
function createSplash() {
  splashWindow = new BrowserWindow({
    width: 960,
    height: 540,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    icon: getIcon(),
    webPreferences: {
      preload: path.join(__dirname, "splashPreload.js"),
      contextIsolation: true
    }
  });

  splashWindow.loadFile(path.join(__dirname, "splash.html"));
}

function getSplashPreference() {
  const cachedPreference = appStore.get("splashEnabled", true) !== false;

  return new Promise((resolve) => {
    const request = http.get(
      `http://127.0.0.1:${BACKEND_PORT}/api/public/auth-experience`,
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          log.warn("Splash preference request returned:", response.statusCode);
          resolve(cachedPreference);
          return;
        }
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => {
          try {
            const content = JSON.parse(body);
            resolve(typeof content.showSplash === "boolean"
              ? content.showSplash
              : cachedPreference);
          } catch (error) {
            log.warn("Could not read splash preference:", error.message);
            resolve(cachedPreference);
          }
        });
      }
    );

    request.setTimeout(3000, () => request.destroy(new Error("Splash preference request timed out")));
    request.on("error", (error) => {
      log.warn("Could not load splash preference; using the saved setting:", error.message);
      resolve(cachedPreference);
    });
  });
}

function sendSplash(data) {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send("boot-status", data);
  }
}

function getStoredDatabaseUrl(config) {
  return config.SMARTSTOCK_DATABASE_URL
    || process.env.SMARTSTOCK_DATABASE_URL
    || process.env.DATABASE_URL
    || null;
}

function getBundledPostgresCa() {
  const caPath = path.resolve(__dirname, "../prod-ca-2021.crt");
  try {
    return fs.readFileSync(caPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error("The bundled PostgreSQL CA certificate cannot be read.");
  }
}

function getDatabaseMode(config) {
  if (config.SMARTSTOCK_DATABASE_MODE === "sqlite") return "sqlite";
  if (config.SMARTSTOCK_DATABASE_MODE === "postgres") return "postgres";
  return getStoredDatabaseUrl(config) ? "postgres" : "sqlite";
}

function getSetupOptions(config) {
  const databaseUrl = getStoredDatabaseUrl(config);
  const databaseMode = getDatabaseMode(config);
  let hasExistingDatabase = false;
  let databaseError = null;
  if (databaseUrl) {
    try {
      validateDatabaseUrl(databaseUrl);
      hasExistingDatabase = true;
    } catch {
      if (databaseMode === "postgres") {
        databaseError = "The configured PostgreSQL URL is invalid. Enter a replacement or choose offline SQLite.";
      }
    }
  } else if (databaseMode === "postgres") {
    databaseError = "PostgreSQL is selected, but no connection URL is available.";
  }
  return {
    hasExistingDatabase,
    hasExistingPostgresCa: Boolean(
      config.SMARTSTOCK_PGSSL_CA ||
      process.env.SMARTSTOCK_PGSSL_CA ||
      process.env.PGSSL_CA ||
      getBundledPostgresCa()
    ),
    databaseMode,
    databaseError,
  };
}

function openSecureSetup(options) {
  secureSetupOptions = options;
  secureSetupSaved = false;

  return new Promise((resolve, reject) => {
    let loadFailure = null;
    const failLoad = (reason) => {
      if (loadFailure) return;
      loadFailure = new Error(
        "Secure setup could not be displayed. Check the installation and try again."
      );
      log.error("Secure setup failed to load:", reason);
      if (secureSetupWindow && !secureSetupWindow.isDestroyed()) {
        secureSetupWindow.close();
      }
    };

    secureSetupWindow = new BrowserWindow({
      width: 720,
      height: 700,
      minWidth: 620,
      minHeight: 620,
      resizable: true,
      title: "Secure setup - SmartStock POS",
      icon: getIcon(),
      webPreferences: {
        preload: path.join(__dirname, "secureSetupPreload.js"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        devTools: isDev,
      },
    });

    secureSetupWindow
      .loadFile(path.join(__dirname, "secureSetup.html"))
      .catch((error) => failLoad(error.message));
    secureSetupWindow.webContents.once(
      "did-fail-load",
      (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
        if (isMainFrame) {
          failLoad(`${errorCode}: ${errorDescription}`);
        }
      }
    );
    secureSetupWindow.webContents.once("did-finish-load", () => {
      log.info("Secure setup window loaded");
    });
    secureSetupWindow.on("closed", () => {
      secureSetupWindow = null;
      secureSetupOptions = null;
      if (loadFailure) {
        reject(loadFailure);
      } else {
        resolve(secureSetupSaved);
      }
    });
  });
}

function getBackendEnvironment(secureConfig) {
  const jwtSecret = secureConfig.SMARTSTOCK_JWT_SECRET
    || process.env.SMARTSTOCK_JWT_SECRET
    || process.env.JWT_SECRET;
  if (!jwtSecret || !String(jwtSecret).trim()) {
    throw new Error("SmartStock has no authentication signing key. Complete secure setup and try again.");
  }

  const databaseMode = getDatabaseMode(secureConfig);
  const configuredDatabaseUrl = databaseMode === "sqlite"
    ? null
    : getStoredDatabaseUrl(secureConfig);
  const databaseUrl = configuredDatabaseUrl
    ? validateDatabaseUrl(configuredDatabaseUrl)
    : null;
  if (databaseMode === "postgres" && !databaseUrl) {
    throw new Error("PostgreSQL is selected, but no valid database URL is configured.");
  }

  const backendEnv = {
    ...process.env,
    PORT: String(BACKEND_PORT),
    APP_DATA: process.env.SMARTSTOCK_APP_DATA || process.env.APP_DATA || app.getPath("userData"),
    ELECTRON_RUN: "true",
    SMARTSTOCK_DEV_MODE: isDev ? "true" : "false",
    SMARTSTOCK_DATABASE_MODE: databaseMode,
    SMARTSTOCK_JWT_SECRET: jwtSecret,
    JWT_SECRET: jwtSecret,
    SMARTSTOCK_DATABASE_URL: databaseUrl || undefined,
    DATABASE_URL: databaseUrl || undefined,
    SMARTSTOCK_CLIENT_ORIGIN: secureConfig.SMARTSTOCK_CLIENT_ORIGIN || process.env.SMARTSTOCK_CLIENT_ORIGIN,
    SMARTSTOCK_CLOUDINARY_CLOUD_NAME: secureConfig.SMARTSTOCK_CLOUDINARY_CLOUD_NAME || process.env.SMARTSTOCK_CLOUDINARY_CLOUD_NAME,
    SMARTSTOCK_CLOUDINARY_API_KEY: secureConfig.SMARTSTOCK_CLOUDINARY_API_KEY || process.env.SMARTSTOCK_CLOUDINARY_API_KEY,
    SMARTSTOCK_CLOUDINARY_API_SECRET: secureConfig.SMARTSTOCK_CLOUDINARY_API_SECRET || process.env.SMARTSTOCK_CLOUDINARY_API_SECRET,
    ZOHO_ACCOUNTS_HOST: secureConfig.ZOHO_ACCOUNTS_HOST || process.env.ZOHO_ACCOUNTS_HOST,
    ZOHO_CLIENT_ID: secureConfig.ZOHO_CLIENT_ID || process.env.ZOHO_CLIENT_ID,
    ZOHO_CLIENT_SECRET: secureConfig.ZOHO_CLIENT_SECRET || process.env.ZOHO_CLIENT_SECRET,
    ZOHO_FROM: secureConfig.ZOHO_FROM || process.env.ZOHO_FROM,
    ZOHO_MAIL_HOST: secureConfig.ZOHO_MAIL_HOST || process.env.ZOHO_MAIL_HOST,
    ZOHO_REDIRECT_URI: secureConfig.ZOHO_REDIRECT_URI || process.env.ZOHO_REDIRECT_URI,
    ZOHO_REFRESH_TOKEN: secureConfig.ZOHO_REFRESH_TOKEN || process.env.ZOHO_REFRESH_TOKEN,
    SMARTSTOCK_POSTGRES_ONLINE: secureConfig.SMARTSTOCK_POSTGRES_ONLINE || process.env.SMARTSTOCK_POSTGRES_ONLINE,
    SMARTSTOCK_PGSSL: secureConfig.SMARTSTOCK_PGSSL || process.env.SMARTSTOCK_PGSSL,
    SMARTSTOCK_PGSSL_CA: secureConfig.SMARTSTOCK_PGSSL_CA
      || process.env.SMARTSTOCK_PGSSL_CA
      || process.env.PGSSL_CA,
    SMARTSTOCK_PGSSL_REJECT_UNAUTHORIZED: secureConfig.SMARTSTOCK_PGSSL_REJECT_UNAUTHORIZED || process.env.SMARTSTOCK_PGSSL_REJECT_UNAUTHORIZED,
  };

  return backendEnv;
}

function redactBackendOutput(output, env) {
  let text = String(output);
  const secretValues = Object.entries(env)
    .filter(([key, value]) =>
      /SECRET|PASSWORD|TOKEN|DATABASE_URL|API_KEY|PRIVATE_KEY|PGSSL_CA/i.test(key) &&
      typeof value === "string" &&
      value.length > 0
    )
    .map(([, value]) => value)
    .sort((left, right) => right.length - left.length);

  for (const secret of secretValues) {
    text = text.split(secret).join("[REDACTED]");
  }
  return text;
}

function recordBackendOutput(level, output, env) {
  const text = redactBackendOutput(output, env);
  backendOutput = `${backendOutput}${text}`.slice(-2000);
  log[level](level === "error" ? "[BACKEND ERROR]" : "[BACKEND]", text);
}

/* ======================================================
   🖥 MAIN WINDOW (FIXED)
====================================================== */
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    icon: getIcon(),
    backgroundColor: "#0f172a",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      devTools: isDev
    }
  });

  if (isDev) {
    mainWindow.loadURL("http://localhost:5173");
  } else {
    const indexPath = path.join(
      process.resourcesPath,
      "app.asar.unpacked",
      "client",
      "dist",
      "index.html"
    );

    if (!fs.existsSync(indexPath)) {
      log.error("❌ UI build missing:", indexPath);
      app.quit();
      return;
    }

    mainWindow.loadFile(indexPath);
  }

  // 🔥 CRITICAL: wait for FULL load
  mainWindow.webContents.once("did-finish-load", () => {
    log.info("✅ UI fully loaded");

    setTimeout(() => {
      if (!FORCE_UPDATE) {
        if (splashWindow && !splashWindow.isDestroyed()) {
          splashWindow.close();
        }

        mainWindow.show();
      }
    }, 300); // buffer for React hydration
  });

  mainWindow.webContents.on("did-fail-load", (e, code, desc) => {
    log.error("❌ UI failed to load:", code, desc);
  });

  if (isDev) mainWindow.webContents.openDevTools({ mode: "detach" });
}

/* ======================================================
   🔄 UPDATE CHECK
====================================================== */
function setUpdateWindowStatus(status) {
  updateStatus = status;
  if (
    updateWindow &&
    !updateWindow.isDestroyed() &&
    !updateWindow.webContents.isLoading()
  ) {
    updateWindow.webContents.send("update-status", status);
  }
}

function clearUpdateTimeout() {
  clearTimeout(updateTimeout);
  updateTimeout = null;
}

function handleUpdaterError(error) {
  log.error("Updater error:", error);
  clearUpdateTimeout();
  updateState = "idle";
  buildMenu();
  setUpdateWindowStatus({
    state: "error",
    current: app.getVersion(),
    message: error instanceof Error && error.message
      ? error.message
      : "The update could not be checked. Check your connection and try again.",
  });
  sendSplash({ status: "Update failed", progress: 0 });
}

function formatReleaseNotes(notes) {
  if (typeof notes === "string") return notes;
  if (!Array.isArray(notes)) return "";
  return notes
    .map((note) => (typeof note === "string" ? note : note?.note))
    .filter((note) => typeof note === "string" && note.trim())
    .join("\n\n");
}

function stopUpdateWorkerPolling() {
  if (updateWorkerPoll) clearInterval(updateWorkerPoll);
  updateWorkerPoll = null;
  updateWorkerCacheLoadStarted = false;
}

function syncUpdateWorkerStatus(version) {
  let status;
  try {
    status = readUpdateWorkerStatus(app.getPath("userData"));
  } catch (error) {
    log.error("Could not read background updater status:", error);
    stopUpdateWorkerPolling();
    handleUpdaterError(error);
    return;
  }

  if (!status || status.updatedAt < updateWorkerStatusStartedAt) return;

  if (status.state === "downloading" && status.version === version) {
    updateState = "downloading";
    buildMenu();
    setUpdateWindowStatus({
      state: "downloading",
      current: app.getVersion(),
      version,
      percent: Math.max(0, Math.min(100, status.percent || 0)),
      notes: updateStatus.notes,
    });
    sendSplash({
      status: `Downloading ${Math.round(status.percent || 0)}%`,
      progress: status.percent || 0,
    });
    return;
  }

  if (status.state === "downloaded" && status.version === version) {
    if (updateWorkerCacheLoadStarted) return;
    updateWorkerCacheLoadStarted = true;
    try {
      Promise.resolve(autoUpdater.downloadUpdate()).catch((error) => {
        stopUpdateWorkerPolling();
        handleUpdaterError(error);
      });
    } catch (error) {
      stopUpdateWorkerPolling();
      handleUpdaterError(error);
    }
    return;
  }

  if (status.state === "up-to-date") {
    stopUpdateWorkerPolling();
    updateState = "idle";
    buildMenu();
    setUpdateWindowStatus({
      state: "up-to-date",
      current: app.getVersion(),
    });
    return;
  }

  if (status.state === "error") {
    stopUpdateWorkerPolling();
    handleUpdaterError(new Error(status.message || "The background update failed."));
  }
}

function launchBackgroundUpdateWorker(version) {
  stopUpdateWorkerPolling();
  const stateDirectory = app.getPath("userData");
  updateWorkerStatusStartedAt = Date.now() - 1;

  const workerEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      !/(SECRET|PASSWORD|TOKEN|DATABASE_URL|API_KEY|PRIVATE_KEY|PGSSL_CA)/i.test(key)
    ),
  );
  delete workerEnv.ELECTRON_RUN_AS_NODE;
  workerEnv.SMARTSTOCK_UPDATE_WORKER = "1";
  workerEnv.SMARTSTOCK_UPDATE_STATE_DIR = stateDirectory;
  workerEnv.SMARTSTOCK_UPDATE_CHANNEL = UPDATE_CHANNEL;

  const worker = spawn(process.execPath, [], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: workerEnv,
  });
  worker.on("error", (error) => {
    stopUpdateWorkerPolling();
    handleUpdaterError(error);
  });
  worker.on("exit", (code, signal) => {
    if (code === 0 || !updateWorkerPoll) return;
    stopUpdateWorkerPolling();
    handleUpdaterError(new Error(
      `The background updater exited unexpectedly${signal ? ` (${signal})` : ` (code ${code})`}.`
    ));
  });
  worker.unref();

  updateWorkerPoll = setInterval(
    () => syncUpdateWorkerStatus(version),
    750,
  );
  updateWorkerPoll.unref();
}

function startUpdateCheck() {
  if (isDev) {
    setUpdateWindowStatus({
      state: "error",
      current: app.getVersion(),
      message: "Update checks are available in the installed app.",
    });
    return;
  }
  if (updateState !== "idle") return;

  updateState = "checking";
  buildMenu();
  setUpdateWindowStatus({
    state: "checking",
    current: app.getVersion(),
  });
  clearUpdateTimeout();
  updateTimeout = setTimeout(() => {
    if (updateState !== "checking") return;
    updateState = "idle";
    buildMenu();
    setUpdateWindowStatus({
      state: "error",
      current: app.getVersion(),
      message: "The update check timed out. Check your connection and try again.",
    });
    sendSplash({ status: "Update check timed out", progress: 0 });
  }, 60000);

  try {
    const check = autoUpdater.checkForUpdates();
    check?.catch((error) => {
      if (updateState === "checking") handleUpdaterError(error);
      else log.error("Update check request rejected:", error);
    });
  } catch (error) {
    handleUpdaterError(error);
  }
}

/* ======================================================
   🔒 AUTO UPDATER
====================================================== */
if (!isDev) {
  autoUpdater.channel = UPDATE_CHANNEL;
  autoUpdater.autoDownload = false;

  autoUpdater.on("checking-for-update", () => {
    updateState = "checking";
    buildMenu();
    setUpdateWindowStatus({
      state: "checking",
      current: app.getVersion(),
    });
    sendSplash({ status: "Checking updates…", progress: 10 });
  });

  autoUpdater.on("update-available", info => {
    clearUpdateTimeout();
    updateState = "available";
    buildMenu();
    setUpdateWindowStatus({
      state: "available",
      current: app.getVersion(),
      version: info.version,
      notes: formatReleaseNotes(info.releaseNotes),
    });
    sendSplash({ status: `Update v${info.version}`, progress: 20 });
    updateState = "downloading";
    buildMenu();
    setUpdateWindowStatus({
      state: "downloading",
      current: app.getVersion(),
      version: info.version,
      percent: 0,
      notes: updateStatus.notes,
    });
    try {
      launchBackgroundUpdateWorker(info.version);
    } catch (error) {
      handleUpdaterError(error);
    }
  });

  autoUpdater.on("download-progress", p => {
    updateState = "downloading";
    buildMenu();
    setUpdateWindowStatus({
      state: "downloading",
      current: app.getVersion(),
      version: updateStatus.version,
      percent: Math.max(0, Math.min(100, Math.round(p.percent))),
      notes: updateStatus.notes,
    });
    sendSplash({
      status: `Downloading ${Math.round(p.percent)}%`,
      progress: p.percent
    });
  });

  autoUpdater.on("update-downloaded", () => {
    clearUpdateTimeout();
    stopUpdateWorkerPolling();
    updateState = "downloaded";
    buildMenu();
    setUpdateWindowStatus({
      state: "downloaded",
      current: app.getVersion(),
      version: updateStatus.version,
      percent: 100,
      notes: updateStatus.notes,
    });
    sendSplash({ status: "Ready to install", progress: 100 });

    if (FORCE_UPDATE) autoUpdater.quitAndInstall();
  });

  autoUpdater.on("update-not-available", () => {
    clearUpdateTimeout();
    updateState = "idle";
    buildMenu();
    setUpdateWindowStatus({
      state: "up-to-date",
      current: app.getVersion(),
    });
    sendSplash({ status: "Up to date", progress: 100 });
  });

  autoUpdater.on("error", err => {
    handleUpdaterError(err);
  });
}

/* ======================================================
   ⬆️ UPDATE WINDOW
====================================================== */
function createUpdateWindow() {
  if (updateWindow && !updateWindow.isDestroyed()) {
    if (updateWindow.isMinimized()) updateWindow.restore();
    updateWindow.show();
    updateWindow.focus();
    return updateWindow;
  }

  const window = new BrowserWindow({
    width: 520,
    height: 420,
    resizable: false,
    icon: getIcon(),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "updatePreload.js")
    }
  });

  updateWindow = window;
  window.webContents.once("did-finish-load", () => {
    if (!window.isDestroyed()) {
      window.webContents.send("update-status", updateStatus);
    }
  });
  window.webContents.on("did-fail-load", (_event, code, description) => {
    log.error("Update window failed to load:", code, description);
  });
  window.loadFile(path.join(__dirname, "update.html")).catch((error) => {
    log.error("Could not open update window:", error);
  });
  window.on("closed", () => {
    if (updateWindow === window) updateWindow = null;
  });
  return window;
}

/* ======================================================
   🔌 BACKEND ENTRY
====================================================== */
function getBackendEntry() {
  return isDev
    ? path.join(__dirname, "..", "server", "server.js")
    : path.join(app.getAppPath(), "server", "server.js");
}

function getBackendWorkingDirectory() {
  return isDev
    ? path.dirname(getBackendEntry())
    : process.resourcesPath;
}

/* ======================================================
   🏥 HEALTH CHECK
====================================================== */
/* ======================================================
   🚀 START BACKEND
====================================================== */
async function startBackend() {
  if (backendProcess) return;

  const entry = getBackendEntry();

  if (!fs.existsSync(entry)) {
    log.error("❌ Backend missing:", entry);
    app.quit();
    return;
  }

  sendSplash({ status: "Starting backend…", progress: 30 });

  let secureConfig = secureStore.getAll();
  let jwtSecret = secureConfig.SMARTSTOCK_JWT_SECRET
    || process.env.SMARTSTOCK_JWT_SECRET
    || process.env.JWT_SECRET;
  if (!jwtSecret || !String(jwtSecret).trim()) {
    jwtSecret = crypto.randomBytes(48).toString("base64url");
    secureStore.save("SMARTSTOCK_JWT_SECRET", jwtSecret);
    secureConfig = { ...secureConfig, SMARTSTOCK_JWT_SECRET: jwtSecret };
  }
  const backendEnv = getBackendEnvironment(secureConfig);

  delete backendEnv.ELECTRON_RUN_AS_NODE;
  backendEnv.ELECTRON_RUN_AS_NODE = "1";
  backendSpawnError = null;
  backendProcess = spawn(process.execPath, [entry], {
    cwd: getBackendWorkingDirectory(),
    stdio: ["ignore", "pipe", "pipe"],
    env: backendEnv,
  });

  backendProcess.stdout.on("data", d =>
    recordBackendOutput("info", d, backendEnv)
  );

  backendProcess.stderr.on("data", d =>
    recordBackendOutput("error", d, backendEnv)
  );
  backendProcess.on("error", error => {
    backendSpawnError = error;
    log.error("Backend process could not start:", error);
  });
  backendProcess.on("exit", code => {
    if (!app.isQuitting) log.error("Backend exited unexpectedly:", code);
  });

  await waitForBackendHealth({
    url: HEALTH_URL,
    timeoutMs: 60000,
    backendProcess,
    getSpawnError: () => backendSpawnError,
    getBackendOutput: () => backendOutput,
  });

  log.info("✅ Backend ready");
  sendSplash({ status: "Backend ready", progress: 70 });
  return true;
}

/* ======================================================
   🧠 APP BOOT
====================================================== */
app.whenReady().then(async () => {
  try {
    const currentVersion = app.getVersion();
    const savedVersion = appStore.get("version");

    if (savedVersion !== currentVersion) {
      await session.defaultSession.clearCache();
      await session.defaultSession.clearStorageData();

      appStore.set("version", currentVersion);
      log.info("✅ Cache cleared");
    }
  } catch (err) {
    log.error("Cache clear failed:", err.message);
  }

  const secureConfigResult = secureStore.getAllRecoverably();
  const initialConfig = secureConfigResult.values;
  const recoveringSecureConfig = secureConfigResult.failedKeys.length > 0;
  secureSetupRecoveryConfig = recoveringSecureConfig ? initialConfig : null;
  const existingJwtSecret = initialConfig.SMARTSTOCK_JWT_SECRET
    || process.env.SMARTSTOCK_JWT_SECRET
    || process.env.JWT_SECRET;
  const setupOptions = getSetupOptions(initialConfig);
  if (recoveringSecureConfig) {
    setupOptions.recoverSecureConfig = true;
    setupOptions.recoveryNotice =
      "Some saved secure settings cannot be decrypted on this device or OS account. Confirm or re-enter the PostgreSQL connection. Saving backs up the old encrypted settings; local SQLite records are not erased. You may need to sign in again.";
  }
  if (!existingJwtSecret && !recoveringSecureConfig) {
    const jwtSecret = crypto.randomBytes(48).toString("base64url");
    secureStore.save("SMARTSTOCK_JWT_SECRET", jwtSecret);
  }
  if (setupOptions.databaseError || recoveringSecureConfig) {
    log.info("Secure setup is required");
    const saved = await openSecureSetup(setupOptions);
    if (!saved) {
      app.quit();
      return;
    }
  }

  buildMenu();
  if (appStore.get("splashEnabled", true) !== false) createSplash();

  sendSplash({ status: "Launching SmartStock…", progress: 5 });

  if (!isDev) startUpdateCheck();

  const backendReady = await startBackend();
  if (!backendReady) return;

  const splashEnabled = await getSplashPreference();
  appStore.set("splashEnabled", splashEnabled);
  if (splashEnabled && (!splashWindow || splashWindow.isDestroyed())) {
    createSplash();
  } else if (!splashEnabled && splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
  }

  sendSplash({ status: "Loading interface…", progress: 90 });

  createMainWindow();
}).catch(err => {
  const message = err instanceof Error
    ? err.message
    : "An unexpected startup error occurred.";
  log.error("Application startup failed:", message);
  dialog.showErrorBox("SmartStock could not start", message);
  app.quit();
});

/* ======================================================
   🔔 IPC
====================================================== */
ipcMain.handle("secure-setup:get-options", (event) => {
  if (!secureSetupWindow || event.sender !== secureSetupWindow.webContents) {
    throw new Error("Secure setup is no longer available.");
  }
  return secureSetupOptions;
});

ipcMain.handle("secure-setup:save", (event, settings) => {
  if (!secureSetupWindow || event.sender !== secureSetupWindow.webContents) {
    throw new Error("Secure setup is no longer available.");
  }
  if (!settings || settings.databaseMode !== "postgres") {
    throw new Error("PostgreSQL is required for administrator sign-in.");
  }

  const recoveringSecureConfig = secureSetupOptions.recoverSecureConfig === true;
  const existingConfig = recoveringSecureConfig
    ? secureSetupRecoveryConfig || {}
    : secureStore.getAll();
  const values = {
    SMARTSTOCK_DATABASE_MODE: "postgres",
  };
  const existingUrl = settings.useExistingDatabase
    ? getStoredDatabaseUrl(existingConfig)
    : null;
  const databaseUrl = validateDatabaseUrl(existingUrl || settings.databaseUrl);
  values.SMARTSTOCK_DATABASE_URL = databaseUrl;

  const removeKeys = [];
  const existingCa = settings.useExistingPostgresCa
    ? existingConfig.SMARTSTOCK_PGSSL_CA
      || process.env.SMARTSTOCK_PGSSL_CA
      || process.env.PGSSL_CA
      || getBundledPostgresCa()
    : null;
  const caCertificate = settings.databaseCa
    ? validatePostgresCaCertificate(settings.databaseCa)
    : null;
  if (caCertificate) {
    values.SMARTSTOCK_PGSSL_CA = caCertificate;
  } else if (existingCa) {
    values.SMARTSTOCK_PGSSL_CA = existingCa;
  } else {
    removeKeys.push("SMARTSTOCK_PGSSL_CA");
  }

  const jwtSecret = existingConfig.SMARTSTOCK_JWT_SECRET
    || process.env.SMARTSTOCK_JWT_SECRET
    || process.env.JWT_SECRET;
  if (!jwtSecret || !String(jwtSecret).trim()) {
    values.SMARTSTOCK_JWT_SECRET = crypto.randomBytes(48).toString("base64url");
  }

  if (recoveringSecureConfig) {
    const recoveredConfig = { ...existingConfig, ...values };
    for (const key of removeKeys) {
      delete recoveredConfig[key];
    }
    secureStore.replaceAll(recoveredConfig);
    secureSetupRecoveryConfig = null;
  } else {
    secureStore.saveMany(values, removeKeys);
  }
  secureSetupSaved = true;
  secureSetupWindow.close();
  return { saved: true };
});

ipcMain.on("install-update", () => {
  autoUpdater.quitAndInstall();
});

ipcMain.handle("check-for-updates", (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("The SmartStock window is not available.");
  }
  createUpdateWindow();
  startUpdateCheck();
  return { state: updateState };
});

ipcMain.handle("update-window:check", (event) => {
  if (!updateWindow || event.sender !== updateWindow.webContents) {
    throw new Error("The update window is not available.");
  }
  startUpdateCheck();
  return { state: updateState };
});

ipcMain.handle("update-window:install", (event) => {
  if (!updateWindow || event.sender !== updateWindow.webContents) {
    throw new Error("The update window is not available.");
  }
  if (updateState !== "downloaded") {
    throw new Error("There is no downloaded update to install.");
  }
  autoUpdater.quitAndInstall();
  return { started: true };
});

ipcMain.handle("set-splash-enabled", (_event, enabled) => {
  if (typeof enabled !== "boolean") {
    throw new TypeError("Splash setting must be a boolean");
  }
  appStore.set("splashEnabled", enabled);
  return { enabled };
});

function getAdminDeviceSetupKey(adminId) {
  if (
    typeof adminId !== "string" ||
    !adminId.trim() ||
    adminId.length > 200
  ) {
    throw new TypeError("Invalid administrator identity.");
  }
  return `initializedAdminDevices.${encodeURIComponent(adminId)}`;
}

function assertMainWindowSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("Device setup is unavailable.");
  }
}

ipcMain.handle("device-setup:has", (event, adminId) => {
  assertMainWindowSender(event);
  return appStore.get(getAdminDeviceSetupKey(adminId), false) === true;
});

ipcMain.handle("device-setup:complete", (event, adminId) => {
  assertMainWindowSender(event);
  appStore.set(getAdminDeviceSetupKey(adminId), true);
  return { complete: true };
});

function validateStoredToken(token) {
  if (typeof token !== "string" || !token.trim() || token.length > 8192) {
    throw new TypeError("Invalid authentication token.");
  }
  return token;
}

function assertOfflineScannerGrant(grant) {
  const user = grant?.user;
  const now = Date.now();
  const maxLifetime = 24 * 60 * 60 * 1000;
  if (
    !user ||
    typeof user.id !== "string" ||
    typeof user.adminId !== "string" ||
    typeof user.storeId !== "string" ||
    user.role?.toLowerCase() !== "admin" ||
    !Number.isFinite(grant.issuedAt) ||
    !Number.isFinite(grant.expiresAt) ||
    grant.issuedAt > now + 60_000 ||
    grant.expiresAt <= now ||
    grant.expiresAt - grant.issuedAt > maxLifetime
  ) {
    throw new TypeError("Invalid or expired offline scanner grant.");
  }
  return {
    user: {
      id: user.id,
      name: String(user.name || user.email || "Store administrator").slice(0, 200),
      email: String(user.email || "").slice(0, 320),
      role: "admin",
      adminId: user.adminId,
      storeId: user.storeId,
      storeName: String(user.storeName || "").slice(0, 200),
      permissions: [],
    },
    issuedAt: grant.issuedAt,
    expiresAt: grant.expiresAt,
  };
}

ipcMain.handle("auth-token:save", (event, token) => {
  assertMainWindowSender(event);
  secureStore.save("SMARTSTOCK_AUTH_TOKEN", validateStoredToken(token));
  return { saved: true };
});

ipcMain.handle("auth-token:load", (event) => {
  assertMainWindowSender(event);
  return secureStore.load("SMARTSTOCK_AUTH_TOKEN");
});

ipcMain.handle("auth-token:clear", (event) => {
  assertMainWindowSender(event);
  secureStore.remove("SMARTSTOCK_AUTH_TOKEN");
  return { cleared: true };
});

ipcMain.handle("offline-session:save", (event, token) => {
  assertMainWindowSender(event);
  secureStore.save("SMARTSTOCK_OFFLINE_SESSION_TOKEN", validateStoredToken(token));
  return { saved: true };
});

ipcMain.handle("offline-session:load", (event) => {
  assertMainWindowSender(event);
  return secureStore.load("SMARTSTOCK_OFFLINE_SESSION_TOKEN");
});

ipcMain.handle("offline-session:clear", (event) => {
  assertMainWindowSender(event);
  secureStore.remove("SMARTSTOCK_OFFLINE_SESSION_TOKEN");
  return { cleared: true };
});

ipcMain.handle("offline-scanner-grant:save", (event, grant) => {
  assertMainWindowSender(event);
  secureStore.save(
    "SMARTSTOCK_OFFLINE_SCANNER_GRANT",
    JSON.stringify(assertOfflineScannerGrant(grant)),
  );
  return { saved: true };
});

ipcMain.handle("offline-scanner-grant:load", (event) => {
  assertMainWindowSender(event);
  const value = secureStore.load("SMARTSTOCK_OFFLINE_SCANNER_GRANT");
  if (!value) return null;
  let grant;
  try {
    grant = JSON.parse(value);
  } catch {
    throw new Error("The stored offline scanner grant is invalid.");
  }
  try {
    return assertOfflineScannerGrant(grant);
  } catch {
    secureStore.remove("SMARTSTOCK_OFFLINE_SCANNER_GRANT");
    return null;
  }
});

ipcMain.handle("offline-scanner-grant:clear", (event) => {
  assertMainWindowSender(event);
  secureStore.remove("SMARTSTOCK_OFFLINE_SCANNER_GRANT");
  return { cleared: true };
});

ipcMain.handle("open-payment-url", async (_event, target) => {
  let url;
  try {
    url = new URL(String(target));
  } catch {
    throw new Error("Invalid payment checkout URL");
  }
  const allowedDomains = ["stripe.com", "paystack.com", "pesapal.com"];
  const allowedHost = allowedDomains.some(
    (domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`)
  );
  if (url.protocol !== "https:" || !allowedHost || url.username || url.password) {
    throw new Error("Payment checkout URL is not from a trusted provider");
  }
  await shell.openExternal(url.toString());
  return { opened: true };
});

ipcMain.handle("open-mobile-download-url", async (_event, target) => {
  let url;
  try {
    url = new URL(String(target));
  } catch {
    throw new Error("Invalid mobile app download URL");
  }
  const allowedHosts = ["github.com", "objects.githubusercontent.com", "play.google.com"];
  const approvedWebsiteDownload =
    url.host === "smartstock-manager.pages.dev" &&
    ["/download/", "/downloads/smartstock.apk"].includes(url.pathname) &&
    !url.search && !url.hash;
  if (url.protocol !== "https:" ||
      (!allowedHosts.includes(url.hostname) && !approvedWebsiteDownload) ||
      url.username || url.password) {
    throw new Error("Mobile app downloads must use an approved HTTPS host");
  }
  await shell.openExternal(url.toString());
  return { opened: true };
});

/* ======================================================
   🧹 CLEAN EXIT
====================================================== */
app.on("before-quit", () => {
  app.isQuitting = true;
  backendProcess?.kill("SIGTERM");
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});