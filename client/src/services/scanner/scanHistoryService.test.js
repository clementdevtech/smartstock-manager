import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {
  clearScanHistory,
  deleteScanHistoryRecord,
  getScanHistoryScope,
  listScanHistory,
  saveScanHistoryRecord,
  toScanHistorySyncPayload,
  updateScanHistoryRecord,
} from "./scanHistoryService.js";

let testNumber = 0;
const makeScope = (overrides = {}) => getScanHistoryScope({
  id: `staff-${++testNumber}`,
  adminId: "admin-1",
  storeId: "store-1",
  ...overrides,
});

test("scan history is searchable, newest first, and isolated by user/store", async () => {
  const scope = makeScope();
  const otherStoreScope = getScanHistoryScope({
    id: scope.userId,
    adminId: scope.adminId,
    storeId: "store-2",
  });
  await saveScanHistoryRecord({
    id: "old",
    scanType: "text",
    ocrText: "Invoice number 100",
    createdAt: "2025-01-01T10:00:00.000Z",
  }, scope);
  await saveScanHistoryRecord({
    id: "new",
    scanType: "barcode",
    barcodeValue: "5901234123457",
    createdAt: "2025-02-01T10:00:00.000Z",
  }, scope);
  await saveScanHistoryRecord({
    id: "other-store",
    scanType: "text",
    ocrText: "Invoice number 100",
  }, otherStoreScope);

  assert.deepEqual((await listScanHistory(scope)).map(({ id }) => id), ["new", "old"]);
  assert.deepEqual(
    (await listScanHistory(scope, { search: "invoice" })).map(({ id }) => id),
    ["old"],
  );
  assert.deepEqual(
    (await listScanHistory(otherStoreScope))
      .map(({ id }) => id),
    ["other-store"],
  );
});

test("scan history updates and deletion cannot cross the current user scope", async () => {
  const scope = makeScope();
  const otherScope = makeScope({ adminId: scope.adminId, storeId: scope.storeId });
  await saveScanHistoryRecord({ id: "scan-1", scanType: "identify" }, scope);

  assert.equal(await updateScanHistoryRecord("scan-1", { aiDescription: "A mug" }, otherScope), null);
  assert.equal(await deleteScanHistoryRecord("scan-1", otherScope), false);
  assert.equal(await updateScanHistoryRecord("scan-1", { aiDescription: "A mug" }, scope)
    .then((record) => record.aiDescription), "A mug");
  assert.equal((await listScanHistory(scope))[0].syncStatus, "pending");
  assert.equal(await deleteScanHistoryRecord("scan-1", scope), true);
  assert.deepEqual(await listScanHistory(scope), []);
});

test("clearing scan history removes only records for the current scope", async () => {
  const scope = makeScope();
  const otherScope = getScanHistoryScope({
    id: scope.userId,
    adminId: scope.adminId,
    storeId: "store-2",
  });
  await saveScanHistoryRecord({ id: "scan-1", scanType: "text" }, scope);
  await saveScanHistoryRecord({ id: "scan-2", scanType: "barcode" }, otherScope);

  await clearScanHistory(scope);
  assert.deepEqual(await listScanHistory(scope), []);
  assert.deepEqual((await listScanHistory(otherScope)).map(({ id }) => id), ["scan-2"]);
});

test("scan sync payload excludes locally saved image data and store metadata", () => {
  const payload = toScanHistorySyncPayload({
    id: "scan-id",
    userId: "staff-1",
    adminId: "admin-1",
    storeId: "store-1",
    scanType: "text",
    createdAt: "2025-01-01T10:00:00.000Z",
    updatedAt: "2025-01-01T10:00:00.000Z",
    processingStatus: "complete",
    ocrText: "Local text",
    imageRef: "local:scan-id",
    imageDataUrl: "data:image/jpeg;base64,private",
  });
  assert.equal(payload.ocrText, "Local text");
  assert.equal("imageDataUrl" in payload, false);
  assert.equal("storeId" in payload, false);
});
