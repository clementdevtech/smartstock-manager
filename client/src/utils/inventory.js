import { normalizeBusinessType } from "./businessTypes.js";

const readNumber = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const itemId = (item) => item?._id ?? item?.id;

export const normalizeInventoryItem = (item) => ({
  ...item,
  retailPrice: readNumber(item.retail_price ?? item.retailPrice),
  wholesalePrice: readNumber(item.wholesale_price ?? item.wholesalePrice),
  costPrice: readNumber(item.cost_price ?? item.costPrice),
  quantity: readNumber(item.quantity),
  lowStockThreshold: readNumber(item.low_stock_threshold ?? item.lowStockThreshold, 5),
  minSaleQty: readNumber(item.min_sale_qty ?? item.minSaleQty, 1),
  saleStep: readNumber(item.sale_step ?? item.saleStep, 1),
  unitsPerPackage: readNumber(item.units_per_package ?? item.unitsPerPackage, 1),
  stockUnit: item.stock_unit ?? item.stockUnit ?? "pcs",
  sellingUnit: item.selling_unit ?? item.sellingUnit ?? "pcs",
  packageUnit: item.package_unit ?? item.packageUnit ?? "",
  batchNumber: item.batch_number ?? item.batchNumber ?? "",
  expiryDate: item.expiry_date ?? item.expiryDate ?? "",
  storageLocation: item.storage_location ?? item.storageLocation ?? "",
  supplier: typeof item.supplier === "string"
    ? item.supplier
    : item.supplier?.name || "",
});

export const normalizeInventoryForForm = (item, businessType, defaults) => ({
  ...defaults(businessType),
  ...normalizeInventoryItem(item),
  costPrice: item.cost_price ?? item.costPrice ?? "",
  retailPrice: item.retail_price ?? item.retailPrice ?? "",
  wholesalePrice: item.wholesale_price ?? item.wholesalePrice ?? "",
  quantity: item.quantity ?? "",
});

export const findDuplicateInventorySku = (items, sku, editingItem, storeId) => {
  const normalizedSku = String(sku || "").trim().toUpperCase();
  if (!normalizedSku) return null;

  const editingId = itemId(editingItem);
  return items.find((item) => {
    const sameStore = !item.storeId || String(item.storeId) === String(storeId);
    const sameSku = String(item.sku || "").trim().toUpperCase() === normalizedSku;
    const sameItem = editingId != null && String(itemId(item)) === String(editingId);
    return sameStore && sameSku && !sameItem;
  }) || null;
};

export const buildInventoryPayload = (formData, businessType, storeId) => {
  const name = String(formData.name || "").trim();
  const sku = String(formData.sku || "").trim();
  if (!name) return { error: "Item name is required" };
  if (!sku) return { error: "SKU or barcode is required" };

  const numericFields = {
    costPrice: formData.costPrice,
    retailPrice: formData.retailPrice,
    wholesalePrice: formData.wholesalePrice,
    quantity: formData.quantity,
    lowStockThreshold: formData.lowStockThreshold,
    unitsPerPackage: formData.unitsPerPackage,
    minSaleQty: formData.minSaleQty,
    saleStep: formData.saleStep,
  };
  const numeric = Object.fromEntries(
    Object.entries(numericFields).map(([field, value]) => [field, Number(value)]),
  );
  if (Object.values(numeric).some((value) => !Number.isFinite(value))) {
    return { error: "Enter valid numeric values for price and stock fields" };
  }
  if (numeric.costPrice < 0 || numeric.retailPrice < 0 || numeric.wholesalePrice < 0) {
    return { error: "Prices cannot be negative" };
  }
  if (numeric.quantity < 0 || numeric.lowStockThreshold < 0) {
    return { error: "Stock and low-stock threshold cannot be negative" };
  }
  if (numeric.unitsPerPackage <= 0 || numeric.minSaleQty <= 0 || numeric.saleStep <= 0) {
    return { error: "Package size, minimum sale quantity, and sale step must be greater than zero" };
  }

  return {
    data: {
      ...formData,
      name,
      sku,
      ...numeric,
      packageUnit: String(formData.packageUnit || "").trim() || null,
      batchNumber: String(formData.batchNumber || "").trim() || null,
      expiryDate: String(formData.expiryDate || "").trim() || null,
      storageLocation: String(formData.storageLocation || "").trim() || null,
      supplier: String(formData.supplier || "").trim(),
      businessType: normalizeBusinessType(businessType),
      storeId: String(storeId),
    },
  };
};
