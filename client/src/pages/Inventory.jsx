import { useEffect, useMemo, useState } from "react";
import {
  PlusCircle,
  Trash2,
  Edit3,
  Package,
  Search,
  AlertTriangle,
  Loader2,
  Barcode,
  ScanLine,
} from "lucide-react";
import Modal from "../components/Modal";
import Toast from "../components/Toast";
import { api, apiUrl, getAuthToken } from "../utils/api";
import { useBusiness } from "../context/BusinessContext";
import CameraScanner from "../components/CameraScanner";
import {
  buildInventoryPayload,
  findDuplicateInventorySku,
  normalizeInventoryForForm,
  normalizeInventoryItem,
} from "../utils/inventory";
import {
  convertInventoryQuantity,
  getInventoryUnitOptions,
  resolveInventoryScannerCode,
} from "../utils/inventoryScanner";

const getDefaultForm = () => {
  return {
    name: "",
    sku: "",
    supplier: "",

    /* COSTING */
    costPrice: 0,
    retailPrice: 0,
    wholesalePrice: 0,

    /* STOCK */
    quantity: 0,
    lowStockThreshold: 5,

    /* UNIT SYSTEM */
    stockUnit: "pcs",
    sellingUnit: "pcs",
    unitsPerPackage: 1,
    packageUnit: "",
    minSaleQty: 1,
    saleStep: 1,

    /* OPTIONAL */
    category: "general",
    entryDate: "",
    expiryDate: "",
  };
};


/* =====================================================
   Normalize API Item For Form (handles legacy and new fields)
===================================================== */
const UNIT_OPTIONS = [
  { value: "pcs", label: "Pieces" },
  { value: "kg", label: "Kilograms" },
  { value: "g", label: "Grams" },
  { value: "packet", label: "Packets" },
  { value: "sachet", label: "Sachets" },
  { value: "box", label: "Box" },
  { value: "bale", label: "Bale" },
  { value: "carton", label: "Carton" },
  { value: "bottle", label: "Bottle" },
];

const Inventory = () => {
  const { businessType } = useBusiness();

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  const [showModal, setShowModal] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [formData, setFormData] = useState(getDefaultForm());

  const [toast, setToast] = useState(null);
  const [search, setSearch] = useState("");
  const [showScanner, setShowScanner] = useState(false);
  const [importing, setImporting] = useState(false);
  const [inventoryScannerOpen, setInventoryScannerOpen] = useState(false);
  const [scannerCode, setScannerCode] = useState("");
  const [scannedItem, setScannedItem] = useState(null);
  const [scannerStatus, setScannerStatus] = useState("");
  const [movementType, setMovementType] = useState("receive");
  const [movementAmount, setMovementAmount] = useState("1");
  const [movementUnit, setMovementUnit] = useState("pcs");
  const [movementSubmitting, setMovementSubmitting] = useState(false);
  const movementIdRef = useMemo(() => ({ value: "" }), []);

  const storeId = localStorage.getItem("storeId"); 

  /* =====================================================
     Reset form when business type changes
  ===================================================== */
  useEffect(() => {
    setFormData(getDefaultForm());
  }, [businessType]);

  /* =====================================================
     Fetch Inventory (Hybrid-safe)
  ===================================================== */
const fetchItems = async () => {
  try {

    setLoading(true);
    const cacheKey = `offline_inventory:${String(storeId || "default")}`;
    if (!navigator.onLine) {
      const cached = JSON.parse(localStorage.getItem(cacheKey) || "[]");
      if (!Array.isArray(cached)) throw new Error("Offline inventory data is invalid");
      setItems(cached.map(normalizeInventoryItem));
      setToast({
        message: cached.length
          ? "Offline inventory cache loaded"
          : "No offline inventory cache is available",
        type: cached.length ? "warning" : "error",
      });
      return;
    }

    const res = await api(`/api/items?storeId=${storeId}`, "GET");

    const normalized = (Array.isArray(res) ? res : []).map(normalizeInventoryItem);

    setItems(normalized);
    localStorage.setItem(cacheKey, JSON.stringify(normalized));


  } catch (err) {

    console.error(err);
    try {
      const cacheKey = `offline_inventory:${String(storeId || "default")}`;
      const cached = JSON.parse(localStorage.getItem(cacheKey) || "[]");
      if (Array.isArray(cached) && cached.length) {
        setItems(cached.map(normalizeInventoryItem));
        setToast({
          message: "Server unavailable; using cached offline inventory",
          type: "warning",
        });
      } else {
        setToast({ message: "Failed to load inventory", type: "error" });
      }
    } catch {
      setToast({ message: "Failed to load inventory", type: "error" });
    }

  } finally {

    setLoading(false);

  }
};



useEffect(() => {
  if (storeId) fetchItems();
}, [storeId]);


useEffect(() => {
  if (!formData.sku && formData.name) {
    setFormData((prev) => ({
      ...prev,
      sku: prev.name.replace(/\s+/g, "-").toLowerCase(),
    }));
  }
}, [formData.name]);

  /* =====================================================
     Business-aware Search
  ===================================================== */
  const filteredItems = useMemo(() => {
    if (!search) return items;

    return items.filter((i) =>
      `
      ${i.name}
      ${i.sku || ""}
      ${i.batchNumber || ""}
      ${i.storageLocation || ""}
      `
        .toLowerCase()
        .includes(search.toLowerCase())
    );
  }, [search, items]);

  /* =====================================================
     Stats (Hybrid safe numeric parsing)
  ===================================================== */
  const stats = useMemo(() => {
     return items.reduce(
        (acc, i) => {
          const qty = Number(i.quantity || 0);
          const cost = Number(i.costPrice || 0);
          const retail = Number(i.retailPrice || 0);

          acc.totalStock += qty;
          acc.totalValue += qty * cost;
          acc.totalProfit += qty * (retail - cost);
          

      return acc;
    },
    { totalStock: 0, totalValue: 0, totalProfit: 0 }
  );
}, [items]);

  const isLowStock = (item) =>
    Number(item.quantity) <= Number(item.lowStockThreshold || 5);

  const resolveScannedCode = (rawCode) => {
    const resolved = resolveInventoryScannerCode(items, rawCode);
    if (resolved.status === "empty") return;
    setScannerCode(resolved.code);
    setScannerStatus("");
    if (resolved.status === "matched") {
      setScannedItem(normalizeInventoryItem(resolved.item));
      setMovementAmount("1");
      setMovementUnit(resolved.item.stockUnit || resolved.item.stock_unit || "pcs");
      setScannerStatus(`Matched: ${resolved.item.name}`);
      return;
    }
    if (resolved.status === "ambiguous") {
      setScannedItem(null);
      setScannerStatus("This barcode is assigned to multiple products.");
      return;
    }

    setScannedItem(null);
    setScannerStatus(`Unknown barcode: ${resolved.code}`);
  };

  const searchManualScannerCode = () => {
    const query = String(scannerCode || "").trim();
    if (!query) {
      setScannerStatus("Enter a barcode, SKU, or product name.");
      return;
    }
    const exactCode = items.filter((item) =>
      [item.barcode, item.sku]
        .some((value) => String(value || "").trim().toUpperCase() === query.toUpperCase()));
    if (exactCode.length === 1) {
      resolveScannedCode(exactCode[0].barcode || exactCode[0].sku);
      return;
    }
    const nameMatches = items.filter((item) =>
      String(item.name || "").toLowerCase().includes(query.toLowerCase()));
    if (nameMatches.length === 1) {
      setScannedItem(normalizeInventoryItem(nameMatches[0]));
      setScannerStatus(`Matched: ${nameMatches[0].name}`);
      setScannerCode(String(nameMatches[0].barcode || nameMatches[0].sku || ""));
      setMovementUnit(nameMatches[0].stockUnit || nameMatches[0].stock_unit || "pcs");
      return;
    }
    if (nameMatches.length > 1) {
      setScannedItem(null);
      setScannerStatus(`${nameMatches.length} products match that name. Enter a barcode or a more specific name.`);
      return;
    }
    resolveScannedCode(query);
  };

  const registerUnknownBarcode = () => {
    setEditingItem(null);
    setFormData({
      ...getDefaultForm(),
      sku: scannerCode.trim(),
      name: "",
    });
    setInventoryScannerOpen(false);
    setShowModal(true);
  };

  const movementUnitOptions = (item) => {
    return getInventoryUnitOptions(item);
  };

  const submitStockMovement = async () => {
    if (!scannedItem) {
      setToast({ message: "Scan or select a product first", type: "error" });
      return;
    }
    const baseQuantity = convertInventoryQuantity(
      movementAmount,
      movementUnitOptions(scannedItem),
      movementUnit,
      { allowNegative: movementType === "adjustment" },
    );
    if (
      baseQuantity === null ||
      (movementType === "count" && baseQuantity < 0) ||
      (movementType === "adjustment" && baseQuantity === 0) ||
      (["receive", "damage", "return"].includes(movementType) && baseQuantity <= 0)
    ) {
      setToast({
        message: movementType === "adjustment"
          ? "Enter a non-zero adjustment quantity"
          : "Enter a valid positive stock quantity",
        type: "error",
      });
      return;
    }
    if (movementSubmitting) return;
    setMovementSubmitting(true);
    if (!movementIdRef.value) movementIdRef.value = crypto.randomUUID();

    try {
      const result = await api("/api/items/stock-movements", "POST", {
        movementId: movementIdRef.value,
        itemId: scannedItem.id,
        movementType,
        quantity: baseQuantity,
      });
      const finalQuantity = Number(result?.quantity);
      setScannedItem((current) => current ? {
        ...current,
        quantity: Number.isFinite(finalQuantity) ? finalQuantity : current.quantity,
      } : current);
      setToast({
        message: result?.replayed
          ? "This stock transaction was already recorded"
          : "Stock transaction recorded safely",
        type: "success",
      });
      movementIdRef.value = "";
      setScannedItem(null);
      setScannerCode("");
      setScannerStatus("Transaction complete. Scanner ready for the next product.");
      setMovementAmount("1");
      setMovementType("receive");
    } catch (movementError) {
      setToast({
        message: movementError?.message || "Could not save the stock transaction",
        type: "error",
      });
    } finally {
      setMovementSubmitting(false);
    }
  };

  /* =====================================================
     Save Item
  ===================================================== */
const handleSubmit = async (e) => {
  e.preventDefault();

  try {
    if (!storeId) {
      return setToast({
        message: "Store not configured. Please select a store.",
        type: "error",
      });
    }

    const payloadResult = buildInventoryPayload(formData, businessType, storeId);
    if (payloadResult.error) {
      return setToast({ message: payloadResult.error, type: "error" });
    }
    const payload = payloadResult.data;

    if (findDuplicateInventorySku(items, payload.sku, editingItem, storeId)) {
      return setToast({ message: "This SKU or barcode already exists in this store", type: "error" });
    }

    /* ================================
       SAVE ITEM
    ================================= */

    let savedItem;

    if (editingItem) {
      savedItem = await api(`/api/items/${editingItem.id}?storeId=${storeId}`, "PUT", payload);
      if (!savedItem?.id) throw new Error("The updated item was not returned by the server");

      setToast({
        message: "Item updated successfully",
        type: "success",
      });

      /* OPTIMISTIC UPDATE */
      setItems((prev) => prev.map((item) =>
        String(item._id || item.id) === String(editingItem._id || editingItem.id)
          ? normalizeInventoryItem({ ...item, ...payload })
          : item
      ));
    } else {
      savedItem = await api(`/api/items?storeId=${storeId}`, "POST", payload);
      if (!savedItem?.id) throw new Error("The created item was not returned by the server");

      setToast({
        message: "Item added successfully",
        type: "success",
      });

      /* OPTIMISTIC INSERT */
      setItems((prev) => [normalizeInventoryItem(savedItem), ...prev]);
    }

    /* ================================
       STOCK MOVEMENT AUDIT LOG
    ================================= */
/*
    try {
      await api(`/api/items/stock-movements?storeId=${storeId}`, "POST", {
        productId: savedItem?.id || editingItem?.id,
        quantity: payload.quantity,
        type: editingItem ? "adjustment" : "initial_stock",
        storeId,
        reference: editingItem ? "manual update" : "item creation",
      });
    } catch (auditErr) {
      console.warn("Stock movement log failed:", auditErr.message);
    }*/

    /* ================================
       RESET FORM
    ================================= */

    setShowModal(false);
    setEditingItem(null);
    setFormData(getDefaultForm());

    /* OPTIONAL background sync */
    fetchItems();

  } catch (err) {
    console.error("SAVE ITEM ERROR:", err);

    setToast({
      message: err?.message || "Failed to save item",
      type: "error",
    });
  }
};

/* =====================================================
   CSV Import Handler
===================================================== */  

const handleCSVImport = async (file) => {
  if (!file) return;

  if (!storeId) {
    return setToast({
      message: "Store not configured",
      type: "error",
    });
  }

  const token = await getAuthToken();

  const formData = new FormData();
  formData.append("file", file);

  try {
    setImporting(true);

    const res = await fetch(
      apiUrl(`/api/items/import/csv?storeId=${encodeURIComponent(storeId)}`),
      {
        method: "POST",
        headers: {
          ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: formData,
      }
    );

    if (!res.ok) {
      const text = await res.text();
      throw new Error(text || "CSV import failed");
    }

    setToast({
      message: "CSV imported successfully",
      type: "success",
    });

    fetchItems();

  } catch (err) {
    console.error(err);
    setToast({
      message: err.message || "CSV import failed",
      type: "error",
    });
  } finally {
    setImporting(false);
  }
};

  /* =====================================================
     Delete Item
  ===================================================== */
  const handleDelete = async (id) => {
    if (!window.confirm("Delete this item permanently?")) return;

    try {
      await api(`/api/items/${id}?storeId=${storeId}`, "DELETE");
      setToast({ message: "Item deleted", type: "warning" });
      fetchItems();
    } catch (err) {
      console.error(err);
      setToast({ message: "Delete failed", type: "error" });
    }
  };

  /* =====================================================
     UI
  ===================================================== */
  return (
    <div className="min-w-0 space-y-6 p-3 sm:p-4">
      {/* Header */}
      {/* Header */}
<div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
  <h1 className="flex min-w-0 items-center gap-2 text-xl font-bold sm:text-2xl">
    <Package className="text-blue-600" />
    Inventory ({businessType})
  </h1>

  <div className="flex flex-wrap gap-2">
    {/* CSV Import */}
    <label className="flex min-h-11 items-center gap-2 rounded-lg bg-green-600 px-3 py-2 text-sm text-white hover:bg-green-700 sm:px-4 sm:text-base">
      {importing ? <Loader2 className="animate-spin" size={18} /> : <Package size={18} />}
      Import CSV
      <input
        type="file"
        accept=".csv"
        hidden
        onChange={(e) => handleCSVImport(e.target.files[0])}
      />
    </label>

    {/* Add Item */}
    <button
      onClick={() => {
        setEditingItem(null);
        setFormData(getDefaultForm());
        setShowModal(true);
      }}
      className="flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm text-white hover:bg-blue-700 sm:px-4 sm:text-base"
    >
      <PlusCircle size={18} /> Add Item
    </button>
  </div>
</div>

      {/* Stats */}
      <div className="grid sm:grid-cols-3 gap-4">
        <Stat
          label="Total Stock"
          value={stats.totalStock.toLocaleString(undefined, { maximumFractionDigits: 3 })}
        />
        <Stat label="Stock Value" value={`ksh${stats.totalValue.toFixed(2)}`} />
        <Stat
          label="Estimated Profit"
          value={`ksh${stats.totalProfit.toFixed(2)}`}
        />
      </div>

      {/* Search */}
      <label className="block space-y-1 text-sm font-medium">
        <span>Search inventory</span>
        <span className="flex items-center gap-2">
          <Search size={18} aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by item name, SKU, or barcode"
            className="w-full p-2 border rounded-md dark:bg-gray-800"
          />
        </span>
      </label>

      <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" aria-labelledby="inventory-scanner-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="inventory-scanner-title" className="font-bold">Inventory barcode scanner</h2>
            <p className="text-xs text-slate-500">Camera, QR, USB scanner, barcode lookup, and stock transactions</p>
          </div>
          <button
            type="button"
            onClick={() => setInventoryScannerOpen((open) => !open)}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white"
          >
            <ScanLine size={18} />
            {inventoryScannerOpen ? "Close scanner" : "Scan inventory"}
          </button>
        </div>

        {inventoryScannerOpen && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.75fr)]">
            <div className="space-y-3">
              <CameraScanner
                onDetected={({ code }) => resolveScannedCode(code)}
                onClose={() => setInventoryScannerOpen(false)}
              />
              <div className="flex items-end gap-2">
                <label className="min-w-0 flex-1 space-y-1 text-sm font-medium">
                  <span>Look up by barcode, SKU, or product name</span>
                  <input
                    value={scannerCode}
                    onChange={(event) => setScannerCode(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        searchManualScannerCode();
                      }
                    }}
                    placeholder="Enter a barcode, SKU, or product name"
                    className="w-full rounded-md border p-2 dark:bg-slate-800"
                  />
                </label>
                <button type="button" onClick={searchManualScannerCode} className="rounded-md border px-3 py-2 font-medium">
                  Lookup
                </button>
              </div>
              {scannerStatus && (
                <p role="status" className={`rounded-lg p-3 text-sm ${scannedItem ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200" : "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"}`}>
                  {scannerStatus}
                </p>
              )}
              {scannerStatus.startsWith("Unknown barcode") && (
                <button type="button" onClick={registerUnknownBarcode} className="rounded-lg border border-amber-300 px-3 py-2 text-sm font-semibold text-amber-800 dark:border-amber-800 dark:text-amber-200">
                  Register this barcode
                </button>
              )}
            </div>

            {scannedItem ? (
              <div className="space-y-3 rounded-xl border p-4 dark:border-slate-700">
                <div>
                  <p className="text-xs uppercase tracking-wide text-slate-500">Product</p>
                  <p className="mt-1 font-bold">{scannedItem.name}</p>
                  <p className="mt-1 font-mono text-xs text-slate-500">{scannedItem.sku || scannedItem.barcode}</p>
                  <p className="mt-2 text-sm">Current stock: <strong>{Number(scannedItem.quantity || 0).toLocaleString()} {scannedItem.stockUnit || scannedItem.stock_unit || "pcs"}</strong></p>
                </div>
                <label className="block text-sm font-medium">
                  Transaction
                  <select value={movementType} onChange={(event) => setMovementType(event.target.value)} className="mt-1 w-full rounded-md border p-2 dark:bg-slate-800">
                    <option value="receive">Receive stock</option>
                    <option value="count">Record stock count</option>
                    <option value="adjustment">Adjust stock</option>
                    <option value="damage">Record damage</option>
                    <option value="return">Record return</option>
                  </select>
                </label>
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(8rem,0.7fr)] gap-2">
                  <label className="text-sm font-medium">
                    Quantity
                    <input
                      type="number"
                      min={movementType === "adjustment" ? "-999999999" : "0"}
                      step="0.001"
                      value={movementAmount}
                      onChange={(event) => setMovementAmount(event.target.value)}
                      className="mt-1 w-full rounded-md border p-2 dark:bg-slate-800"
                    />
                  </label>
                  <label className="text-sm font-medium">
                    Unit
                    <select value={movementUnit} onChange={(event) => setMovementUnit(event.target.value)} className="mt-1 w-full rounded-md border p-2 dark:bg-slate-800">
                      {movementUnitOptions(scannedItem).map((unit) => (
                        <option key={unit.value} value={unit.value}>{unit.label}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <button type="button" onClick={submitStockMovement} disabled={movementSubmitting} className="w-full rounded-lg bg-emerald-600 px-4 py-3 font-semibold text-white disabled:opacity-50">
                  {movementSubmitting ? "Saving..." : "Save stock transaction"}
                </button>
              </div>
            ) : (
              <div className="grid min-h-36 place-items-center rounded-xl border border-dashed p-5 text-center text-sm text-slate-500 dark:border-slate-700">
                Scan or select a product to record stock.
              </div>
            )}
          </div>
        )}
      </section>

      {/* Table */}
      <div className="overflow-x-auto bg-white dark:bg-gray-900 rounded-xl border">
        {loading ? (
          <div className="p-6 flex justify-center">
            <Loader2 className="animate-spin text-blue-600" size={32} />
          </div>
        ) : filteredItems.length ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-100 dark:bg-gray-800">
              <tr>
                <th className="p-3 text-left">Item</th>
                <th className="p-3">Qty</th>
                <th className="p-3">Stock Unit</th>
                <th className="p-3">Cost</th>
                <th className="p-3">Retail</th>
                <th className="p-3">Wholesale</th>
                <th className="p-3">Profit</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((i, index) => {
                const profit = Number(i.retailPrice || 0) - Number(i.costPrice || 0);

                 return (
                     <tr
                       key={i._id || i.id || `${i.sku || "item"}-${index}`}
                       className={`border-t ${
                          isLowStock(i)
                          ? "bg-red-50 dark:bg-red-900/20"
                          : ""
                          }`}
                          >
                    <td className="p-3">
                      <div className="font-medium">{i.name}</div>

                      {i.sku && (
                        <div className="text-xs text-gray-500 flex items-center gap-1">
                          <Barcode size={12} /> {i.sku}
                        </div>
                      )}

                      {i.batchNumber && (
                        <div className="text-xs text-purple-500">
                          Batch: {i.batchNumber}
                        </div>
                      )}
                    </td>

                    <td className="p-3 text-center">
                      {i.quantity}
                      {isLowStock(i) && (
                        <AlertTriangle
                          size={14}
                          className="text-red-500 inline ml-1"
                        />
                      )}
                    </td>

                    <td className="p-3 text-center">
                      {i.quantity} {i.stockUnit}
                    </td>

                    <td className="p-3 text-center">
                      Ksh {Number(i.costPrice).toFixed(2)}
                    </td>

                    <td className="p-3 text-center">
                      Ksh {Number(i.retailPrice).toFixed(2)}
                    </td>

                    <td className="p-3 text-center">
                      Ksh {Number(i.wholesalePrice).toFixed(2)}
                    </td>

                    <td className="p-3 text-center text-green-600">
                      Ksh {profit.toFixed(2)}
                    </td>

                    <td className="p-3 flex gap-2 justify-end">
                      <button
                        onClick={() => {
                          setEditingItem(i);
                          setFormData(normalizeInventoryForForm(i, businessType, getDefaultForm));
                          setShowModal(true);
                        }}
                        className="text-blue-600"
                      >
                        <Edit3 size={18} />
                      </button>

                      <button
                        onClick={() => handleDelete(i._id || i.id)}
                        className="text-red-600"
                      >
                        <Trash2 size={18} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="p-6 text-center text-gray-500">
            No inventory items found.
          </div>
        )}
      </div>

      {/* Modal */}
      <Modal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        title={editingItem ? "Edit Item" : "Add Item"}
      >
        <InventoryForm
          formData={formData}
          setFormData={setFormData}
          onSubmit={handleSubmit}
          editing={!!editingItem}
          businessType={businessType}
          showScanner={showScanner}
          setShowScanner={setShowScanner}
        />
      </Modal>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50">
          <Toast {...toast} onClose={() => setToast(null)} />
        </div>
      )}
    </div>
  );
};

/* =====================================================
   Components
===================================================== */

const Stat = ({ label, value }) => (
  <div className="bg-blue-100 dark:bg-blue-900/30 p-4 rounded-xl">
    <span className="text-sm">{label}</span>
    <div className="font-bold text-blue-600">{value}</div>
  </div>
);

const InventoryForm = ({
  formData,
  setFormData,
  onSubmit,
  editing,
  businessType,
  showScanner,
  setShowScanner,
}) => {

  const [warehouseMode, setWarehouseMode] = useState(false);

  return (

<form onSubmit={onSubmit} className="space-y-4">

<label className="block space-y-1 text-sm font-medium">
  <span>Item Name</span>
  <input
    value={formData.name || ""}
    onChange={(e) =>
      setFormData({
        ...formData,
        name: e.target.value,
      })
    }
    placeholder="e.g. Long-grain rice 1 kg"
    className="w-full p-2 border rounded-md"
    required
  />
</label>

{/* SKU + Scanner */}
<div className="space-y-2">

  <div className="flex items-end gap-2">
    <label className="block min-w-0 flex-1 space-y-1 text-sm font-medium">
      <span>SKU or Barcode</span>
    <input
      value={formData.sku}
      onChange={(e) =>
        setFormData({ ...formData, sku: e.target.value })
      }
      placeholder="Enter a SKU or scan a barcode"
      className="w-full p-2 border rounded-md"
    />
    </label>
    <button
      type="button"
      onClick={() => setShowScanner(true)}
      className="px-4 bg-gray-200 hover:bg-gray-300 rounded-md font-medium"
    >
      Scan
    </button>

  </div>

  {showScanner && (

    <div className="space-y-3 border rounded-lg p-3 bg-black/5">

      <div className="flex justify-between items-center text-sm">
        <span className="font-medium">Scanner Mode</span>

        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={warehouseMode}
            onChange={(e)=>setWarehouseMode(e.target.checked)}
          />
          Warehouse Mode
        </label>
      </div>

      <CameraScanner
        warehouseMode={warehouseMode}
        onDetected={(result) => {

         setFormData({
          ...formData,
          sku: result.code
          });

         setShowScanner(false);

        }}
        onClose={() => setShowScanner(false)}
      />

    </div>

  )}

</div>

{/* Pharmacy */}
{businessType === "pharmacy" && (
  <div className="grid gap-3 sm:grid-cols-2">
    <label className="block space-y-1 text-sm font-medium">
      <span>Batch Number</span>
      <input
        value={formData.batchNumber || ""}
        onChange={(e) =>
          setFormData({ ...formData, batchNumber: e.target.value })
        }
        placeholder="Enter the product batch number"
        className="w-full p-2 border rounded-md"
      />
    </label>
    <label className="block text-sm">
      Expiry date
      <input
        type="date"
        value={formData.expiryDate || ""}
        onChange={(e) =>
          setFormData({ ...formData, expiryDate: e.target.value })
        }
        className="mt-1 w-full p-2 border rounded-md"
      />
    </label>
  </div>

)}

{/* Restaurant */}
{businessType === "restaurant" && (
  <label className="block space-y-1 text-sm font-medium">
    <span>Storage Location</span>
    <input
      value={formData.storageLocation || ""}
      onChange={(e) =>
        setFormData({ ...formData, storageLocation: e.target.value })
      }
      placeholder="e.g. Dry goods shelf"
      className="w-full p-2 border rounded-md"
    />
  </label>
)}

{/* Pricing */}
<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">

  <label className="block space-y-1 text-sm font-medium">
    <span>Buying Price</span>
    <input
      type="number"
      placeholder="What you pay for one stock unit"
      value={formData.costPrice ?? ""}
      onChange={(e) =>
        setFormData({ ...formData, costPrice: e.target.value })
      }
      className="w-full p-2 border rounded-md"
      required
    />
  </label>

  <label className="block space-y-1 text-sm font-medium">
    <span>Wholesale Price</span>
    <input
      type="number"
      placeholder="Selling price for wholesale customers"
      value={formData.wholesalePrice ?? ""}
      onChange={(e) =>
        setFormData({ ...formData, wholesalePrice: e.target.value })
      }
      className="w-full p-2 border rounded-md"
      required
    />
  </label>

  <label className="block space-y-1 text-sm font-medium">
    <span>Retail Price</span>
    <input
      type="number"
      placeholder="Selling price for regular customers"
      value={formData.retailPrice ?? ""}
      onChange={(e) =>
        setFormData({ ...formData, retailPrice: e.target.value })
      }
      className="w-full p-2 border rounded-md"
      required
    />
  </label>

</div>

{/* Stock */}
<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">

  <label className="block space-y-1 text-sm font-medium">
    <span>Starting Stock Quantity</span>
    <input
      type="number"
      placeholder="Enter how many units are in stock"
      value={formData.quantity ?? ""}
      onChange={(e) =>
        setFormData({ ...formData, quantity: e.target.value })
      }
      className="w-full p-2 border rounded-md"
      required
    />
  </label>

  <label className="block space-y-1 text-sm font-medium">
    <span>Stock Unit</span>
    <select
      value={formData.stockUnit}
      onChange={(e) =>
        setFormData({ ...formData, stockUnit: e.target.value })
      }
      className="w-full p-2 border rounded-md"
    >
      {UNIT_OPTIONS.map((u) => (
        <option key={u.value} value={u.value}>
          {u.label}
        </option>
      ))}
    </select>
  </label>

  <label className="block space-y-1 text-sm font-medium">
    <span>Low Stock Alert</span>
    <input
      type="number"
      placeholder="Notify when stock reaches this amount"
      value={formData.lowStockThreshold}
      onChange={(e) =>
        setFormData({
          ...formData,
          lowStockThreshold: e.target.value,
        })
      }
      className="w-full p-2 border rounded-md"
    />
  </label>

</div>

{/* Packaging System */}
<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">

  <label className="block space-y-1 text-sm font-medium">
    <span>Selling Unit</span>
    <select
      value={formData.sellingUnit}
      onChange={(e) =>
        setFormData({ ...formData, sellingUnit: e.target.value })
      }
      className="w-full p-2 border rounded-md"
    >
      {UNIT_OPTIONS.map((u) => (
        <option key={u.value} value={u.value}>
          Sell as {u.label}
        </option>
      ))}
    </select>
  </label>

  <label className="block space-y-1 text-sm font-medium">
    <span>Units per Package</span>
    <input
      type="number"
      placeholder="Number of stock units in one package"
      value={formData.unitsPerPackage}
      onChange={(e) =>
        setFormData({
          ...formData,
          unitsPerPackage: e.target.value,
        })
      }
      className="w-full p-2 border rounded-md"
    />
  </label>

  <label className="block space-y-1 text-sm font-medium">
    <span>Package Unit</span>
    <input
      type="text"
      placeholder="e.g. bale or carton"
      value={formData.packageUnit || ""}
      onChange={(e) =>
        setFormData({
          ...formData,
          packageUnit: e.target.value,
        })
      }
      className="w-full p-2 border rounded-md"
    />
  </label>

</div>

{/* Retail Rules */}
<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">

  <label className="block space-y-1 text-sm font-medium">
    <span>Minimum Sale Quantity</span>
    <input
      type="number"
      placeholder="Smallest quantity customers can buy"
      value={formData.minSaleQty}
      onChange={(e) =>
        setFormData({
          ...formData,
          minSaleQty: e.target.value,
        })
      }
      className="w-full p-2 border rounded-md"
    />
  </label>

  <label className="block space-y-1 text-sm font-medium">
    <span>Sale Quantity Step</span>
    <input
      type="number"
      placeholder="Quantity increments allowed per sale"
      value={formData.saleStep}
      onChange={(e) =>
        setFormData({
          ...formData,
          saleStep: e.target.value,
        })
      }
      className="w-full p-2 border rounded-md"
    />
  </label>

</div>

{/* Submit */}
<button className="w-full bg-blue-600 hover:bg-blue-700 text-white py-2 rounded-md font-medium">
  {editing ? "Update Item" : "Save Item"}
</button>

</form>

  );
};


export default Inventory;