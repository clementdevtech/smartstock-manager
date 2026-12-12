export function getAdminDeviceSetupKey(adminId) {
  return adminId
    ? `smartstock:admin-device-setup:${String(adminId)}`
    : null;
}

export async function hasAdminDeviceSetup(adminId) {
  const key = getAdminDeviceSetupKey(adminId);
  if (!key) return false;
  if (
    window.electronAPI?.isDesktop &&
    typeof window.electronAPI.hasAdminSetup === "function"
  ) {
    return window.electronAPI.hasAdminSetup(String(adminId));
  }
  return localStorage.getItem(key) === "complete";
}

export async function markAdminDeviceSetupComplete(adminId) {
  const key = getAdminDeviceSetupKey(adminId);
  if (!key) return;
  if (
    window.electronAPI?.isDesktop &&
    typeof window.electronAPI.markAdminSetupComplete === "function"
  ) {
    await window.electronAPI.markAdminSetupComplete(String(adminId));
    return;
  }
  localStorage.setItem(key, "complete");
}

export function requiresAdminDeviceSetup(user) {
  const role = user?.role?.toLowerCase();
  return Boolean(
    user?.adminId &&
    role &&
    !["admin", "superadmin"].includes(role),
  );
}
