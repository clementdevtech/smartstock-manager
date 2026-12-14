const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { test } = require("node:test");
const path = require("node:path");

function loadUpdateApi() {
  const ipcRenderer = new EventEmitter();
  const invocations = [];
  ipcRenderer.invoke = (channel) => {
    invocations.push(channel);
    return Promise.resolve({ state: "idle" });
  };

  let exposedApi;
  const contextBridge = {
    exposeInMainWorld(name, api) {
      assert.equal(name, "updateAPI");
      exposedApi = api;
    },
  };

  const source = readFileSync(path.join(__dirname, "updatePreload.js"), "utf8");
  runInNewContext(source, {
    require: (name) => {
      assert.equal(name, "electron");
      return { contextBridge, ipcRenderer };
    },
    TypeError,
  });

  return { api: exposedApi, ipcRenderer, invocations };
}

test("update status subscriptions can be removed", () => {
  const { api, ipcRenderer } = loadUpdateApi();
  const received = [];
  const unsubscribe = api.onStatus((status) => received.push(status));
  const status = { state: "downloading", percent: 42 };

  ipcRenderer.emit("update-status", {}, status);
  unsubscribe();
  ipcRenderer.emit("update-status", {}, { state: "downloaded" });

  assert.deepEqual(received, [status]);
});

test("update controls invoke only the dedicated update IPC handlers", async () => {
  const { api, invocations } = loadUpdateApi();

  await api.checkForUpdates();
  await api.restartToInstall();

  assert.deepEqual(invocations, [
    "update-window:check",
    "update-window:install",
  ]);
});

test("update status subscriptions reject invalid listeners", () => {
  const { api } = loadUpdateApi();

  assert.throws(() => api.onStatus(null), TypeError);
});

test("the updater window uses its isolated preload instead of Node integration", () => {
  const html = readFileSync(path.join(__dirname, "update.html"), "utf8");

  assert.doesNotMatch(html, /require\(["']electron["']\)/);
  assert.match(html, /window\.updateAPI\.onStatus/);
  assert.match(html, /window\.updateAPI\.checkForUpdates/);
  assert.match(html, /window\.updateAPI\.restartToInstall/);
});
