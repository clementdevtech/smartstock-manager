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
let secureSetupSaved = false;
let backendProcess;
let updateWindow;

let updateState = "idle";
let downloadProgress = 0;
let updateTimeout;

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
  return path.join(__dirname, "icon-1024.png");
}

/* ======================================================
   🧭 MENU
====================================================== */
function buildMenu() {
  let updateItem = {
    label: "Check for Updates",
    click: () => {
      createUpdateWindow();
      startUpdateCheck();
    }
  };

  if (updateState === "checking")
    updateItem = { label: "Checking for Updates…", enabled: false };

  if (updateState === "available")
    updateItem = { label: "Update Available — Downloading…", enabled: false };

  if (updateState === "downloading")
    updateItem = {
      label: `Downloading (${Math.round(downloadProgress)}%)`,
      enabled: false
    };

  if (updateState === "downloaded")
    updateItem = {
      label: "Restart to Install Update",
      click: () => autoUpdater.quitAndInstall()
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

  if (updateWindow && !updateWindow.isDestroyed()) {
    updateWindow.webContents.send("update-status", data);
  }
}

function getStoredDatabaseUrl(config) {
  return config.SMARTSTOCK_DATABASE_URL
    || process.env.SMARTSTOCK_DATABASE_URL
    || process.env.DATABASE_URL
    || null;
}

function getDatabaseMode(config) {
  if (config.SMARTSTOCK_DATABASE_MODE === "sqlite") return "sqlite";
  if (config.SMARTSTOCK_DATABASE_MODE === "postgres") return "postgres";
  return "postgres";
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
  if (databaseMode !== "postgres") {
    databaseError = "PostgreSQL is required for administrator sign-in. Configure it to continue.";
  }

  return {
    hasExistingDatabase,
    hasExistingPostgresCa: Boolean(
      config.SMARTSTOCK_PGSSL_CA ||
      process.env.SMARTSTOCK_PGSSL_CA ||
      process.env.PGSSL_CA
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
function startUpdateCheck() {
  if (isDev) return;

  clearTimeout(updateTimeout);

  updateTimeout = setTimeout(() => {
    updateState = "idle";
    buildMenu();
    sendSplash({ status: "Update timeout", progress: 0 });
  }, 15000);

  autoUpdater.checkForUpdates();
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
    sendSplash({ status: "Checking updates…", progress: 10 });
  });

  autoUpdater.on("update-available", info => {
    updateState = "available";
    buildMenu();
    sendSplash({ status: `Update v${info.version}`, progress: 20 });
    autoUpdater.downloadUpdate();
  });

  autoUpdater.on("download-progress", p => {
    updateState = "downloading";
    downloadProgress = p.percent;
    buildMenu();
    sendSplash({
      status: `Downloading ${Math.round(p.percent)}%`,
      progress: p.percent
    });
  });

  autoUpdater.on("update-downloaded", () => {
    updateState = "downloaded";
    buildMenu();
    sendSplash({ status: "Ready to install", progress: 100 });

    if (FORCE_UPDATE) autoUpdater.quitAndInstall();
  });

  autoUpdater.on("update-not-available", () => {
    updateState = "idle";
    buildMenu();
    sendSplash({ status: "Up to date", progress: 100 });
  });

  autoUpdater.on("error", err => {
    log.error("Updater error:", err);
    updateState = "idle";
    buildMenu();
    sendSplash({ status: "Update failed", progress: 0 });
  });
}

/* ======================================================
   ⬆️ UPDATE WINDOW
====================================================== */
function createUpdateWindow() {
  if (updateWindow) return updateWindow.focus();

  updateWindow = new BrowserWindow({
    width: 520,
    height: 420,
    resizable: false,
    icon: getIcon(),
    webPreferences: {
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js")
    }
  });

  updateWindow.loadFile(path.join(__dirname, "update.html"));
  updateWindow.on("closed", () => (updateWindow = null));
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
function waitForHealth(timeout = 60000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();

    const check = () => {
      const request = http.get(HEALTH_URL, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        retry();
      });
      request.on("error", retry);

      function retry() {
        if (Date.now() - start > timeout)
          return reject(new Error("Health timeout"));
        setTimeout(check, 500);
      }
    };

    check();
  });
}

function getBackendHealth() {
  return new Promise((resolve, reject) => {
    const request = http.get(HEALTH_URL, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error("Backend health response was invalid."));
        }
      });
    });
    request.setTimeout(2000, () => request.destroy(new Error("Health request timed out.")));
    request.on("error", reject);
  });
}

async function waitForDatabaseState(timeout = 15000) {
  const start = Date.now();
  let health;
  while (Date.now() - start < timeout) {
    try {
      health = await getBackendHealth();
      if (!health.postgres?.configured || health.postgres.state !== "connecting") {
        return health;
      }
    } catch {
      // The backend health endpoint may briefly be unavailable during startup.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return health || getBackendHealth();
}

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

  const secureConfig = secureStore.getAll();
  const backendEnv = getBackendEnvironment(secureConfig);

  delete backendEnv.ELECTRON_RUN_AS_NODE;
  backendEnv.ELECTRON_RUN_AS_NODE = "1";
  backendProcess = spawn(process.execPath, [entry], {
    cwd: getBackendWorkingDirectory(),
    stdio: ["ignore", "pipe", "pipe"],
    env: backendEnv,
  });

  backendProcess.stdout.on("data", d =>
    log.info("[BACKEND]", redactBackendOutput(d, backendEnv))
  );

  backendProcess.stderr.on("data", d =>
    log.error("[BACKEND ERROR]", redactBackendOutput(d, backendEnv))
  );
  backendProcess.on("exit", code => {
    if (!app.isQuitting) log.error("Backend exited unexpectedly:", code);
  });

  await waitForHealth(60000);
  const health = await waitForDatabaseState();
  if (health?.postgres?.configured && !health.postgres.connected) {
    const answer = await dialog.showMessageBox({
      type: "warning",
      title: "PostgreSQL is unavailable",
      message: "SmartStock could not connect to the configured PostgreSQL database.",
      detail: "Administrator sign-in requires PostgreSQL. You can continue for employee access using local SQLite, configure the connection and restart, or quit SmartStock.",
      buttons: [
        "Continue with employee SQLite",
        "Configure connection and restart",
        "Quit SmartStock",
      ],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (answer.response === 1) {
      const currentConfig = secureStore.getAll();
      const setupOptions = getSetupOptions(currentConfig);
      setupOptions.databaseMode = "postgres";
      setupOptions.hasExistingDatabase = false;
      setupOptions.databaseError =
        "The configured PostgreSQL connection is unavailable. Enter corrected settings or choose offline SQLite.";
      const saved = await openSecureSetup(setupOptions);
      if (saved) {
        await dialog.showMessageBox({
          type: "info",
          title: "Settings saved",
          message: "Restart SmartStock to apply the updated database settings.",
          buttons: ["OK"],
        });
      }
      app.quit();
      return false;
    }
    if (answer.response !== 0) {
      app.quit();
      return false;
    }
  }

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

  const initialConfig = secureStore.getAll();
  const existingJwtSecret = initialConfig.SMARTSTOCK_JWT_SECRET
    || process.env.SMARTSTOCK_JWT_SECRET
    || process.env.JWT_SECRET;
  const setupOptions = getSetupOptions(initialConfig);
  if (
    !existingJwtSecret ||
    setupOptions.databaseError ||
    setupOptions.databaseMode !== "postgres"
  ) {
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

  const existingConfig = secureStore.getAll();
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

  secureStore.saveMany(values, removeKeys);
  secureSetupSaved = true;
  secureSetupWindow.close();
  return { saved: true };
});

ipcMain.on("install-update", () => {
  autoUpdater.quitAndInstall();
});

ipcMain.handle("check-for-updates", () => {
  createUpdateWindow();
  startUpdateCheck();
});

ipcMain.handle("set-splash-enabled", (_event, enabled) => {
  if (typeof enabled !== "boolean") {
    throw new TypeError("Splash setting must be a boolean");
  }
  appStore.set("splashEnabled", enabled);
  return { enabled };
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