import test from "node:test";
import assert from "node:assert/strict";
import {
  BUSINESS_TYPES,
  businessTypeCacheKey,
  normalizeBusinessType,
} from "./businessTypes.js";

test("business types cover every supported store workflow and normalize unknown values", () => {
  assert.deepEqual(BUSINESS_TYPES, [
    "retail",
    "pharmacy",
    "restaurant",
    "hotel",
    "wholesale",
    "electronics",
    "hardware",
  ]);
  assert.equal(normalizeBusinessType("pharmacy"), "pharmacy");
  assert.equal(normalizeBusinessType("unknown"), "retail");
});

test("business type cache is isolated by admin and store", () => {
  assert.notEqual(businessTypeCacheKey("admin-a", "store-a"), businessTypeCacheKey("admin-b", "store-a"));
  assert.notEqual(businessTypeCacheKey("admin-a", "store-a"), businessTypeCacheKey("admin-a", "store-b"));
});
