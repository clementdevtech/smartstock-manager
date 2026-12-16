const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  isDesktop: true, // ✅ CRITICAL FLAG

  checkUpdates: () => ipcRenderer.invoke("check-for-updates"),

  installUpdate: () => ipcRenderer.send("install-update"),
  setSplashEnabled: (enabled) => ipcRenderer.invoke("set-splash-enabled", enabled),
  hasAdminSetup: (adminId) => ipcRenderer.invoke("device-setup:has", adminId),
  markAdminSetupComplete: (adminId) => ipcRenderer.invoke("device-setup:complete", adminId),
  saveAuthToken: (token) => ipcRenderer.invoke("auth-token:save", token),
  loadAuthToken: () => ipcRenderer.invoke("auth-token:load"),
  clearAuthToken: () => ipcRenderer.invoke("auth-token:clear"),
  saveOfflineSessionToken: (token) => ipcRenderer.invoke("offline-session:save", token),
  loadOfflineSessionToken: () => ipcRenderer.invoke("offline-session:load"),
  clearOfflineSessionToken: () => ipcRenderer.invoke("offline-session:clear"),
  saveOfflineScannerGrant: (grant) => ipcRenderer.invoke("offline-scanner-grant:save", grant),
  loadOfflineScannerGrant: () => ipcRenderer.invoke("offline-scanner-grant:load"),
  clearOfflineScannerGrant: () => ipcRenderer.invoke("offline-scanner-grant:clear"),
  openPaymentUrl: (url) => ipcRenderer.invoke("open-payment-url", url),
  openMobileDownloadUrl: (url) => ipcRenderer.invoke("open-mobile-download-url", url)
});