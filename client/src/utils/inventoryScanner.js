export const normalizeInventoryCode = (value) =>
  String(value ?? "").trim().toUpperCase();

export const resolveInventoryScannerCode = (items, rawCode) => {
  const code = normalizeInventoryCode(rawCode);
  if (!code) return { code, status: "empty", item: null };
  const matches = items.filter((item) =>
    [item.barcode, item.sku]
      .some((value) => normalizeInventoryCode(value) === code));
  if (matches.length === 1) {
    return { code, status: "matched", item: matches[0] };
  }
  if (matches.length > 1) {
    return { code, status: "ambiguous", item: null };
  }
  return { code, status: "unknown", item: null };
};

export const getInventoryUnitOptions = (item) => {
  if (!item) return [{ value: "pcs", label: "Pieces", multiplier: 1 }];
  const stockUnit = String(item.stockUnit || item.stock_unit || "pcs");
  const sellingUnit = String(item.sellingUnit || item.selling_unit || stockUnit);
  const packageUnit = String(item.packageUnit || item.package_unit || "").trim();
  const unitsPerPackage = Number(item.unitsPerPackage || item.units_per_package || 1);
  const options = [{ value: stockUnit, label: stockUnit, multiplier: 1 }];
  if (sellingUnit && sellingUnit !== stockUnit) {
    options.push({ value: sellingUnit, label: sellingUnit, multiplier: 1 });
  }
  if (packageUnit) {
    options.push({
      value: packageUnit,
      label: packageUnit,
      multiplier: unitsPerPackage > 0 ? unitsPerPackage : 1,
    });
  }
  return options;
};

export const convertInventoryQuantity = (amount, unitOptions, unit, { allowNegative = false } = {}) => {
  const quantity = Number(amount);
  if (!Number.isFinite(quantity) || (!allowNegative && quantity < 0)) return null;
  const selected = unitOptions.find((option) => option.value === unit);
  const multiplier = Number(selected?.multiplier || 1);
  if (!Number.isFinite(multiplier) || multiplier <= 0) return null;
  return quantity * multiplier;
};
