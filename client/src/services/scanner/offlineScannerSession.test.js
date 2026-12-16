import test from "node:test";
import assert from "node:assert/strict";
import {
  clearOfflineScannerGrant,
  loadOfflineScannerGrant,
  OFFLINE_SCANNER_GRANT_TTL_MS,
  saveOfflineScannerGrant,
} from "./offlineScannerSession.js";

const user = {
  id: "admin-1",
  adminId: "admin-1",
  storeId: "store-1",
  storeName: "Local Store",
  role: "admin",
  email: "admin@example.test",
};

test("offline scanner grants contain only a store-scoped user and expire after 24 hours", async () => {
  let stored = null;
  const bridge = {
    saveOfflineScannerGrant: async (grant) => { stored = grant; },
    loadOfflineScannerGrant: async () => stored,
    clearOfflineScannerGrant: async () => { stored = null; },
  };
  const now = 1_700_000_000_000;

  assert.equal(await saveOfflineScannerGrant(user, { bridge, now }), true);
  assert.equal(stored.expiresAt - stored.issuedAt, OFFLINE_SCANNER_GRANT_TTL_MS);
  assert.equal("password" in stored.user, false);
  assert.equal((await loadOfflineScannerGrant({ bridge, now })).user.storeId, "store-1");
  assert.equal(await loadOfflineScannerGrant({ bridge, now: stored.expiresAt }), null);
  assert.equal(stored, null);
});

test("offline scanner grants are not created for accounts outside the scanner route policy", async () => {
  let clearCount = 0;
  const bridge = {
    clearOfflineScannerGrant: async () => { clearCount += 1; },
  };
  assert.equal(await saveOfflineScannerGrant({ ...user, role: "employee" }, { bridge }), false);
  assert.equal(clearCount, 1);
});

test("offline scanner grant clearing delegates to the protected desktop store", async () => {
  let cleared = false;
  await clearOfflineScannerGrant({
    clearOfflineScannerGrant: async () => { cleared = true; },
  });
  assert.equal(cleared, true);
});
