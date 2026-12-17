const path = require("node:path");
const { app } = require("electron");
const { autoUpdater } = require("electron-updater");
const log = require("electron-log");
const { writeStatus } = require("./updateWorkerState");

function run() {
  const stateDirectory = process.env.SMARTSTOCK_UPDATE_STATE_DIR;
  if (!stateDirectory) {
    log.error("Background updater state directory is not configured.");
    app.quit();
    return;
  }

  app.setPath("userData", path.join(app.getPath("userData"), "background-updater"));
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  let finished = false;
  let updateVersion;
  const finish = (status) => {
    if (finished) return;
    finished = true;
    try {
      writeStatus(stateDirectory, status);
    } catch (error) {
      log.error("Could not save background updater status:", error);
    }
    app.quit();
  };

  log.transports.file.level = "info";
  autoUpdater.logger = log;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.channel = process.env.SMARTSTOCK_UPDATE_CHANNEL || "latest";

  autoUpdater.on("checking-for-update", () => {
    try {
      writeStatus(stateDirectory, { state: "checking" });
    } catch (error) {
      log.error("Could not save background updater status:", error);
    }
  });

  autoUpdater.on("update-available", (info) => {
    updateVersion = info.version;
    try {
      writeStatus(stateDirectory, {
        state: "downloading",
        version: info.version,
        percent: 0,
      });
    } catch (error) {
      log.error("Could not save background updater status:", error);
    }
  });

  autoUpdater.on("download-progress", (progress) => {
    try {
      writeStatus(stateDirectory, {
        state: "downloading",
        version: updateVersion,
        percent: Math.max(0, Math.min(100, Math.round(progress.percent))),
      });
    } catch (error) {
      log.error("Could not save background updater status:", error);
    }
  });

  autoUpdater.on("update-downloaded", (info) => {
    finish({
      state: "downloaded",
      version: info.version,
      percent: 100,
    });
  });

  autoUpdater.on("update-not-available", () => {
    finish({ state: "up-to-date", current: app.getVersion() });
  });

  autoUpdater.on("error", (error) => {
    log.error("Background updater error:", error);
    finish({
      state: "error",
      message: error instanceof Error && error.message
        ? error.message
        : "The update could not be downloaded.",
    });
  });

  app.whenReady().then(() => {
    try {
      writeStatus(stateDirectory, { state: "checking" });
      Promise.resolve(autoUpdater.checkForUpdates()).catch((error) => {
        log.error("Background update check failed:", error);
        finish({
          state: "error",
          message: error instanceof Error && error.message
            ? error.message
            : "The update could not be checked.",
        });
      });
    } catch (error) {
      log.error("Background update check failed:", error);
      finish({
        state: "error",
        message: error instanceof Error && error.message
          ? error.message
          : "The update could not be checked.",
      });
    }
  }).catch((error) => {
    log.error("Background updater could not start:", error);
    finish({
      state: "error",
      message: error instanceof Error && error.message
        ? error.message
        : "The background updater could not start.",
    });
  });
}

module.exports = { run };
