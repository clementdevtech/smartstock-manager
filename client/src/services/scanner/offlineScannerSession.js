export const OFFLINE_SCANNER_GRANT_TTL_MS = 24 * 60 * 60 * 1000;

function isValidScannerUser(user) {
  return Boolean(
    user &&
    typeof user.id === "string" &&
    typeof user.adminId === "string" &&
    typeof user.storeId === "string" &&
    user.role?.toLowerCase() === "admin",
  );
}

export async function saveOfflineScannerGrant(user, {
  bridge = globalThis.window?.electronAPI,
  now = Date.now(),
} = {}) {
  if (!bridge?.saveOfflineScannerGrant || !isValidScannerUser(user)) {
    if (bridge?.clearOfflineScannerGrant) await bridge.clearOfflineScannerGrant();
    return false;
  }

  const cachedUser = {
    id: user.id,
    name: user.name || user.email || "Store administrator",
    email: user.email || "",
    role: "admin",
    adminId: user.adminId,
    storeId: user.storeId,
    storeName: user.storeName || "",
    permissions: [],
  };
  await bridge.saveOfflineScannerGrant({
    user: cachedUser,
    issuedAt: now,
    expiresAt: now + OFFLINE_SCANNER_GRANT_TTL_MS,
  });
  return true;
}

export async function loadOfflineScannerGrant({
  bridge = globalThis.window?.electronAPI,
  now = Date.now(),
} = {}) {
  if (!bridge?.loadOfflineScannerGrant) return null;
  const grant = await bridge.loadOfflineScannerGrant();
  if (
    !grant ||
    !isValidScannerUser(grant.user) ||
    !Number.isFinite(grant.issuedAt) ||
    !Number.isFinite(grant.expiresAt) ||
    grant.issuedAt > now ||
    grant.expiresAt <= now ||
    grant.expiresAt - grant.issuedAt > OFFLINE_SCANNER_GRANT_TTL_MS
  ) {
    if (grant) await bridge.clearOfflineScannerGrant?.();
    return null;
  }
  return grant;
}

export async function clearOfflineScannerGrant(bridge = globalThis.window?.electronAPI) {
  await bridge?.clearOfflineScannerGrant?.();
}
