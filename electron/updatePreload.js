const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("updateAPI", {
  onStatus: (callback) => {
    if (typeof callback !== "function") {
      throw new TypeError("An update status listener is required.");
    }

    const listener = (_event, status) => callback(status);
    ipcRenderer.on("update-status", listener);
    return () => ipcRenderer.removeListener("update-status", listener);
  },
  checkForUpdates: () => ipcRenderer.invoke("update-window:check"),
  restartToInstall: () => ipcRenderer.invoke("update-window:install"),
});
