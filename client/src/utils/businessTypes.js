export const BUSINESS_TYPES = Object.freeze([
  "retail",
  "pharmacy",
  "restaurant",
  "hotel",
  "wholesale",
  "electronics",
  "hardware",
]);

export const normalizeBusinessType = (value) =>
  BUSINESS_TYPES.includes(value) ? value : "retail";

export const businessTypeCacheKey = (adminId, storeId) =>
  `business_type:${encodeURIComponent(String(adminId || "unknown"))}:${encodeURIComponent(String(storeId || "default"))}`;
