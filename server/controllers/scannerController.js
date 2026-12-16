const asyncHandler = require("express-async-handler");
const storeDatabase = require("../services/storeDatabase");

const SCAN_TYPES = new Set([
  "search",
  "identify",
  "text",
  "translate",
  "barcode",
  "document",
]);
const PROCESSING_STATUSES = new Set([
  "captured",
  "complete",
  "failed",
  "no_result",
  "discarded",
]);
const MAX_SCAN_TEXT_LENGTH = 20_000;

function normalizeScan(scan, userId, now = Date.now()) {
  if (!scan || typeof scan !== "object") {
    throw Object.assign(new Error("Each scan must be an object."), { statusCode: 400 });
  }
  if (typeof scan.id !== "string" || !/^[0-9a-f-]{36}$/i.test(scan.id)) {
    throw Object.assign(new Error("Each scan must have a valid ID."), { statusCode: 400 });
  }
  if (String(scan.userId || "") !== userId) {
    throw Object.assign(new Error("A scan belongs to a different user."), { statusCode: 403 });
  }
  if (!SCAN_TYPES.has(scan.scanType)) {
    throw Object.assign(new Error("The scan type is not supported."), { statusCode: 400 });
  }
  if (!PROCESSING_STATUSES.has(scan.processingStatus)) {
    throw Object.assign(new Error("The scan processing status is not supported."), { statusCode: 400 });
  }

  const createdAt = Date.parse(scan.createdAt);
  const updatedAt = Date.parse(scan.updatedAt);
  if (
    !Number.isFinite(createdAt) ||
    !Number.isFinite(updatedAt) ||
    updatedAt < createdAt ||
    updatedAt > now + 5 * 60 * 1000
  ) {
    throw Object.assign(new Error("The scan timestamps are invalid."), { statusCode: 400 });
  }

  const fields = ["ocrText", "barcodeValue", "objectSummary", "aiDescription", "translationText"];
  const normalized = {};
  for (const field of fields) {
    const value = scan[field] ?? "";
    if (typeof value !== "string" || value.length > MAX_SCAN_TEXT_LENGTH) {
      throw Object.assign(new Error(`The scan ${field} is too long or invalid.`), { statusCode: 400 });
    }
    normalized[field] = value;
  }
  return {
    id: scan.id,
    userId,
    scanType: scan.scanType,
    createdAt: new Date(createdAt).toISOString(),
    updatedAt: new Date(updatedAt).toISOString(),
    processingStatus: scan.processingStatus,
    ...normalized,
  };
}

async function syncScannerHistoryRecords(pool, {
  adminId,
  storeId,
  userId,
  scans,
  now,
}) {
  if (!Array.isArray(scans) || scans.length > 100) {
    throw Object.assign(new Error("Submit between 1 and 100 scans per sync request."), {
      statusCode: 400,
    });
  }
  const normalizedScans = scans.map((scan) => normalizeScan(scan, userId, now));
  const results = [];

  for (const scan of normalizedScans) {
    const inserted = await pool.query(
      `INSERT INTO smartstock_scanner_history (
         id, admin_id, store_id, user_id, scan_type,
         created_at, updated_at, processing_status,
         ocr_text, barcode_value, object_summary, ai_description, translation_text
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
       )
       ON CONFLICT (id) DO UPDATE SET
         updated_at = EXCLUDED.updated_at,
         processing_status = EXCLUDED.processing_status,
         ocr_text = EXCLUDED.ocr_text,
         barcode_value = EXCLUDED.barcode_value,
         object_summary = EXCLUDED.object_summary,
         ai_description = EXCLUDED.ai_description,
         translation_text = EXCLUDED.translation_text
       WHERE smartstock_scanner_history.admin_id = EXCLUDED.admin_id
         AND smartstock_scanner_history.store_id = EXCLUDED.store_id
         AND smartstock_scanner_history.user_id = EXCLUDED.user_id
         AND EXCLUDED.updated_at > smartstock_scanner_history.updated_at
       RETURNING id`,
      [
        scan.id,
        adminId,
        storeId,
        userId,
        scan.scanType,
        scan.createdAt,
        scan.updatedAt,
        scan.processingStatus,
        scan.ocrText,
        scan.barcodeValue,
        scan.objectSummary,
        scan.aiDescription,
        scan.translationText,
      ],
    );

    if (inserted.rows.length) {
      results.push({ id: scan.id, status: "synced" });
      continue;
    }

    const existing = await pool.query(
      `SELECT id, admin_id, store_id, user_id, scan_type, created_at, updated_at,
              processing_status, ocr_text, barcode_value, object_summary,
              ai_description, translation_text
       FROM smartstock_scanner_history
       WHERE id = $1
       LIMIT 1`,
      [scan.id],
    );
    const current = existing.rows[0];
    if (
      !current ||
      current.admin_id !== adminId ||
      current.store_id !== storeId ||
      current.user_id !== userId
    ) {
      results.push({ id: scan.id, status: "id_conflict" });
      continue;
    }
    results.push({
      id: scan.id,
      status: "server_wins",
      record: {
        id: current.id,
        userId: current.user_id,
        scanType: current.scan_type,
        createdAt: new Date(current.created_at).toISOString(),
        updatedAt: new Date(current.updated_at).toISOString(),
        processingStatus: current.processing_status,
        ocrText: current.ocr_text,
        barcodeValue: current.barcode_value,
        objectSummary: current.object_summary,
        aiDescription: current.ai_description,
        translationText: current.translation_text,
      },
    });
  }
  return results;
}

const syncHistory = asyncHandler(async (req, res) => {
  const userId = String(req.user?.id || "");
  const adminId = String(req.user?.adminId || req.user?.id || "");
  const storeId = String(req.user?.storeId || "");
  if (!userId || !adminId || !storeId) {
    return res.status(409).json({ message: "A user and store are required to synchronize scan history." });
  }
  const pool = await storeDatabase.getStorePool(adminId, storeId);
  if (!pool) {
    return res.status(503).json({ message: "The store database is unavailable for scan history synchronization." });
  }
  const results = await syncScannerHistoryRecords(pool, {
    adminId,
    storeId,
    userId,
    scans: req.body?.scans,
    now: Date.now(),
  });
  return res.json({ results });
});

module.exports = {
  normalizeScan,
  syncHistory,
  syncScannerHistoryRecords,
};
