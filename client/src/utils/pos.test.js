import test from "node:test";
import assert from "node:assert/strict";
import {
  acceptCameraBarcode,
  addCartItem,
  BarcodeScanBuffer,
  calculatePosTotals,
  changeCartQuantity,
  createBarcodeIndex,
  filterPosItems,
  normalizePosItem,
  resolveBarcode,
  storeProductCacheKey,
  validatePosCheckout,
} from "./pos.js";

const products = [
  { id: 1, name: "Rice", barcode: "00012345", sku: "RICE-1" },
  { id: 2, name: "Beans", barcode: "00054321", sku: "BEANS-2" },
];

test("POS product search hides the catalog until a name, SKU, or barcode is searched", () => {
  assert.deepEqual(filterPosItems(products, ""), []);
  assert.deepEqual(filterPosItems(products, "   "), []);
  assert.deepEqual(filterPosItems(products, " rice "), [products[0]]);
  assert.deepEqual(filterPosItems(products, "beans-2"), [products[1]]);
  assert.deepEqual(filterPosItems(products, "000543"), [products[1]]);
  assert.deepEqual(filterPosItems(products, "not found"), []);
});

test("barcode lookup is exact, normalized, and refuses duplicate codes", () => {
  const index = createBarcodeIndex(products);
  assert.equal(resolveBarcode(index, " 00012345 ").item.name, "Rice");
  assert.equal(resolveBarcode(index, { code: "rice-1" }).item.name, "Rice");
  assert.equal(resolveBarcode(index, "000123").item, null);
  assert.equal(resolveBarcode(index, "unknown").ambiguous, false);

  const duplicateIndex = createBarcodeIndex([
    ...products,
    { id: 3, name: "Duplicate", barcode: "00012345", sku: "DUP-3" },
  ]);
  assert.deepEqual(resolveBarcode(duplicateIndex, "00012345"), {
    code: "00012345",
    item: null,
    ambiguous: true,
  });
});

test("USB scanner buffer accepts rapid complete reads and rejects slow typing", () => {
  const scanner = new BarcodeScanBuffer();
  for (const [index, key] of [..."12345678"].entries()) {
    assert.equal(scanner.push(key, index * 8), "");
  }
  assert.equal(scanner.push("Enter", 72), "12345678");

  for (const [index, key] of [..."12345678"].entries()) {
    scanner.push(key, 1000 + index * 120);
  }
  assert.equal(scanner.push("Enter", 1960), "");

  scanner.push("1", 3000);
  scanner.push("2", 3010);
  assert.equal(scanner.push("Enter", 3020), "");
});

test("USB scanner buffer accepts Tab as an Enter-equivalent suffix", () => {
  const scanner = new BarcodeScanBuffer();
  for (const [index, key] of [..."EAN128"].entries()) {
    assert.equal(scanner.push(key, index * 8), "");
  }
  assert.equal(scanner.push("Tab", 56), "EAN128");
});

test("camera scanner suppresses repeat frames without blocking later scans", () => {
  const history = new Map();
  assert.equal(acceptCameraBarcode(history, "12345", 100), true);
  assert.equal(acceptCameraBarcode(history, "12345", 800), false);
  assert.equal(acceptCameraBarcode(history, "12345", 1200), true);
  assert.equal(acceptCameraBarcode(history, "54321", 1300), true);
});

test("offline product caches use a separate key for each admin and store", () => {
  assert.notEqual(storeProductCacheKey("admin-a", "store-a"), storeProductCacheKey("admin-b", "store-a"));
  assert.notEqual(storeProductCacheKey("admin-a", "store-a"), storeProductCacheKey("admin-a", "store-b"));
});

test("cart quantities honor minimums, sale steps, and stock limits", () => {
  const item = normalizePosItem({
    id: "rice",
    name: "Rice",
    quantity: 11,
    retail_price: "2.50",
    min_sale_qty: 3,
    sale_step: 2,
  });
  assert.equal(item.retailPrice, 2.5);

  let result = addCartItem([], item);
  assert.equal(result.error, null);
  assert.equal(result.cart[0].qty, 3);

  result = changeCartQuantity(result.cart, "rice", 1);
  assert.equal(result.cart[0].qty, 5);
  result = changeCartQuantity(result.cart, "rice", -1);
  assert.equal(result.cart[0].qty, 3);
  assert.equal(changeCartQuantity(result.cart, "rice", -1).error, "Minimum sale quantity is 3");

  result = addCartItem(result.cart, item);
  assert.equal(result.cart[0].qty, 7);
  assert.equal(addCartItem(result.cart, item, 20).error, "Insufficient stock");

  const fullStockItem = { ...item, quantity: 5 };
  const fullCart = addCartItem([], fullStockItem, 5).cart;
  assert.equal(changeCartQuantity(fullCart, "rice", 1).error, "Stock limit reached");
});

test("POS totals round line values and apply discount before tax", () => {
  const totals = calculatePosTotals([
    { retailPrice: 1.005, qty: 1 },
    { retailPrice: 2.1, qty: 2 },
  ], 0.1, 10);
  assert.deepEqual(totals, {
    subtotal: 5.21,
    discount: 0.1,
    tax: 0.51,
    total: 5.62,
  });
});

test("checkout validation covers sale, amount, customer, and payment-provider requirements", () => {
  const cart = [{ qty: 1, retailPrice: 100 }];
  const validCash = {
    cart,
    discountAmount: 0,
    taxRate: 0,
    paymentType: "cash",
    cashReceived: 100,
  };
  assert.equal(validatePosCheckout({ ...validCash, cart: [] }), "Cart empty");
  assert.equal(validatePosCheckout({ ...validCash, discountAmount: 101 }), "Discount must be between zero and subtotal");
  assert.equal(validatePosCheckout({ ...validCash, taxRate: 101 }), "Tax must be between 0 and 100 percent");
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "cash", cashReceived: 50 }), "Select a customer for an unpaid balance");
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "cash", cashReceived: 50, selectedCustomerId: "customer-1" }), null);
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "credit", cashReceived: 101, customerName: "Riley" }), "Paid now cannot exceed the sale total");
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "credit", cashReceived: 0 }), "Select a customer or enter a name for a credit sale");
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "mpesa" }), "Enter the M-Pesa phone number for the payment prompt");
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "mpesa", paymentPhone: "+254700000000" }), null);
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "paystack" }), "An email address is required for this payment method");
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "pesapal", customerEmail: "buyer@example.com" }), null);
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "terminal" }), "Enter the terminal receipt or authorization reference");
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "terminal", terminalReference: "BANK-123" }), null);
  assert.equal(validatePosCheckout({ ...validCash, paymentType: "stripe" }), null);
});
