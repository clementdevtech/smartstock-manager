import {
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo
} from "react";

import {
  ShoppingCart,
  Plus,
  Minus,
  Trash2,
  Printer,
  Search,
  ScanLine
} from "lucide-react";

import { Link } from "react-router-dom";
import Toast from "../components/Toast";
import { useReactToPrint } from "react-to-print";
import { api } from "../utils/api";
import CameraScanner from "../components/CameraScanner";
import ReceiptDocument from "../components/ReceiptDocument";
import {
  acceptCameraBarcode,
  addCartItem as addPosCartItem,
  BarcodeScanBuffer,
  calculatePosTotals,
  changeCartQuantity,
  createBarcodeIndex,
  filterPosItems,
  isAllowedScannerTarget,
  normalizePosItem,
  resolveBarcode,
  storeProductCacheKey,
  validatePosCheckout,
} from "../utils/pos";

/* =====================================================
   POS COMPONENT
===================================================== */

const POS = () => {

  const [items, setItems] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [cart, setCart] = useState([]);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState(null);
  const [showScanner, setShowScanner] = useState(false);

  const [paymentType, setPaymentType] = useState("cash");
  const [customerCash, setCustomerCash] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [paymentPhone, setPaymentPhone] = useState("");
  const [paymentEmail, setPaymentEmail] = useState("");
  const [terminalReference, setTerminalReference] = useState("");
  const [pendingPayment, setPendingPayment] = useState(null);
  const [checkoutLocked, setCheckoutLocked] = useState(false);
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [taxRate, setTaxRate] = useState(0);
  const [receiptData, setReceiptData] = useState(null);

  const receiptRef = useRef();
  const checkoutIdRef = useRef(null);
  const checkoutInFlightRef = useRef(false);
  const cartRef = useRef([]);
  const searchInputRef = useRef(null);
  const scanBufferRef = useRef(new BarcodeScanBuffer());
  const cameraScanHistoryRef = useRef(new Map());
  const storeId = localStorage.getItem("storeId");
  let currentUser = {};
  try {
    currentUser = JSON.parse(localStorage.getItem("user") || "{}");
  } catch {
    currentUser = {};
  }
  const cacheKey = storeProductCacheKey(
    currentUser.adminId || currentUser.id,
    storeId,
  );

  const updateReceiptPayment = (current, updates) => {
    if (!current) return current;
    return {
      ...current,
      ...updates,
      ...(current.snapshot
        ? {
            snapshot: {
              ...current.snapshot,
              payment: {
                ...current.snapshot.payment,
                status: updates.paymentStatus || current.snapshot.payment?.status,
              },
            },
          }
        : {}),
    };
  };

  /* =====================================================
     FETCH INVENTORY
  ===================================================== */

const loadCachedProducts = () => {
  const saved = localStorage.getItem(cacheKey);
  if (!saved) return [];
  const parsed = JSON.parse(saved);
  if (!Array.isArray(parsed)) throw new Error("Offline product cache is invalid");
  return parsed.map(normalizePosItem);
};

const fetchItems = async () => {
  try {

    /* ===============================
       OFFLINE MODE
    ============================== */
    if (!navigator.onLine) {
      setItems(loadCachedProducts());
      return;
    }

    /* ===============================
       ONLINE FETCH
    ============================== */
    const res = await api(`/api/items?storeId=${storeId}`, "GET");

    if (!Array.isArray(res)) throw new Error("The product list response is invalid");
    const normalized = res.map(normalizePosItem);

    setItems(normalized);

    /* ===============================
       CACHE (FRONTEND)
    ============================== */
    localStorage.setItem(cacheKey, JSON.stringify(normalized));

    /* ===============================
       🔥 SYNC TO SQLITE (CRITICAL FIX)
    ============================== */
    try {
      await window.electron?.ipcRenderer.invoke(
        "sync:items",
        normalized
      );
    } catch (syncErr) {
      console.warn("⚠️ SQLite sync failed:", syncErr);
    }

  } catch (err) {

    console.error("Fetch items error:", err);

    /* ===============================
       FALLBACK TO CACHE
    ============================== */
    try {
      const offline = loadCachedProducts();
      setItems(offline);
      setToast({
        message: offline.length
          ? "Server unavailable; using this store's cached products"
          : "Server unavailable and no cached products are available for this store",
        type: "warning"
      });
    } catch (cacheError) {
      console.error("Offline product cache error:", cacheError);
      setItems([]);
      setToast({
        message: "The offline product cache could not be read",
        type: "error"
      });
    }

  }
};

const fetchCustomers = async () => {
  try {
    const result = await api("/api/customers", "GET");
    setCustomers(Array.isArray(result) ? result : []);
  } catch (error) {
    console.warn("Customer lookup unavailable at checkout:", error.message);
  }
};

  useEffect(() => {
    fetchItems();
    fetchCustomers();
  }, []);

  /* =====================================================
     ⚡ INSTANT BARCODE INDEX (10x FASTER)
  ===================================================== */

  const barcodeIndex = useMemo(() => createBarcodeIndex(items), [items]);

  /* =====================================================
     ADD TO CART
  ===================================================== */

const addToCart = useCallback((item, qty = null) => {
  if (checkoutLocked || checkoutInFlightRef.current) {
    setToast({ message: "Finish the pending payment before changing the cart", type: "warning" });
    return false;
  }
  checkoutIdRef.current = null;
  const result = addPosCartItem(cartRef.current, item, qty);
  if (result.error) {
    setToast({ message: result.error, type: "error" });
    return false;
  }
  cartRef.current = result.cart;
  setCart(result.cart);
  return true;
}, [checkoutLocked]);

  /* =====================================================
     CART CONTROLS
  ===================================================== */

  const updateQty = (cartId, delta) => {
    if (checkoutLocked || checkoutInFlightRef.current) return;
    checkoutIdRef.current = null;
    const result = changeCartQuantity(cartRef.current, cartId, delta);
    if (result.error) {
      setToast({ message: result.error, type: "warning" });
      return;
    }
    cartRef.current = result.cart;
    setCart(result.cart);
  };

  const removeItem = (cartId) => {
    if (checkoutLocked || checkoutInFlightRef.current) return;
    checkoutIdRef.current = null;
    const updated = cartRef.current.filter((item) => String(item.cartId) !== String(cartId));
    cartRef.current = updated;
    setCart(updated);
  };

  /* =====================================================
     SCAN HANDLER
  ===================================================== */

const beepRef = useRef(null);

useEffect(() => {
  beepRef.current = new Audio("/beep.mp3");
}, []);

const handleScan = useCallback((raw, meta = {}) => {
  const { code, item, ambiguous } = resolveBarcode(barcodeIndex, raw);
  if (!code) return;
  if (meta.source === "camera" &&
      !acceptCameraBarcode(cameraScanHistoryRef.current, code)) return;
  if (checkoutLocked || checkoutInFlightRef.current) {
    setToast({ message: "Finish the pending payment before scanning another product", type: "warning" });
    return;
  }
  if (!item) {
    setToast({
      message: ambiguous ? "Barcode is assigned to more than one product" : `Unknown barcode: ${code}`,
      type: "error",
    });
    return;
  }
  if (!addToCart(item)) return;

  navigator.vibrate?.(30);
  if (beepRef.current) {
    beepRef.current.currentTime = 0;
    beepRef.current.play().catch(() => {});
  }
  setToast({ message: `Added ${item.name}`, type: "success" });
}, [addToCart, barcodeIndex, checkoutLocked]);

useEffect(() => {
  const handler = (event) => {
    if (event.key === "Shift" || event.key === "CapsLock") return;
    if (
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      !isAllowedScannerTarget(event.target, searchInputRef.current)
    ) {
      scanBufferRef.current.reset();
      return;
    }

    const code = scanBufferRef.current.push(event.key);
    if (code) {
      event.preventDefault();
      if (event.target === searchInputRef.current) setSearch("");
      handleScan(code, { source: "usb" });
    }
  };

  window.addEventListener("keydown", handler);
  return () => window.removeEventListener("keydown", handler);
}, [handleScan]);

  /* =====================================================
     TOTALS
  ===================================================== */

  const { subtotal: subTotal, tax, total } = useMemo(
    () => calculatePosTotals(cart, discountAmount, taxRate),
    [cart, discountAmount, taxRate],
  );

  const change =
    paymentType === "cash"
      ? Math.max(0, Number(customerCash || total) - total)
      : 0;

  /* =====================================================
     CHECKOUT
  ===================================================== */
const handleCheckout = async () => {
  if (checkoutInFlightRef.current) return;

  const currentCart = cartRef.current;
  const customer = customers.find((entry) => String(entry.id) === String(selectedCustomerId));
  const cashReceived = customerCash.trim() === ""
    ? paymentType === "cash" ? total : 0
    : Number(customerCash);
  const validationError = validatePosCheckout({
    cart: currentCart,
    discountAmount,
    taxRate,
    paymentType,
    cashReceived,
    selectedCustomerId,
    customerName,
    paymentPhone,
    paymentEmail,
    customerEmail: customer?.email,
    terminalReference,
  });
  if (validationError) {
    setToast({ message: validationError, type: "error" });
    return;
  }

  checkoutInFlightRef.current = true;
  setCheckoutSubmitting(true);
  const needsProviderCheckout = ["mpesa", "stripe", "paystack", "pesapal"].includes(paymentType);
  const needsManualConfirmation = paymentType === "terminal";
  const totals = calculatePosTotals(currentCart, discountAmount, taxRate);
  const customerDisplayName = customer?.name || customerName.trim() || "Walk-in Customer";
  let saleSavedForPayment = false;
  const payload = {
    saleId: checkoutIdRef.current || (checkoutIdRef.current = crypto.randomUUID()),
    items: currentCart.map((item) => ({
      itemId: item.id,
      quantity: item.qty,
    })),
    discountAmount: totals.discount,
    taxRate: Number(taxRate) / 100,
    currency: "KES",
    paymentMethod: paymentType,
    cashReceived: paymentType === "cash" ? cashReceived : undefined,
    amountPaid: needsProviderCheckout || needsManualConfirmation
      ? 0
      : Math.min(cashReceived, totals.total),
    ...(needsProviderCheckout || needsManualConfirmation
      ? { paymentStatus: "pending" }
      : {}),
    customerId: selectedCustomerId || null,
    customerName: customerDisplayName,
  };

  try {
    const result = await api("/api/sales", "POST", payload);
    if (result?.unavailable || result?.offline) {
      throw new Error(result.message || "Sale was not saved; retry checkout.");
    }

    saleSavedForPayment = needsProviderCheckout || needsManualConfirmation;
    setReceiptData({
      items: currentCart.map((item) => ({ ...item })),
      ...totals,
      customerName: customerDisplayName,
      receiptNo: result.receiptNo || result.receipt_no || "",
      saleId: payload.saleId,
      paymentType,
      paymentStatus: result.paymentStatus || (saleSavedForPayment ? "pending" : "paid"),
      providerReference: null,
      providerTransactionId: null,
      createdAt: result.createdAt || result.created_at || new Date().toISOString(),
      snapshot: result.receiptSnapshot || null,
    });

    if (saleSavedForPayment) {
      setCheckoutLocked(true);
      const email = paymentEmail.trim() || customer?.email || "";
      const paymentRequest = needsManualConfirmation
        ? {
            saleId: payload.saleId,
            provider: "terminal",
            reference: terminalReference.trim(),
          }
        : {
            saleId: payload.saleId,
            provider: paymentType,
            phoneNumber: paymentPhone.trim(),
            email,
            billingAddress: {
              first_name: customer?.name || customerName.trim() || "Customer",
              email_address: email,
              phone_number: paymentPhone.trim() || customer?.phone || "",
            },
          };
      const payment = needsManualConfirmation
        ? await api("/api/payments/terminal/intents", "POST", paymentRequest)
        : await api("/api/payments/checkout", "POST", paymentRequest);
      setPendingPayment({ ...payment, request: paymentRequest });
      setReceiptData((current) => current && current.saleId === payment.saleId
        ? updateReceiptPayment(current, {
            providerReference: payment.providerReference || null,
            providerTransactionId: payment.providerTransactionId || null,
          })
        : current);
      cartRef.current = [];
      setCart([]);
      setShowScanner(false);
      setCustomerCash("");
      setCustomerName("");
      setSelectedCustomerId("");
      setDiscountAmount(0);
      setTerminalReference("");
      checkoutIdRef.current = null;
      fetchItems();

      if (payment.checkoutUrl) {
        try {
          if (window.electronAPI?.openPaymentUrl) {
            await window.electronAPI.openPaymentUrl(payment.checkoutUrl);
          } else {
            const checkoutWindow = window.open(payment.checkoutUrl, "_blank", "noopener,noreferrer");
            if (!checkoutWindow) window.location.assign(payment.checkoutUrl);
          }
        } catch (openError) {
          console.error("Could not open payment page:", openError);
          setToast({
            message: "Sale is pending. Open the payment link below to continue.",
            type: "warning",
          });
          return;
        }
      }

      setToast({
        message: needsManualConfirmation
          ? "Payment recorded and awaiting manager confirmation"
          : payment.checkoutUrl
            ? "Payment page opened; sale is awaiting provider confirmation"
            : "Payment prompt sent; sale is awaiting provider confirmation",
        type: "warning",
      });
      return;
    }

    cartRef.current = [];
    setCart([]);
    setCustomerCash("");
    setCustomerName("");
    setSelectedCustomerId("");
    setCheckoutLocked(false);
    setPaymentPhone("");
    setPaymentEmail("");
    setDiscountAmount(0);
    setTerminalReference("");
    checkoutIdRef.current = null;
    fetchItems();
    setToast({ message: "Sale completed", type: "success" });
  } catch (err) {
    console.error("Checkout error:", err);
    setToast({
      message: saleSavedForPayment
        ? `Sale is saved as pending. Retry the same payment; do not start a second sale. ${err?.message || ""}`
        : err?.message || "Checkout failed",
      type: "error",
    });
  } finally {
    checkoutInFlightRef.current = false;
    setCheckoutSubmitting(false);
  }
};

  /* =====================================================
     PRINT RECEIPT
  ===================================================== */

  const handlePrint = useReactToPrint({
    content: () => receiptRef.current,
    documentTitle: "SmartStock Receipt"
  });

  const refreshPendingPayment = async () => {
    if (!pendingPayment?.intentId) return;
    try {
      const updated = await api(`/api/payments/intents/${encodeURIComponent(pendingPayment.intentId)}`, "GET");
      setPendingPayment({ ...pendingPayment, ...updated });
      if (updated.status === "paid" || updated.sale?.paymentStatus === "paid") {
        setPendingPayment(null);
        setCheckoutLocked(false);
        setReceiptData((current) => current && current.saleId === updated.saleId
          ? updateReceiptPayment(current, {
              paymentStatus: "paid",
              providerReference: updated.providerReference || current.providerReference,
              providerTransactionId: updated.providerTransactionId || current.providerTransactionId,
            })
          : current);
        setToast({ message: "Payment confirmed by the provider", type: "success" });
        fetchItems();
      } else {
        setToast({
          message: updated.status === "failed"
            ? "Payment failed. Retry the payment for this saved sale."
            : "Payment is still awaiting confirmation",
          type: updated.status === "failed" ? "error" : "warning",
        });
      }
    } catch (error) {
      setToast({ message: error.message || "Could not check payment status", type: "error" });
    }
  };

  useEffect(() => {
    const intentId = pendingPayment?.intentId;
    if (!intentId || pendingPayment.status === "failed") return undefined;

    let active = true;
    let checking = false;
    const checkStatus = async () => {
      if (checking) return;
      checking = true;
      try {
        const updated = await api(`/api/payments/intents/${encodeURIComponent(intentId)}`, "GET");
        if (!active) return;
        setPendingPayment((current) => current?.intentId === intentId
          ? { ...current, ...updated }
          : current);
        if (updated.status === "paid" || updated.sale?.paymentStatus === "paid") {
          setPendingPayment((current) => current?.intentId === intentId ? null : current);
          setCheckoutLocked(false);
          setReceiptData((current) => current && current.saleId === updated.saleId
            ? updateReceiptPayment(current, {
                paymentStatus: "paid",
                providerReference: updated.providerReference || current.providerReference,
                providerTransactionId: updated.providerTransactionId || current.providerTransactionId,
              })
            : current);
          setToast({ message: "Payment confirmed by the provider", type: "success" });
          fetchItems();
        }
      } catch (error) {
        if (active) console.warn("Automatic payment status check failed:", error);
      } finally {
        checking = false;
      }
    };

    const timer = window.setInterval(checkStatus, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [pendingPayment?.intentId, pendingPayment?.status]);

  const retryPendingPayment = async () => {
    const request = pendingPayment?.request;
    if (!request || checkoutInFlightRef.current) return;

    checkoutInFlightRef.current = true;
    setCheckoutSubmitting(true);
    try {
      const payment = request.provider === "terminal"
        ? await api("/api/payments/terminal/intents", "POST", request)
        : await api("/api/payments/checkout", "POST", request);
      setPendingPayment({ ...payment, request });
      setReceiptData((current) => current && current.saleId === payment.saleId
        ? updateReceiptPayment(current, {
            paymentStatus: "pending",
            providerReference: payment.providerReference || current.providerReference,
            providerTransactionId: payment.providerTransactionId || current.providerTransactionId,
          })
        : current);

      if (payment.checkoutUrl) {
        try {
          if (window.electronAPI?.openPaymentUrl) {
            await window.electronAPI.openPaymentUrl(payment.checkoutUrl);
          } else {
            const checkoutWindow = window.open(payment.checkoutUrl, "_blank", "noopener,noreferrer");
            if (!checkoutWindow) window.location.assign(payment.checkoutUrl);
          }
        } catch (openError) {
          console.error("Could not open payment page:", openError);
          setToast({ message: "Payment was restarted. Open the payment link below to continue.", type: "warning" });
          return;
        }
      }
      setToast({ message: "Payment was restarted for the saved sale", type: "warning" });
    } catch (error) {
      setToast({ message: error.message || "Could not retry the pending payment", type: "error" });
    } finally {
      checkoutInFlightRef.current = false;
      setCheckoutSubmitting(false);
    }
  };

  /* =====================================================
     FILTER ITEMS
  ===================================================== */

  const filteredItems = useMemo(() => {
    return filterPosItems(items, search);
  }, [items, search]);

  /* =====================================================
     UI
  ===================================================== */

  return (

    <div className="min-w-0 space-y-5 p-3 sm:space-y-6 sm:p-4">

      <h1 className="flex items-center gap-2 text-lg font-bold sm:text-2xl">
        <ShoppingCart className="text-blue-600"/>
        SmartStock POS
      </h1>

      {/* SEARCH */}

      <div className="min-w-0 space-y-1">
        <label htmlFor="pos-product-search" className="block text-sm font-medium">
          Search or Scan Products
        </label>
        <span className="flex min-w-0 items-center gap-2">
          <Search size={18} aria-hidden="true" />
          <input
            id="pos-product-search"
            ref={searchInputRef}
            value={search}
            onChange={(e)=>setSearch(e.target.value)}
            placeholder="Enter a product name, SKU, or barcode"
            disabled={checkoutLocked || checkoutSubmitting}
            className="min-w-0 w-full p-2 border rounded-md"
          />

          <button
            type="button"
            aria-label={showScanner ? "Close camera scanner" : "Open camera scanner"}
            aria-pressed={showScanner}
            disabled={checkoutLocked || checkoutSubmitting}
            className="min-h-11 min-w-11 rounded-md p-2 text-blue-600 hover:bg-blue-50 disabled:opacity-50"
            onClick={() => setShowScanner((visible) => !visible)}
          >
            <ScanLine size={20} />
          </button>
        </span>
      </div>

      {showScanner && (
        <CameraScanner
          enableHardwareScanner={false}
          onDetected={handleScan}
          onClose={() => setShowScanner(false)}
        />
      )}

      <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-3 md:gap-6">

        {/* PRODUCTS */}

        <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 md:col-span-2">
          {!search.trim() ? (
            <div className="col-span-full flex min-h-36 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-6 text-center dark:border-slate-700 dark:bg-slate-900/50">
              <Search size={22} className="mb-2 text-slate-400" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                Search or scan for an item
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Products appear here when you search.
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <p className="col-span-full rounded-2xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
              No items match &quot;{search.trim()}&quot;.
            </p>
          ) : filteredItems.map((i)=>(
            <button
              type="button"
              key={i.id}
              onClick={()=>addToCart(i)}
              disabled={checkoutLocked || checkoutSubmitting}
              className="min-w-0 rounded-2xl border bg-white p-3 text-left shadow-sm transition hover:border-emerald-300 hover:bg-emerald-50/60 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-slate-900 dark:hover:bg-emerald-950/30"
            >
              <h3 className="break-words text-sm font-medium">
                {i.name}
              </h3>

              <p className="mt-1 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                Ksh {i.retailPrice}
              </p>

            </button>
          ))}
        </div>

        {/* CART */}

        <div className="min-w-0 rounded-xl border p-3 sm:p-4">
          <div className="space-y-3">

          <h2 className="font-semibold">
            Cart ({cart.length})
          </h2>

          {cart.map((i)=>(
            <div
              key={i.cartId}
              className="flex justify-between items-center"
            >

              <div className="min-w-0">

                <span className="break-words">{i.name}</span>

                <div className="flex gap-2 mt-1">

                  <button
                    type="button"
                    aria-label={`Decrease ${i.name} quantity`}
                    onClick={()=>updateQty(i.cartId,-1)}
                    disabled={checkoutLocked || checkoutSubmitting || i.qty <= i.minSaleQty}
                    className="flex min-h-10 min-w-10 items-center justify-center rounded-lg border disabled:opacity-40"
                  >
                    <Minus size={16}/>
                  </button>

                  <span>{i.qty}</span>

                  <button
                    type="button"
                    aria-label={`Increase ${i.name} quantity`}
                    onClick={()=>updateQty(i.cartId,1)}
                    disabled={checkoutLocked || checkoutSubmitting || i.qty + i.saleStep > i.quantity}
                    className="flex min-h-10 min-w-10 items-center justify-center rounded-lg border disabled:opacity-40"
                  >
                    <Plus size={16}/>
                  </button>

                </div>

              </div>

              <div className="flex shrink-0 items-center gap-2">

                <span>
                  Ksh {(i.qty*i.retailPrice).toFixed(2)}
                </span>

                <button
                  type="button"
                  aria-label={`Remove ${i.name} from cart`}
                  onClick={()=>removeItem(i.cartId)}
                  disabled={checkoutLocked || checkoutSubmitting}
                  className="text-red-500 disabled:opacity-40"
                >
                  <Trash2 size={16} />
                </button>

              </div>

            </div>
          ))}

          <div className="border-t pt-3">

            
            <hr/>

<div className="flex justify-between">
  <span>Subtotal</span>
  <span>Ksh {subTotal.toFixed(2)}</span>
</div>

<label className="block text-sm">
  <span>Discount (Ksh)</span>
  <input type="number" min="0" max={subTotal} step="0.01" value={discountAmount}
    disabled={checkoutLocked || checkoutSubmitting}
    onChange={e => { checkoutIdRef.current = null; setDiscountAmount(Number(e.target.value)); }} className="mt-1 w-full border rounded p-2" />
</label>

<label className="block text-sm">
  <span>Tax Rate (%)</span>
  <input type="number" min="0" max="100" step="0.01" value={taxRate}
    disabled={checkoutLocked || checkoutSubmitting}
    onChange={e => { checkoutIdRef.current = null; setTaxRate(Number(e.target.value)); }} className="mt-1 w-full border rounded p-2" />
</label>

<div className="flex justify-between">
  <span>Tax</span>
  <span>Ksh {tax.toFixed(2)}</span>
</div>

<div className="flex justify-between font-bold">
  <span>Total</span>
  <span>Ksh {total.toFixed(2)}</span>
</div>

<label className="block text-sm">
  <span className="flex items-center justify-between gap-2">
    Customer
    <Link to="/customers" className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-300">
      Manage customers
    </Link>
  </span>
  <select
    value={selectedCustomerId}
    disabled={checkoutLocked || checkoutSubmitting}
    onChange={(event) => {
      checkoutIdRef.current = null;
      setSelectedCustomerId(event.target.value);
      setCustomerName("");
    }}
    className="mt-1 w-full rounded-lg border p-2"
  >
    <option value="">Walk-in customer</option>
    {customers.map((customer) => (
      <option key={customer.id} value={customer.id}>
        {customer.name}{customer.phone ? ` · ${customer.phone}` : ""}
      </option>
    ))}
  </select>
</label>

<label className="block text-sm">
  Payment method
  <select value={paymentType} disabled={checkoutLocked || checkoutSubmitting} onChange={e => { checkoutIdRef.current = null; setPaymentType(e.target.value); }} className="w-full border rounded p-2 mt-1">
    <option value="cash">Cash</option>
    <option value="mpesa">M-Pesa</option>
    <option value="stripe">Card (Stripe)</option>
    <option value="paystack">Paystack</option>
    <option value="pesapal">Pesapal</option>
    <option value="terminal">Card terminal / bank transfer</option>
    <option value="credit">Customer credit</option>
  </select>
</label>

{paymentType === "mpesa" && (
  <label className="block text-sm">
    M-Pesa phone number for payment prompt
    <input
      type="tel"
      value={paymentPhone}
    disabled={Boolean(pendingPayment) || checkoutSubmitting}
      onChange={(event) => setPaymentPhone(event.target.value)}
      placeholder="+2547XXXXXXXX"
      autoComplete="tel"
      className="mt-1 w-full rounded border p-2"
      required
    />
    <span className="mt-1 block text-xs text-slate-500">
      We’ll send an STK Push to this number. The sale is confirmed only after M-Pesa verifies payment.
    </span>
  </label>
)}

{["paystack", "pesapal"].includes(paymentType) && (
  <label className="block text-sm">
    Payer email
    <input
      type="email"
      value={paymentEmail}
      disabled={Boolean(pendingPayment) || checkoutSubmitting}
      onChange={(event) => setPaymentEmail(event.target.value)}
      placeholder="customer@example.com"
      autoComplete="email"
      className="mt-1 w-full rounded border p-2"
      required={!customers.find((customer) => customer.id === selectedCustomerId)?.email}
    />
  </label>
)}

{paymentType === "terminal" && (
  <label className="block text-sm">
    Terminal receipt / bank reference
    <input
      value={terminalReference}
      disabled={Boolean(pendingPayment) || checkoutSubmitting}
      onChange={(event) => setTerminalReference(event.target.value)}
      maxLength={120}
      className="mt-1 w-full rounded border p-2"
      required
    />
  </label>
)}

{(paymentType === "cash" || paymentType === "credit") && (
  <label className="block text-sm">
    {paymentType === "cash" ? "Cash received (Ksh)" : "Paid now (Ksh)"}
    <input type="number" min="0" step="0.01" value={customerCash}
      disabled={checkoutLocked || checkoutSubmitting}
      onChange={e => { checkoutIdRef.current = null; setCustomerCash(e.target.value); }} placeholder={paymentType === "cash" ? total.toFixed(2) : "0.00"}
      className="w-full border rounded p-2 mt-1" />
  </label>
)}

{paymentType === "cash" && total > 0 && (
  <div className="space-y-2">
    <p className="text-xs font-medium text-slate-500">Quick cash amounts</p>
    <div className="flex flex-wrap gap-2">
      {[total, Math.ceil(total / 100) * 100, Math.ceil(total / 500) * 500, Math.ceil(total / 1000) * 1000]
        .filter((amount, index, values) => amount >= total && values.indexOf(amount) === index)
        .map((amount) => (
          <button
            key={amount}
            type="button"
            disabled={checkoutLocked || checkoutSubmitting}
            onClick={() => {
              checkoutIdRef.current = null;
              setCustomerCash(amount.toFixed(2));
            }}
            className="rounded border px-3 py-1.5 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800"
          >
            Ksh {amount.toFixed(2)}
          </button>
        ))}
    </div>
  </div>
)}

{paymentType === "cash" && (
  <div className={`rounded-lg p-3 ${change > 0 ? "bg-emerald-100 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100" : "bg-slate-100 dark:bg-slate-800"}`}>
    <p className="text-sm">Amount applied: Ksh {Math.min(
      customerCash.trim() === "" ? total : Number(customerCash) || 0,
      total,
    ).toFixed(2)}</p>
    {Math.min(customerCash.trim() === "" ? total : Number(customerCash) || 0, total) < total
      ? <p className="text-lg font-bold">Balance due: Ksh {(total - Math.min(Number(customerCash) || 0, total)).toFixed(2)}</p>
      : <p className="text-lg font-bold">Change due: Ksh {change.toFixed(2)}</p>}
  </div>
)}

{paymentType === "credit" && !selectedCustomerId && (
  <label className="block text-sm">
    Customer name
    <input value={customerName} onChange={e => { checkoutIdRef.current = null; setCustomerName(e.target.value); }}
      disabled={checkoutLocked || checkoutSubmitting}
      className="w-full border rounded p-2 mt-1" required />
  </label>
)}

          </div>

          <button
            onClick={handleCheckout}
            disabled={checkoutSubmitting || Boolean(pendingPayment)}
            className="mt-3 min-h-11 w-full rounded-lg bg-blue-600 py-2 text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {checkoutSubmitting
              ? "Processing…"
              : pendingPayment
                ? "Awaiting payment"
                : checkoutLocked
                  ? "Retry pending payment"
                  : "Complete Sale"}
          </button>

          {pendingPayment && (
            <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <p className="font-semibold">
                Payment {pendingPayment.status || "pending"} · {pendingPayment.provider}
              </p>
              <p className="text-xs">Sale {pendingPayment.saleId} · {pendingPayment.currency} {Number(pendingPayment.amount || 0).toFixed(2)}</p>
              {pendingPayment.provider === "mpesa" && pendingPayment.paymentCode ? (
                <div className="rounded border border-amber-300 bg-white/70 p-2">
                  <p className="text-xs font-medium">Unique M-Pesa payment code</p>
                  <p className="font-mono text-lg font-bold tracking-wider">{pendingPayment.paymentCode}</p>
                  <p className="text-xs">Ask the customer to approve the prompt. Payment status is checked automatically.</p>
                </div>
              ) : (
                <p className="break-all text-xs">
                  Payment ID: {pendingPayment.providerTransactionId || pendingPayment.providerReference || pendingPayment.saleId}
                </p>
              )}
              {pendingPayment.providerTransactionId && pendingPayment.providerReference &&
                pendingPayment.providerTransactionId !== pendingPayment.providerReference && (
                  <p className="break-all text-xs">
                    Provider reference: {pendingPayment.providerReference}
                  </p>
                )}
              {pendingPayment.checkoutUrl && (
                <a
                  href={pendingPayment.checkoutUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block font-medium text-amber-800 underline"
                >
                  Open payment page
                </a>
              )}
              {pendingPayment.status === "failed" && pendingPayment.request && (
                <button
                  type="button"
                  onClick={retryPendingPayment}
                  disabled={checkoutSubmitting}
                  className="rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                >
                  {checkoutSubmitting ? "Retrying…" : "Retry payment"}
                </button>
              )}
              <button
                type="button"
                onClick={refreshPendingPayment}
                disabled={checkoutSubmitting}
                className="rounded-md bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
              >
                Check payment status
              </button>
            </div>
          )}

          <button
            onClick={handlePrint}
            disabled={!receiptData}
            className="w-full bg-gray-700 text-white py-2 rounded-lg flex justify-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Printer size={18}/>
            Print
          </button>

          </div>
        </div>

      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none fixed left-[-10000px] top-0"
      >
        <div ref={receiptRef}>
          <ReceiptDocument receipt={receiptData?.snapshot} />
        </div>
      </div>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50">
          <Toast
            {...toast}
            onClose={()=>setToast(null)}
          />
        </div>
      )}

    </div>

  );

};

export default POS;