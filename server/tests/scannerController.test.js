const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeScan,
  syncScannerHistoryRecords,
} = require("../controllers/scannerController");

const userId = "staff-1";
const scan = {
  id: "c2d20ba4-1e61-4ea6-81ae-95c81fc7b56c",
  userId,
  scanType: "text",
  createdAt: "2025-01-01T10:00:00.000Z",
  updatedAt: "2025-01-01T10:00:00.000Z",
  processingStatus: "complete",
  ocrText: "Invoice 104",
  barcodeValue: "",
  objectSummary: "",
  aiDescription: "",
  translationText: "",
};

test("scan sync validates user ownership and accepted scan fields", () => {
  assert.equal(normalizeScan(scan, userId).ocrText, "Invoice 104");
  assert.throws(() => normalizeScan({ ...scan, userId: "other-user" }, userId), {
    statusCode: 403,
  });
  assert.throws(() => normalizeScan({ ...scan, scanType: "unknown" }, userId), {
    statusCode: 400,
  });
  assert.throws(() => normalizeScan({ ...scan, ocrText: 4 }, userId), {
    statusCode: 400,
  });
});

test("scan history sync inserts tenant-scoped records without image data", async () => {
  const calls = [];
  const pool = {
    async query(sql, values) {
      calls.push({ sql, values });
      return { rows: [{ id: values[0] }] };
    },
  };
  const results = await syncScannerHistoryRecords(pool, {
    adminId: "admin-1",
    storeId: "store-1",
    userId,
    scans: [{ ...scan, imageDataUrl: "private image" }],
    now: Date.parse("2025-01-02T10:00:00.000Z"),
  });

  assert.deepEqual(results, [{ id: scan.id, status: "synced" }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].values[1], "admin-1");
  assert.equal(calls[0].values[2], "store-1");
  assert.equal(calls[0].values[9], "");
  assert.equal(calls[0].sql.includes("imageDataUrl"), false);
});

test("scan history sync returns the authoritative server record on timestamp conflicts", async () => {
  const serverRecord = {
    id: scan.id,
    admin_id: "admin-1",
    store_id: "store-1",
    user_id: userId,
    scan_type: "text",
    created_at: new Date(scan.createdAt),
    updated_at: new Date("2025-01-03T10:00:00.000Z"),
    processing_status: "complete",
    ocr_text: "Server version",
    barcode_value: "",
    object_summary: "",
    ai_description: "",
    translation_text: "",
  };
  let callCount = 0;
  const pool = {
    async query() {
      callCount += 1;
      return callCount === 1 ? { rows: [] } : { rows: [serverRecord] };
    },
  };
  const results = await syncScannerHistoryRecords(pool, {
    adminId: "admin-1",
    storeId: "store-1",
    userId,
    scans: [scan],
    now: Date.parse("2025-01-04T10:00:00.000Z"),
  });

  assert.equal(results[0].status, "server_wins");
  assert.equal(results[0].record.ocrText, "Server version");
});
