const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { test } = require("node:test");
const { readStatus } = require("./updateWorkerState");

function loadWorker(app, autoUpdater, stateDirectory) {
  const module = { exports: {} };
  const log = { transports: { file: {} }, error() {} };
  const source = readFileSync(path.join(__dirname, "updateWorker.js"), "utf8");
  runInNewContext(source, {
    module,
    process: {
      env: {
        SMARTSTOCK_UPDATE_STATE_DIR: stateDirectory,
        SMARTSTOCK_UPDATE_CHANNEL: "latest",
      },
    },
    require: (name) => {
      if (name === "node:path") return path;
      if (name === "electron") return { app };
      if (name === "electron-updater") return { autoUpdater };
      if (name === "electron-log") return log;
      if (name === "./updateWorkerState") return require("./updateWorkerState");
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return module.exports;
}

test("the background updater downloads and persists completed update state", async (t) => {
  const stateDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-worker-"));
  t.after(() => fs.rmSync(stateDirectory, { recursive: true, force: true }));

  const app = new EventEmitter();
  let quitCount = 0;
  app.getPath = () => path.join(stateDirectory, "user-data");
  app.setPath = () => {};
  app.requestSingleInstanceLock = () => true;
  app.whenReady = () => Promise.resolve();
  app.getVersion = () => "2.0.2";
  app.quit = () => { quitCount += 1; };

  const autoUpdater = new EventEmitter();
  let checkCount = 0;
  autoUpdater.checkForUpdates = () => {
    checkCount += 1;
    return Promise.resolve();
  };
  const worker = loadWorker(app, autoUpdater, stateDirectory);
  worker.run();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(checkCount, 1);
  assert.equal(autoUpdater.autoDownload, true);
  assert.equal(autoUpdater.autoInstallOnAppQuit, false);

  autoUpdater.emit("update-available", { version: "2.0.3" });
  autoUpdater.emit("download-progress", { percent: 42 });
  assert.equal(readStatus(stateDirectory).version, "2.0.3");
  assert.equal(readStatus(stateDirectory).percent, 42);

  autoUpdater.emit("update-downloaded", { version: "2.0.3" });
  assert.equal(readStatus(stateDirectory).state, "downloaded");
  assert.equal(quitCount, 1);
});
