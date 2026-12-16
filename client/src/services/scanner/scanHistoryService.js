const DATABASE_NAME = "smartstock-scanner-history";
const DATABASE_VERSION = 1;
const STORE_NAME = "scans";
const MAX_IMAGE_DATA_URL_LENGTH = 10 * 1024 * 1024;
const SEARCH_FIELDS = [
  "scanType",
  "ocrText",
  "barcodeValue",
  "objectSummary",
  "aiDescription",
  "translationText",
];

export function getScanHistoryScope(user) {
  const userId = String(user?.id || "");
  const adminId = String(user?.adminId || user?.id || "");
  const storeId = String(user?.storeId || "");
  if (!userId || !adminId || !storeId) {
    throw new Error("A signed-in user and store are required for local scan history.");
  }
  return {
    userId,
    adminId,
    storeId,
    scopeKey: [adminId, storeId, userId].map(encodeURIComponent).join(":"),
  };
}

export function toScanHistorySyncPayload(record) {
  return {
    id: record.id,
    userId: record.userId,
    scanType: record.scanType,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    processingStatus: record.processingStatus,
    ocrText: record.ocrText,
    barcodeValue: record.barcodeValue,
    objectSummary: record.objectSummary,
    aiDescription: record.aiDescription,
    translationText: record.translationText,
  };
}

function openDatabase() {
  if (!globalThis.indexedDB) {
    return Promise.reject(new Error("Local scan history is unavailable in this browser."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      store.createIndex("scopeKey", "scopeKey", { unique: false });
      store.createIndex("createdAt", "createdAt", { unique: false });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("Could not open local scan history."));
  });
}

function completeTransaction(transaction, database) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(new Error("The local scan history operation failed."));
    };
    transaction.onabort = () => {
      database.close();
      reject(new Error("The local scan history operation was interrupted."));
    };
  });
}

function validateRecord(record) {
  if (!record || typeof record !== "object") {
    throw new TypeError("A scan history record is required.");
  }
  if (typeof record.id !== "string" || !record.id || record.id.length > 128) {
    throw new TypeError("A valid scan history ID is required.");
  }
  if (typeof record.scanType !== "string" || !record.scanType.trim()) {
    throw new TypeError("A scan type is required.");
  }
  if (typeof record.imageDataUrl === "string" && record.imageDataUrl.length > MAX_IMAGE_DATA_URL_LENGTH) {
    throw new Error("The selected image is larger than the local history limit.");
  }
}

export async function saveScanHistoryRecord(record, scope) {
  validateRecord(record);
  const now = new Date().toISOString();
  const value = {
    id: record.id,
    scopeKey: scope.scopeKey,
    userId: scope.userId,
    adminId: scope.adminId,
    storeId: scope.storeId,
    createdAt: record.createdAt || now,
    updatedAt: now,
    scanType: record.scanType,
    ocrText: record.ocrText || "",
    barcodeValue: record.barcodeValue || "",
    objectSummary: record.objectSummary || "",
    aiDescription: record.aiDescription || "",
    translationText: record.translationText || "",
    imageRef: record.imageRef || null,
    ...(record.imageDataUrl ? { imageDataUrl: record.imageDataUrl } : {}),
    processingStatus: record.processingStatus || "complete",
    syncStatus: record.syncStatus || "pending",
  };
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  transaction.objectStore(STORE_NAME).add(value);
  await completeTransaction(transaction, database);
  return value;
}

export async function updateScanHistoryRecord(id, changes, scope) {
  if (typeof id !== "string" || !id) throw new TypeError("A scan history ID is required.");
  if (!changes || typeof changes !== "object") throw new TypeError("Scan history changes are required.");
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  const store = transaction.objectStore(STORE_NAME);
  const request = store.get(id);
  let updated = null;
  request.onsuccess = () => {
    const existing = request.result;
    if (!existing || existing.scopeKey !== scope.scopeKey) return;
    const next = {
      ...existing,
      ...changes,
      id: existing.id,
      scopeKey: existing.scopeKey,
      userId: existing.userId,
      adminId: existing.adminId,
      storeId: existing.storeId,
      updatedAt: new Date().toISOString(),
      syncStatus: Object.hasOwn(changes, "syncStatus") ? changes.syncStatus : "pending",
    };
    validateRecord(next);
    store.put(next);
    updated = next;
  };
  await completeTransaction(transaction, database);
  return updated;
}

export async function listScanHistory(scope, { search = "" } = {}) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readonly");
  const request = transaction.objectStore(STORE_NAME)
    .index("scopeKey")
    .getAll(scope.scopeKey);
  const records = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(new Error("Could not read local scan history."));
  });
  database.close();
  const query = String(search).trim().toLocaleLowerCase();
  return records
    .filter((record) => !query || SEARCH_FIELDS.some((field) =>
      String(record[field] || "").toLocaleLowerCase().includes(query)))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export async function deleteScanHistoryRecord(id, scope) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  const store = transaction.objectStore(STORE_NAME);
  const request = store.get(id);
  let deleted = false;
  request.onsuccess = () => {
    if (request.result?.scopeKey === scope.scopeKey) {
      store.delete(id);
      deleted = true;
    }
  };
  await completeTransaction(transaction, database);
  return deleted;
}

export async function clearScanHistory(scope) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  const store = transaction.objectStore(STORE_NAME);
  const request = store.index("scopeKey").openCursor(scope.scopeKey);
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    cursor.delete();
    cursor.continue();
  };
  await completeTransaction(transaction, database);
}
