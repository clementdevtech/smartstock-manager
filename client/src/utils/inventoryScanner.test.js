import test from "node:test";
import assert from "node:assert/strict";
import {
  convertInventoryQuantity,
  getInventoryUnitOptions,
  resolveInventoryScannerCode,
} from "./inventoryScanner.js";

test("inventory scanner resolves exact codes and rejects unknown or ambiguous codes", () => {
  const items = [
    { id: 1, name: "Tea", barcode: "123", sku: "TEA-1" },
    { id: 2, name: "Coffee", barcode: "123", sku: "COFFEE-1" },
  ];
  assert.equal(resolveInventoryScannerCode(items, " 123 ").status, "ambiguous");
  assert.equal(resolveInventoryScannerCode(items.slice(0, 1), "tea-1").item.id, 1);
  assert.equal(resolveInventoryScannerCode(items, "999").status, "unknown");
  assert.equal(resolveInventoryScannerCode(items, "").status, "empty");
});

test("inventory unit conversion supports pieces and configurable package units", () => {
  const item = {
    stockUnit: "pcs",
    sellingUnit: "pcs",
    packageUnit: "carton",
    unitsPerPackage: 24,
  };
  const options = getInventoryUnitOptions(item);
  assert.equal(convertInventoryQuantity(2, options, "carton"), 48);
  assert.equal(convertInventoryQuantity(3, options, "pcs"), 3);
  assert.equal(convertInventoryQuantity(-1, options, "pcs"), null);
  assert.equal(convertInventoryQuantity(-2, options, "carton", { allowNegative: true }), -48);
  assert.equal(convertInventoryQuantity("bad", options, "pcs"), null);
});
