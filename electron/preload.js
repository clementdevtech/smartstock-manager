const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  isDesktop: true, // ✅ CRITICAL FLAG

  checkUpdates: () => ipcRenderer.invoke("check-for-updates"),

  installUpdate: () => ipcRenderer.send("install-update"),
  setSplashEnabled: (enabled) => ipcRenderer.invoke("set-splash-enabled", enabled),
  hasAdminSetup: (adminId) => ipcRenderer.invoke("device-setup:has", adminId),
  markAdminSetupComplete: (adminId) => ipcRenderer.invoke("device-setup:complete", adminId),
  openPaymentUrl: (url) => ipcRenderer.invoke("open-payment-url", url),
  openMobileDownloadUrl: (url) => ipcRenderer.invoke("open-mobile-download-url", url)
});