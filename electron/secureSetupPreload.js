const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("secureSetup", {
  getOptions: () => ipcRenderer.invoke("secure-setup:get-options"),
  save: (settings) => ipcRenderer.invoke("secure-setup:save", settings),
});
