const finiteNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const positiveNumber = (value, fallback) => {
  const number = finiteNumber(value, fallback);
  return number > 0 ? number : fallback;
};

const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export const normalizePosItem = (item) => ({
  ...item,
  retailPrice: finiteNumber(item.retail_price ?? item.retailPrice),
  wholesalePrice: finiteNumber(item.wholesale_price ?? item.wholesalePrice),
  costPrice: finiteNumber(item.cost_price ?? item.costPrice),
  quantity: finiteNumber(item.quantity),
  minSaleQty: positiveNumber(item.min_sale_qty ?? item.minSaleQty, 1),
  saleStep: positiveNumber(item.sale_step ?? item.saleStep, 1),
  unitsPerPackage: positiveNumber(item.units_per_package ?? item.unitsPerPackage, 1),
  stockUnit: item.stock_unit ?? item.stockUnit ?? "pcs",
  sellingUnit: item.selling_unit ?? item.sellingUnit ?? "pcs",
  packageUnit: item.package_unit ?? item.packageUnit ?? null,
});

export const filterPosItems = (items, search) => {
  const query = String(search || "").trim().toLowerCase();
  if (!query) return [];

  return items.filter((item) =>
    [item.name, item.sku, item.barcode]
      .some((value) => String(value || "").toLowerCase().includes(query))
  );
};

export const storeProductCacheKey = (adminId, storeId) =>
  `offline_products:${encodeURIComponent(String(adminId || "unknown"))}:${encodeURIComponent(String(storeId || "default"))}`;

export const createBarcodeIndex = (items) => {
  const index = new Map();
  const addCode = (rawCode, item) => {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code) return;
    if (!index.has(code)) {
      index.set(code, item);
      return;
    }

    const existing = index.get(code);
    if (
      existing &&
      String(existing.id) !== String(item.id)
    ) {
      index.set(code, null);
    }
  };

  for (const item of items) {
    addCode(item.barcode, item);
    addCode(item.sku, item);
  }
  return index;
};

export const resolveBarcode = (index, rawValue) => {
  const rawCode = typeof rawValue === "string"
    ? rawValue
    : rawValue?.code || rawValue?.barcode || rawValue?.sku || "";
  const code = String(rawCode).trim().toUpperCase();
  if (!code || !index.has(code)) return { code, item: null, ambiguous: false };
  const item = index.get(code);
  return { code, item, ambiguous: !item };
};

export class BarcodeScanBuffer {
  constructor({
    minimumLength = 3,
    maximumLength = 80,
    maximumGapMs = 80,
    maximumAverageDelayMs = 50,
  } = {}) {
    this.minimumLength = minimumLength;
    this.maximumLength = maximumLength;
    this.maximumGapMs = maximumGapMs;
    this.maximumAverageDelayMs = maximumAverageDelayMs;
    this.value = "";
    this.startedAt = null;
    this.lastAt = null;
  }

  reset() {
    this.value = "";
    this.startedAt = null;
    this.lastAt = null;
  }

  push(key, timestamp = Date.now()) {
    if (this.lastAt !== null && timestamp - this.lastAt > this.maximumGapMs) {
      this.reset();
    }

    if (key === "Enter" || key === "Tab") {
      const duration = this.startedAt === null ? 0 : timestamp - this.startedAt;
      const averageDelay = this.value.length > 1
        ? duration / (this.value.length - 1)
        : 0;
      const result = this.value.length >= this.minimumLength &&
        averageDelay <= this.maximumAverageDelayMs
        ? this.value.trim()
        : "";
      this.reset();
      return result;
    }

    if (typeof key !== "string" || !/^[0-9A-Za-z._/-]$/.test(key)) {
      this.reset();
      return "";
    }

    if (this.startedAt === null) this.startedAt = timestamp;
    if (this.value.length >= this.maximumLength) {
      this.reset();
      return "";
    }

    this.value += key;
    this.lastAt = timestamp;
    return "";
  }
}

export const isAllowedScannerTarget = (target, searchInput) => {
  if (target === searchInput) return true;
  const tagName = String(target?.tagName || "").toUpperCase();
  return tagName === "BODY" || tagName === "HTML";
};

export const acceptCameraBarcode = (
  history,
  code,
  timestamp = Date.now(),
  cooldownMs = 1000,
) => {
  const lastSeen = history.get(code);
  if (lastSeen !== undefined && timestamp - lastSeen < cooldownMs) return false;

  history.set(code, timestamp);
  history.forEach((seenAt, seenCode) => {
    if (timestamp - seenAt > cooldownMs * 5) history.delete(seenCode);
  });
  return true;
};

const saleRules = (item) => ({
  minimum: positiveNumber(item.minSaleQty, 1),
  step: positiveNumber(item.saleStep, 1),
});

const fitSaleStep = (quantity, item) => {
  const { minimum, step } = saleRules(item);
  if (quantity <= minimum) return minimum;
  return minimum + Math.ceil((quantity - minimum) / step - 1e-9) * step;
};

export const addCartItem = (cart, item, requestedQuantity = null) => {
  if (!item || item.id == null) return { cart, error: "This product cannot be added to the cart" };

  const { minimum } = saleRules(item);
  const quantity = fitSaleStep(
    requestedQuantity == null ? minimum : finiteNumber(requestedQuantity, minimum),
    item,
  );
  const stock = finiteNumber(item.quantity);
  if (stock < quantity) return { cart, error: "Insufficient stock" };

  const existing = cart.find((entry) => String(entry.cartId) === String(item.id));
  if (!existing) {
    return {
      cart: [...cart, { ...item, cartId: item.id, qty: quantity }],
      error: null,
    };
  }

  const nextQuantity = fitSaleStep(existing.qty + quantity, item);
  if (nextQuantity > stock) return { cart, error: "Stock limit reached" };
  return {
    cart: cart.map((entry) => String(entry.cartId) === String(item.id)
      ? { ...entry, qty: nextQuantity }
      : entry),
    error: null,
  };
};

export const changeCartQuantity = (cart, cartId, direction) => {
  const item = cart.find((entry) => String(entry.cartId) === String(cartId));
  if (!item) return { cart, error: null };
  const { minimum, step } = saleRules(item);
  const nextQuantity = item.qty + Math.sign(direction) * step;
  if (nextQuantity < minimum - 1e-9) {
    return { cart, error: `Minimum sale quantity is ${minimum}` };
  }
  if (nextQuantity > finiteNumber(item.quantity)) {
    return { cart, error: "Stock limit reached" };
  }
  return {
    cart: cart.map((entry) => String(entry.cartId) === String(cartId)
      ? { ...entry, qty: nextQuantity }
      : entry),
    error: null,
  };
};

export const calculatePosTotals = (cart, discountAmount = 0, taxRate = 0) => {
  const subtotal = roundMoney(cart.reduce(
    (sum, item) => sum + roundMoney(finiteNumber(item.retailPrice) * finiteNumber(item.qty)),
    0,
  ));
  const discount = finiteNumber(discountAmount);
  const rate = finiteNumber(taxRate);
  const taxable = Math.max(0, subtotal - discount);
  const tax = roundMoney(taxable * (rate / 100));
  return {
    subtotal,
    discount,
    tax,
    total: roundMoney(taxable + tax),
  };
};

export const validatePosCheckout = ({
  cart,
  discountAmount,
  taxRate,
  paymentType,
  cashReceived,
  selectedCustomerId,
  customerName,
  paymentPhone,
  paymentEmail,
  customerEmail,
  terminalReference,
}) => {
  if (!Array.isArray(cart) || cart.length === 0) return "Cart empty";
  if (cart.some((item) => !Number.isFinite(Number(item.qty)) || Number(item.qty) <= 0)) {
    return "Cart quantities must be greater than zero";
  }

  const { subtotal, total } = calculatePosTotals(cart, discountAmount, taxRate);
  const discount = Number(discountAmount);
  const tax = Number(taxRate);
  if (!Number.isFinite(discount) || discount < 0 || discount > subtotal) {
    return "Discount must be between zero and subtotal";
  }
  if (!Number.isFinite(tax) || tax < 0 || tax > 100) {
    return "Tax must be between 0 and 100 percent";
  }

  const allowedPaymentTypes = ["cash", "mpesa", "stripe", "paystack", "pesapal", "terminal", "credit"];
  if (!allowedPaymentTypes.includes(paymentType)) return "Select a valid payment method";

  const received = Number(cashReceived);
  if (["cash", "credit"].includes(paymentType) &&
      (!Number.isFinite(received) || received < 0)) {
    return "Enter a valid payment amount";
  }
  if (paymentType === "credit" && received > total) {
    return "Paid now cannot exceed the sale total";
  }
  if (paymentType === "cash" && received < total &&
      !selectedCustomerId && !String(customerName || "").trim()) {
    return "Select a customer for an unpaid balance";
  }
  if (paymentType === "credit" &&
      !selectedCustomerId && !String(customerName || "").trim()) {
    return "Select a customer or enter a name for a credit sale";
  }
  if (paymentType === "terminal" && !String(terminalReference || "").trim()) {
    return "Enter the terminal receipt or authorization reference";
  }
  if (paymentType === "mpesa" && !String(paymentPhone || "").trim()) {
    return "Enter the M-Pesa phone number for the payment prompt";
  }
  if (["paystack", "pesapal"].includes(paymentType) &&
      !(String(paymentEmail || "").trim() || String(customerEmail || "").trim())) {
    return "An email address is required for this payment method";
  }

  return null;
};
