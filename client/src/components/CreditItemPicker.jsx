import { useState } from "react";
import CameraScanner from "./CameraScanner";
import { resolveInventoryScannerCode } from "../utils/inventoryScanner";

const itemId = (item) => item?.id ?? item?.postgres_id ?? item?.sku;
const itemPrice = (item) => Number(item?.retail_price ?? item?.retailPrice ?? 0);
const itemStock = (item) => Number(item?.quantity ?? item?.stock ?? 0);
const itemMinimum = (item) => Number(item?.min_sale_qty ?? item?.minSaleQty ?? 1) || 1;
const itemStep = (item) => Number(item?.sale_step ?? item?.saleStep ?? 1) || 1;
const itemUnit = (item) => item?.selling_unit || item?.sellingUnit ||
  item?.stock_unit || item?.stockUnit || "pcs";

export default function CreditItemPicker({
  products,
  value,
  onChange,
  onError,
  disabled = false,
}) {
  const [selectedItemId, setSelectedItemId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [barcode, setBarcode] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);

  const findProduct = (id) => products.find((item) => String(itemId(item)) === String(id));

  const addProduct = (product, amount = Number(quantity)) => {
    if (!product || !Number.isFinite(amount) || amount <= 0) {
      onError("Choose a product and enter a valid quantity");
      return;
    }
    const stepCount = (amount - itemMinimum(product)) / itemStep(product);
    if (amount < itemMinimum(product) - 1e-8 ||
        Math.abs(stepCount - Math.round(stepCount)) > 1e-8) {
      onError(`${product.name} quantity must follow its minimum and sale step`);
      return;
    }
    const id = String(itemId(product));
    const existing = value.find((line) => String(line.itemId) === id);
    const nextQuantity = Number(existing?.quantity || 0) + amount;
    if (nextQuantity > itemStock(product)) {
      onError(`Only ${itemStock(product)} ${itemUnit(product)} of ${product.name} are in stock`);
      return;
    }
    onChange(existing
      ? value.map((line) => String(line.itemId) === id ? { ...line, quantity: nextQuantity } : line)
      : [...value, { itemId: id, quantity: amount }]);
    setSelectedItemId("");
    setQuantity("1");
    setBarcode("");
  };

  const addScannedCode = (rawCode) => {
    const result = resolveInventoryScannerCode(products, rawCode);
    if (result.status !== "matched") {
      onError(result.status === "ambiguous"
        ? `Barcode ${result.code} matches more than one product`
        : `No product matches barcode or SKU ${result.code}`);
      return;
    }
    const product = result.item;
    const minimum = Number(product.min_sale_qty ?? product.minSaleQty ?? 1);
    addProduct(product, minimum > 0 ? minimum : 1);
  };

  const updateQuantity = (line, rawValue) => {
    const nextQuantity = Number(rawValue);
    const product = findProduct(line.itemId);
    if (!product || !Number.isFinite(nextQuantity) || nextQuantity <= 0) return;
    const stepCount = (nextQuantity - itemMinimum(product)) / itemStep(product);
    if (nextQuantity < itemMinimum(product) - 1e-8 ||
        Math.abs(stepCount - Math.round(stepCount)) > 1e-8) {
      onError(`${product.name} quantity must follow its minimum and sale step`);
      return;
    }
    if (nextQuantity > itemStock(product)) {
      onError(`Only ${itemStock(product)} ${itemUnit(product)} of ${product.name} are in stock`);
      return;
    }
    onChange(value.map((current) => String(current.itemId) === String(line.itemId)
      ? { ...current, quantity: nextQuantity }
      : current));
  };

  const total = value.reduce((sum, line) => {
    const product = findProduct(line.itemId);
    return sum + itemPrice(product) * Number(line.quantity || 0);
  }, 0);

  return (
    <section className="space-y-3 rounded border p-3 md:col-span-3" aria-label="Credit items">
      <h3 className="font-medium">Borrowed Items</h3>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="block space-y-1 text-sm font-medium">
          <span>Scan Barcode / SKU</span>
          <input
            className="w-full rounded border border-gray-300 bg-white p-2 dark:bg-gray-800 dark:border-gray-600"
            value={barcode}
            disabled={disabled}
            placeholder="Scan with camera or USB scanner, then press Enter"
            onChange={(event) => setBarcode(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addScannedCode(barcode);
              }
            }}
          />
        </label>
        <label className="block space-y-1 text-sm font-medium">
          <span>Choose Product</span>
          <select
            className="w-full rounded border border-gray-300 bg-white p-2 dark:bg-gray-800 dark:border-gray-600"
            value={selectedItemId}
            disabled={disabled}
            onChange={(event) => {
              const nextId = event.target.value;
              setSelectedItemId(nextId);
              setQuantity(String(itemMinimum(findProduct(nextId))));
            }}
          >
            <option value="">Select a product</option>
            {products.map((product) => (
              <option key={itemId(product)} value={itemId(product)}>
                {product.name} · {itemStock(product)} {itemUnit(product)} · Ksh {itemPrice(product).toFixed(2)}
              </option>
            ))}
          </select>
        </label>
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <label className="block min-w-20 flex-1 space-y-1 text-sm font-medium">
            <span>Quantity</span>
            <input
              className="w-full rounded border border-gray-300 bg-white p-2 dark:bg-gray-800 dark:border-gray-600"
              type="number"
              min={selectedItemId ? itemMinimum(findProduct(selectedItemId)) : 1}
              step={selectedItemId ? itemStep(findProduct(selectedItemId)) : 1}
              value={quantity}
              disabled={disabled}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="rounded border px-3 py-2"
            disabled={disabled || !selectedItemId}
            onClick={() => addProduct(findProduct(selectedItemId))}
          >
            Add
          </button>
          <button
            type="button"
            className="rounded border px-3 py-2"
            disabled={disabled}
            aria-pressed={scannerOpen}
            onClick={() => setScannerOpen((open) => !open)}
          >
            {scannerOpen ? "Close camera" : "Camera"}
          </button>
        </div>
      </div>

      {scannerOpen && (
        <CameraScanner
          enableHardwareScanner={false}
          onDetected={(result) => addScannedCode(result?.code ?? result)}
          onClose={() => setScannerOpen(false)}
        />
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left"><th className="py-2">Item</th><th>Qty / unit</th><th>Unit price</th><th>Line total</th><th /></tr></thead>
          <tbody>{value.map((line) => {
            const product = findProduct(line.itemId);
            if (!product) return null;
            const price = itemPrice(product);
            return (
              <tr key={line.itemId} className="border-b">
                <td className="py-2">{product.name}</td>
                <td>
                  <input
                    className="w-24 rounded border p-1"
                    type="number"
                    min={itemMinimum(product)}
                    max={itemStock(product)}
                    step={itemStep(product)}
                    aria-label={`Quantity of ${product.name}`}
                    value={line.quantity}
                    disabled={disabled}
                    onChange={(event) => updateQuantity(line, event.target.value)}
                  /> {itemUnit(product)}
                </td>
                <td>Ksh {price.toFixed(2)}</td>
                <td>Ksh {(price * Number(line.quantity)).toFixed(2)}</td>
                <td>
                  <button
                    type="button"
                    className="text-red-700 underline"
                    disabled={disabled}
                    onClick={() => onChange(value.filter((current) => String(current.itemId) !== String(line.itemId)))}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <p className="text-right font-semibold">Items total: Ksh {total.toFixed(2)}</p>
    </section>
  );
}
