import test from "node:test";
import assert from "node:assert/strict";
import {
  createDuplicateBarcodeGuard,
  findStoreBarcodeMatch,
  readStoreCatalogCache,
} from "./barcodeService.js";

test("duplicate barcode guard accepts once and suppresses repeated reads", () => {
  const guard = createDuplicateBarcodeGuard({ cooldownMs: 1000 });
  assert.equal(guard("123456"), true);
  assert.equal(guard("123456"), false);
  assert.equal(guard("654321"), true);
});

test("store barcode lookup resolves barcode and SKU without inventing a match", () => {
  const items = [
    { id: "1", name: "Tea", barcode: "123", sku: "TEA-1" },
  ];
  assert.equal(findStoreBarcodeMatch(items, "123").item?.name, "Tea");
  assert.equal(findStoreBarcodeMatch(items, "TEA-1").item?.name, "Tea");
  assert.equal(findStoreBarcodeMatch(items, "999").item, null);
});

test("store barcode lookup marks duplicate catalog codes as ambiguous", () => {
  const result = findStoreBarcodeMatch([
    { id: "1", barcode: "123" },
    { id: "2", barcode: "123" },
  ], "123");
  assert.equal(result.item, null);
  assert.equal(result.ambiguous, true);
});

test("local catalog cache is scoped to the current admin and store", () => {
  const data = new Map([
    ["storeId", "store-2"],
    ["user", JSON.stringify({ adminId: "admin-1" })],
    ["offline_products:admin-1:store-2", JSON.stringify([{ id: "item-1" }])],
  ]);
  const storage = {
    getItem: (key) => data.get(key) || null,
  };
  const result = readStoreCatalogCache(storage);
  assert.equal(result.available, true);
  assert.equal(result.items[0].id, "item-1");
  assert.equal(readStoreCatalogCache({ getItem: () => null }).available, false);
});
