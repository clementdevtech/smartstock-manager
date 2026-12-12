import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInventoryPayload,
  findDuplicateInventorySku,
  normalizeInventoryForForm,
  normalizeInventoryItem,
} from "./inventory.js";

const defaults = () => ({
  name: "",
  sku: "",
  costPrice: 0,
  retailPrice: 0,
  wholesalePrice: 0,
  quantity: 0,
  lowStockThreshold: 5,
  unitsPerPackage: 1,
  minSaleQty: 1,
  saleStep: 1,
});

test("inventory normalization keeps legacy and business-specific fields", () => {
  const item = normalizeInventoryItem({
    id: 8,
    retail_price: "12.5",
    units_per_package: "6",
    min_sale_qty: "2",
    batch_number: "B-12",
    expiry_date: "2027-01-31",
    storage_location: "Cold room",
  });
  assert.equal(item.retailPrice, 12.5);
  assert.equal(item.unitsPerPackage, 6);
  assert.equal(item.minSaleQty, 2);
  assert.equal(item.batchNumber, "B-12");
  assert.equal(item.expiryDate, "2027-01-31");
  assert.equal(item.storageLocation, "Cold room");
  assert.equal(normalizeInventoryForForm(item, "pharmacy", defaults).batchNumber, "B-12");
});

test("SKU duplication is case-insensitive, store-scoped, and permits editing the same item", () => {
  const items = [
    { id: 3, storeId: "store-a", sku: "SKU-1" },
    { id: 4, storeId: "store-b", sku: "SKU-2" },
  ];
  assert.equal(findDuplicateInventorySku(items, " sku-1 ", null, "store-a").id, 3);
  assert.equal(findDuplicateInventorySku(items, "SKU-1", { id: 3 }, "store-a"), null);
  assert.equal(findDuplicateInventorySku(items, "SKU-2", null, "store-a"), null);
});

test("inventory payloads validate shared fields and retain per-store-type metadata", () => {
  const form = {
    name: "  Medicine  ",
    sku: "M-1",
    costPrice: "5",
    retailPrice: "8",
    wholesalePrice: "7",
    quantity: "10",
    lowStockThreshold: "2",
    unitsPerPackage: "1",
    minSaleQty: "1",
    saleStep: "1",
    batchNumber: "LOT-4",
    expiryDate: "2027-02-01",
  };
  const result = buildInventoryPayload(form, "pharmacy", "store-a");
  assert.equal(result.error, undefined);
  assert.equal(result.data.name, "Medicine");
  assert.equal(result.data.businessType, "pharmacy");
  assert.equal(result.data.batchNumber, "LOT-4");
  assert.equal(result.data.storeId, "store-a");
  assert.equal(buildInventoryPayload({ ...form, sku: "" }, "retail", "store-a").error, "SKU or barcode is required");
  assert.match(buildInventoryPayload({ ...form, quantity: "-1" }, "retail", "store-a").error, /cannot be negative/);
});
