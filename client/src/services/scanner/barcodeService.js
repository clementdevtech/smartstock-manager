import { createBarcodeIndex, resolveBarcode, storeProductCacheKey } from "../../utils/pos.js";

export function createDuplicateBarcodeGuard({ cooldownMs = 2500 } = {}) {
  const history = new Map();

  return (rawValue) => {
    const value = String(rawValue || "").trim();
    if (!value) return false;
    const now = Date.now();
    const previous = history.get(value);
    if (previous && now - previous < cooldownMs) return false;
    history.set(value, now);
    return true;
  };
}

export function findStoreBarcodeMatch(items, barcode) {
  if (!Array.isArray(items)) return { item: null, ambiguous: false };
  return resolveBarcode(createBarcodeIndex(items), barcode);
}

export function readStoreCatalogCache(storage = globalThis.localStorage) {
  const storeId = storage?.getItem("storeId");
  if (!storeId) return { available: false, items: [] };

  let user = {};
  try {
    user = JSON.parse(storage.getItem("user") || "{}");
  } catch {
    return { available: false, items: [] };
  }

  const key = storeProductCacheKey(user.adminId || user.id, storeId);
  const saved = storage.getItem(key);
  if (!saved) return { available: false, items: [] };

  const items = JSON.parse(saved);
  if (!Array.isArray(items)) throw new Error("The local store catalog cache is invalid.");
  return { available: true, items };
}
