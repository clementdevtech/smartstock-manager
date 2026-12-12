const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("splashAPI", {
  installUpdate: () => ipcRenderer.send("install-update")
});

ipcRenderer.on("boot-status", (_event, payload) => {
  window.postMessage({ type: "SPLASH_STATUS", payload }, "*");
});

ipcRenderer.on("update-ready", () => {
  window.postMessage({ type: "UPDATE_READY" }, "*");
});