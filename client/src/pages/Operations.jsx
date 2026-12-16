import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../utils/api";
import Toast from "../components/Toast";
import ReceiptActions from "../components/ReceiptActions";
import CreditItemPicker from "../components/CreditItemPicker";

const METHODS = ["cash", "mpesa", "bank", "card", "other"];
const TABS = ["Stock", "Expenses", "Suppliers", "Customer credit"];
const today = () => new Date().toISOString().slice(0, 10);

export default function Operations() {
  const [tab, setTab] = useState("Stock");
  const [items, setItems] = useState([]);
  const [itemsLoading, setItemsLoading] = useState(true);
  const [itemsError, setItemsError] = useState("");
  const [movements, setMovements] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [supplierPayments, setSupplierPayments] = useState([]);
  const [receivables, setReceivables] = useState([]);
  const [customerReceipts, setCustomerReceipts] = useState([]);
  const [manualCredits, setManualCredits] = useState([]);
  const [manualCreditEvents, setManualCreditEvents] = useState([]);
  const [creditAmounts, setCreditAmounts] = useState({});
  const [creditMethods, setCreditMethods] = useState({});
  const [creditReferences, setCreditReferences] = useState({});
  const [editingCreditId, setEditingCreditId] = useState("");
  const [creditForm, setCreditForm] = useState({ name: "", phone: "", idNumber: "", balance: "", dueDate: today(), reason: "" });
  const [newCreditItems, setNewCreditItems] = useState([]);
  const [issuingCreditId, setIssuingCreditId] = useState("");
  const [creditIssueItems, setCreditIssueItems] = useState([]);
  const [creditIssueDueDate, setCreditIssueDueDate] = useState(today());
  const [payingCreditId, setPayingCreditId] = useState("");
  const [creditPaymentForm, setCreditPaymentForm] = useState({ amount: "", paymentMethod: "cash", reference: "" });
  const [toast, setToast] = useState(null);
  const [stockForm, setStockForm] = useState({ itemId: "", movementType: "receive", quantity: "", unitCost: "", supplierName: "", notes: "" });
  const [expenseForm, setExpenseForm] = useState({ expenseType: "rent", name: "", description: "", amount: "", dueDate: today(), isRecurring: false, recurrenceInterval: "monthly" });
  const [supplierForm, setSupplierForm] = useState({ supplierName: "", amount: "", paymentMethod: "mpesa", reference: "" });
  const requestIds = useRef({});

  const loadData = useCallback(async () => {
    const resources = [
      { label: "products", load: () => api("/api/items", "GET"), save: setItems },
      { label: "stock movements", load: () => api("/api/items/stock-movements", "GET"), save: setMovements },
      { label: "expenses", load: () => api("/api/expenses", "GET"), save: setExpenses },
      { label: "supplier payments", load: () => api("/api/expenses/supplier-payments", "GET"), save: setSupplierPayments },
      { label: "customer balances", load: () => api("/api/sales/receivables", "GET"), save: setReceivables },
      { label: "collection receipts", load: () => api("/api/sales/customer-receipts", "GET"), save: setCustomerReceipts },
      { label: "manual credit accounts", load: () => api("/api/customer-credit", "GET"), save: setManualCredits },
      { label: "manual credit history", load: () => api("/api/customer-credit/events", "GET"), save: setManualCreditEvents },
    ];
    setItemsLoading(true);
    const results = await Promise.allSettled(
      resources.map(({ load }) => Promise.resolve().then(load)),
    );
    const failures = [];
    results.forEach((result, index) => {
      const { label, save } = resources[index];
      if (result.status === "rejected") {
        const message = result.reason?.message || "request failed";
        failures.push(`${label}: ${message}`);
        if (label === "products") setItemsError(message);
      } else if (!Array.isArray(result.value)) {
        failures.push(`${label}: the server returned an invalid list`);
        if (label === "products") setItemsError("The server returned an invalid product list");
      } else {
        save(result.value);
        if (label === "products") setItemsError("");
      }
    });
    setItemsLoading(false);
    setToast(failures.length
      ? { message: `Some business records could not be loaded: ${failures.join("; ")}`, type: "error" }
      : null);
  }, []);

  useEffect(() => {
    loadData().catch((error) => setToast({ message: error.message || "Could not load business records", type: "error" }));
  }, [loadData]);

  useEffect(() => {
    let active = true;
    const refreshCreditStatus = async () => {
      try {
        const [accounts, events] = await Promise.all([
          api("/api/customer-credit", "GET"),
          api("/api/customer-credit/events", "GET"),
        ]);
        if (!Array.isArray(accounts) || !Array.isArray(events)) {
          throw new Error("The server returned invalid customer credit records");
        }
        if (active) {
          setManualCredits(accounts);
          setManualCreditEvents(events);
        }
      } catch (error) {
        if (active) {
          setToast({ message: error.message || "Could not refresh customer credit status", type: "error" });
        }
      }
    };
    const timer = window.setInterval(refreshCreditStatus, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const submitWithId = async (key, url, body) => {
    const requestId = requestIds.current[key] || (requestIds.current[key] = crypto.randomUUID());
    const response = await api(url, "POST", body(requestId));
    requestIds.current[key] = null;
    await loadData();
    return response;
  };

  const recordStock = async (event) => {
    event.preventDefault();
    try {
      await submitWithId("stock", "/api/items/stock-movements", (movementId) => ({ ...stockForm, movementId, quantity: Number(stockForm.quantity), unitCost: stockForm.unitCost === "" ? undefined : Number(stockForm.unitCost) }));
      setStockForm({ itemId: "", movementType: "receive", quantity: "", unitCost: "", supplierName: "", notes: "" });
      setToast({ message: "Stock movement recorded", type: "success" });
    } catch (error) {
      setToast({ message: error.message || "Stock movement failed", type: "error" });
    }
  };

  const recordExpense = async (event) => {
    event.preventDefault();
    try {
      await submitWithId("expense", "/api/expenses", (expenseId) => ({
        expenseId,
        expenseType: expenseForm.expenseType,
        name: expenseForm.name,
        notes: expenseForm.description,
        amount: Number(expenseForm.amount),
        currency: "KES",
        dueDate: expenseForm.dueDate,
        isRecurring: expenseForm.isRecurring,
        recurrenceInterval: expenseForm.recurrenceInterval,
      }));
      setExpenseForm({ expenseType: "rent", name: "", description: "", amount: "", dueDate: today(), isRecurring: false, recurrenceInterval: "monthly" });
      setToast({ message: "Expense due recorded", type: "success" });
    } catch (error) {
      setToast({ message: error.message || "Expense could not be recorded", type: "error" });
    }
  };

  const payExpense = async (expense) => {
    try {
      await api(`/api/expenses/${expense.id}/pay`, "POST", { paymentMethod: "mpesa" });
      await loadData();
      setToast({ message: `${expense.name} marked paid`, type: "success" });
    } catch (error) {
      setToast({ message: error.message || "Payment could not be recorded", type: "error" });
    }
  };

  const recordSupplierPayment = async (event) => {
    event.preventDefault();
    try {
      await submitWithId("supplier", "/api/expenses/supplier-payments", (paymentId) => ({ ...supplierForm, paymentId, amount: Number(supplierForm.amount), currency: "KES" }));
      setSupplierForm({ supplierName: "", amount: "", paymentMethod: "mpesa", reference: "" });
      setToast({ message: "Supplier payment recorded", type: "success" });
    } catch (error) {
      setToast({ message: error.message || "Supplier payment failed", type: "error" });
    }
  };

  const collectCredit = async (sale) => {
    try {
      const key = `receipt-${sale.saleId}`;
      const result = await submitWithId(key, `/api/sales/${sale.saleId}/receipts`, (receiptId) => ({
        receiptId,
        amount: Number(creditAmounts[sale.saleId] || 0),
        paymentMethod: creditMethods[sale.saleId] || "mpesa",
        reference: creditReferences[sale.saleId]?.trim() || null,
      }));
      setCreditAmounts((current) => ({ ...current, [sale.saleId]: "" }));
      setCreditReferences((current) => ({ ...current, [sale.saleId]: "" }));
      setToast({
        message: `Customer payment recorded${result?.receipt?.receiptNo ? ` · ${result.receipt.receiptNo}` : ""}`,
        type: "success",
      });
    } catch (error) {
      setToast({ message: error.message || "Payment could not be recorded", type: "error" });
    }
  };

  const resetCreditForm = () => {
    setEditingCreditId("");
    setNewCreditItems([]);
    setCreditForm({ name: "", phone: "", idNumber: "", balance: "", dueDate: today(), reason: "" });
  };

  const saveManualCredit = async (event) => {
    event.preventDefault();
    const isEditing = Boolean(editingCreditId);
    try {
      if (isEditing) {
        await api(`/api/customer-credit/${encodeURIComponent(editingCreditId)}`, "PATCH", {
          ...creditForm,
          balance: Number(creditForm.balance),
        });
        await loadData();
      } else {
        await submitWithId("manual-credit", "/api/customer-credit", (creditId) => ({
          ...creditForm,
          creditId,
          balance: newCreditItems.length ? 0 : Number(creditForm.balance),
          items: newCreditItems,
        }));
      }
      resetCreditForm();
      setToast({ message: isEditing ? "Customer credit details updated" : "Customer credit recorded", type: "success" });
    } catch (error) {
      setToast({ message: error.message || "Customer credit could not be saved", type: "error" });
    }
  };

  const startCreditEdit = (account) => {
    setEditingCreditId(account.id);
    setNewCreditItems([]);
    setCreditForm({
      name: account.name,
      phone: account.phone,
      idNumber: account.idNumber,
      balance: String(account.balance),
      dueDate: account.dueDate,
      reason: "",
    });
  };

  const issueManualCreditItems = async (event) => {
    event.preventDefault();
    const account = manualCredits.find((row) => row.id === issuingCreditId);
    if (!account || !creditIssueItems.length) return;
    try {
      await submitWithId(`manual-credit-items-${account.id}`, `/api/customer-credit/${encodeURIComponent(account.id)}/items`, (issueId) => ({
        issueId,
        items: creditIssueItems,
        ...(Number(account.balance) <= 0 ? { dueDate: creditIssueDueDate } : {}),
      }));
      setIssuingCreditId("");
      setCreditIssueItems([]);
      setCreditIssueDueDate(today());
      setToast({ message: `Items issued to ${account.name} and inventory updated`, type: "success" });
    } catch (error) {
      setToast({ message: error.message || "Credit items could not be issued", type: "error" });
    }
  };

  const recordManualCreditPayment = async (event) => {
    event.preventDefault();
    const account = manualCredits.find((row) => row.id === payingCreditId);
    if (!account) return;
    try {
      await submitWithId(`manual-credit-payment-${account.id}`, `/api/customer-credit/${encodeURIComponent(account.id)}/payments`, (paymentId) => ({
        ...creditPaymentForm,
        paymentId,
        amount: Number(creditPaymentForm.amount),
      }));
      setPayingCreditId("");
      setCreditPaymentForm({ amount: "", paymentMethod: "cash", reference: "" });
      setToast({ message: `Payment recorded for ${account.name}`, type: "success" });
    } catch (error) {
      setToast({ message: error.message || "Customer payment could not be recorded", type: "error" });
    }
  };

  const fieldClass = "w-full rounded border border-gray-300 bg-white p-2 dark:bg-gray-800 dark:border-gray-600";
  const editingAccount = manualCredits.find((account) => account.id === editingCreditId);
  const balanceAdjustmentRequired = Boolean(editingAccount && Number(creditForm.balance) !== editingAccount.balance);
  const tabs = {
    Stock: (
      <div className="space-y-5">
        <form onSubmit={recordStock} className="grid gap-3 md:grid-cols-3">
          <label className="block space-y-1 text-sm font-medium">
            <span>Product</span>
            <select className={fieldClass} value={stockForm.itemId} required disabled={itemsLoading || items.length === 0} onChange={(e) => setStockForm({ ...stockForm, itemId: e.target.value })}>
              <option value="">{itemsLoading ? "Loading products…" : items.length ? "Choose an item" : itemsError ? "Products could not be loaded" : "No products available"}</option>
              {items.map((item) => {
                const itemId = item.id ?? item.postgres_id ?? item.sku;
                return <option key={itemId} value={itemId}>{item.name} ({item.quantity ?? item.stock ?? 0} in stock)</option>;
              })}
            </select>
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Stock Transaction</span>
            <select className={fieldClass} value={stockForm.movementType} onChange={(e) => setStockForm({ ...stockForm, movementType: e.target.value })}>
              <option value="receive">Receive stock</option><option value="adjustment">Count adjustment (+/-)</option><option value="damage">Damaged stock</option><option value="return">Customer return</option>
            </select>
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>{stockForm.movementType === "adjustment" ? "Signed Quantity Change" : "Quantity"}</span>
            <input className={fieldClass} type="number" step="0.01" required placeholder={stockForm.movementType === "adjustment" ? "Use + to add or − to remove" : "Enter quantity"} value={stockForm.quantity} onChange={(e) => setStockForm({ ...stockForm, quantity: e.target.value })} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Description</span>
            <textarea className={fieldClass} rows={2} maxLength={500} placeholder="Describe this stock movement (optional)" value={stockForm.notes} onChange={(e) => setStockForm({ ...stockForm, notes: e.target.value })} />
          </label>
          {stockForm.movementType === "receive" && (
            <label className="block space-y-1 text-sm font-medium">
              <span>Buying Cost per Unit (Ksh)</span>
              <input className={fieldClass} type="number" min="0" step="0.01" placeholder="Enter cost for one unit" value={stockForm.unitCost} onChange={(e) => setStockForm({ ...stockForm, unitCost: e.target.value })} />
            </label>
          )}
          {stockForm.movementType === "receive" && (
            <label className="block space-y-1 text-sm font-medium">
              <span>Supplier</span>
              <input className={fieldClass} placeholder="Enter supplier name" value={stockForm.supplierName} onChange={(e) => setStockForm({ ...stockForm, supplierName: e.target.value })} />
            </label>
          )}
          <button disabled={itemsLoading || items.length === 0} className="rounded bg-blue-700 px-4 py-2 font-medium text-white disabled:cursor-not-allowed disabled:opacity-50">Record movement</button>
        </form>
        {!itemsLoading && items.length === 0 && itemsError && (
          <p role="alert" className="text-sm text-red-700">Could not load inventory products: {itemsError}</p>
        )}
        {!itemsLoading && items.length === 0 && !itemsError && (
          <p role="status" className="text-sm text-amber-700">
            No inventory products are available for stock movements. <Link className="underline" to="/inventory">Add a product in Inventory</Link>.
          </p>
        )}
        <h2 className="font-semibold">Recent stock movements</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="p-2">Date</th><th>Type</th><th>Item ID</th><th>Qty change</th><th>Supplier</th><th>Description</th></tr></thead><tbody>{movements.map((row) => <tr key={row.movementId || row.createdAt + row.itemId} className="border-b"><td className="p-2">{new Date(row.createdAt).toLocaleString()}</td><td>{row.movementType}</td><td>{row.itemId}</td><td>{row.quantity}</td><td>{row.supplierName || "-"}</td><td>{row.notes || "-"}</td></tr>)}</tbody></table></div>
      </div>
    ),
    Expenses: (
      <div className="space-y-5">
        <form onSubmit={recordExpense} className="grid gap-3 md:grid-cols-3">
          <label className="block space-y-1 text-sm font-medium">
            <span>Expense Category</span>
            <select className={fieldClass} value={expenseForm.expenseType} onChange={(e) => setExpenseForm({ ...expenseForm, expenseType: e.target.value })}><option value="rent">Rent</option><option value="utilities">Utilities</option><option value="salary">Salary</option><option value="transport">Transport</option><option value="general">Other</option></select>
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Expense Name</span>
            <input className={fieldClass} required placeholder="e.g. Shop rent" value={expenseForm.name} onChange={(e) => setExpenseForm({ ...expenseForm, name: e.target.value })} />
          </label>
          {expenseForm.expenseType === "general" && (
            <label className="block space-y-1 text-sm font-medium">
              <span>Expense Description</span>
              <textarea className={fieldClass} rows={2} maxLength={500} placeholder="Describe the other expense" value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} />
            </label>
          )}
          <label className="block space-y-1 text-sm font-medium">
            <span>Amount (Ksh)</span>
            <input className={fieldClass} required type="number" min="0.01" step="0.01" placeholder="Enter expense amount" value={expenseForm.amount} onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Due Date</span>
            <input className={fieldClass} required type="date" value={expenseForm.dueDate} onChange={(e) => setExpenseForm({ ...expenseForm, dueDate: e.target.value })} />
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={expenseForm.isRecurring} onChange={(e) => setExpenseForm({ ...expenseForm, isRecurring: e.target.checked })} /> Repeat expense</label>
          {expenseForm.isRecurring && (
            <label className="block space-y-1 text-sm font-medium">
              <span>Repeat Interval</span>
              <select className={fieldClass} value={expenseForm.recurrenceInterval} onChange={(e) => setExpenseForm({ ...expenseForm, recurrenceInterval: e.target.value })}><option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="yearly">Yearly</option></select>
            </label>
          )}
          <button className="rounded bg-blue-700 px-4 py-2 font-medium text-white">Save due expense</button>
        </form>
        <h2 className="font-semibold">Expenses</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="p-2">Due</th><th>Expense</th><th>Amount</th><th>Status</th><th /></tr></thead><tbody>{expenses.map((expense) => <tr key={expense.id} className="border-b"><td className="p-2">{expense.dueDate}</td><td>{expense.name}{expense.isRecurring ? ` (${expense.recurrenceInterval})` : ""}{expense.notes && <p className="text-xs text-slate-500">{expense.notes}</p>}</td><td>{expense.currency} {Number(expense.amount).toFixed(2)}</td><td>{expense.paidAt ? "Paid" : "Due"}</td><td>{!expense.paidAt && <button className="text-blue-700 underline" onClick={() => payExpense(expense)}>Mark paid</button>}</td></tr>)}</tbody></table></div>
      </div>
    ),
    Suppliers: (
      <div className="space-y-5">
        <form onSubmit={recordSupplierPayment} className="grid gap-3 md:grid-cols-3">
          <label className="block space-y-1 text-sm font-medium">
            <span>Supplier</span>
            <input className={fieldClass} required placeholder="Enter supplier name" value={supplierForm.supplierName} onChange={(e) => setSupplierForm({ ...supplierForm, supplierName: e.target.value })} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Payment Amount (Ksh)</span>
            <input className={fieldClass} required type="number" min="0.01" step="0.01" placeholder="Enter amount paid" value={supplierForm.amount} onChange={(e) => setSupplierForm({ ...supplierForm, amount: e.target.value })} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Payment Method</span>
            <select className={fieldClass} value={supplierForm.paymentMethod} onChange={(e) => setSupplierForm({ ...supplierForm, paymentMethod: e.target.value })}>{METHODS.map((method) => <option key={method} value={method}>{method.toUpperCase()}</option>)}</select>
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Receipt or Transaction Reference</span>
            <input className={fieldClass} placeholder="Enter receipt or transaction ID" value={supplierForm.reference} onChange={(e) => setSupplierForm({ ...supplierForm, reference: e.target.value })} />
          </label>
          <button className="rounded bg-blue-700 px-4 py-2 font-medium text-white">Record supplier payment</button>
        </form>
        <h2 className="font-semibold">Recent supplier payments</h2>
        <ul className="divide-y">{supplierPayments.map((payment) => <li key={payment.id} className="flex justify-between py-2"><span>{payment.supplierName} · {payment.paymentMethod} · {new Date(payment.paidAt).toLocaleDateString()}</span><span>{payment.currency} {Number(payment.amount).toFixed(2)}</span></li>)}</ul>
      </div>
    ),
    "Customer credit": (
      <div className="space-y-6">
        <section className="space-y-4">
          <div>
            <h2 className="font-semibold">Manual customer credit accounts</h2>
            <p className="text-sm text-gray-500">Record a customer’s outstanding balance and due date. Each customer ID can have one account per store.</p>
          </div>
          <form onSubmit={saveManualCredit} className="grid gap-3 md:grid-cols-3">
            <label className="block space-y-1 text-sm font-medium">
              <span>Customer Name</span>
              <input className={fieldClass} required maxLength={160} placeholder="Enter customer name" value={creditForm.name} onChange={(event) => setCreditForm({ ...creditForm, name: event.target.value })} />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              <span>Phone Number</span>
              <input className={fieldClass} required maxLength={40} type="tel" placeholder="Enter phone number" value={creditForm.phone} onChange={(event) => setCreditForm({ ...creditForm, phone: event.target.value })} />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              <span>National ID Number</span>
              <input className={fieldClass} required maxLength={80} placeholder="Enter customer ID number" value={creditForm.idNumber} onChange={(event) => setCreditForm({ ...creditForm, idNumber: event.target.value })} />
            </label>
            {(editingCreditId || newCreditItems.length === 0) ? (
              <label className="block space-y-1 text-sm font-medium">
                <span>Balance Owed (Ksh)</span>
                <input className={fieldClass} required type="number" min="0.01" step="0.01" placeholder="Enter outstanding balance" value={creditForm.balance} onChange={(event) => setCreditForm({ ...creditForm, balance: event.target.value })} />
              </label>
            ) : (
              <p className="self-center text-sm font-medium">Balance from borrowed items: Ksh {newCreditItems.reduce((sum, line) => {
                const product = items.find((item) => String(item.id ?? item.postgres_id ?? item.sku) === String(line.itemId));
                return sum + Number(product?.retail_price ?? product?.retailPrice ?? 0) * Number(line.quantity || 0);
              }, 0).toFixed(2)}</p>
            )}
            <label className="block space-y-1 text-sm font-medium">
              <span>Due Date</span>
              <input className={fieldClass} required type="date" value={creditForm.dueDate} onChange={(event) => setCreditForm({ ...creditForm, dueDate: event.target.value })} />
            </label>
            {!editingCreditId && (
              <CreditItemPicker
                products={items}
                value={newCreditItems}
                onChange={setNewCreditItems}
                onError={(message) => setToast({ message, type: "error" })}
                disabled={itemsLoading}
              />
            )}
            {balanceAdjustmentRequired && (
              <label className="block space-y-1 text-sm font-medium">
                <span>Reason for Balance Change</span>
                <input className={fieldClass} required maxLength={500} placeholder="Explain the balance adjustment" value={creditForm.reason} onChange={(event) => setCreditForm({ ...creditForm, reason: event.target.value })} />
              </label>
            )}
            <div className="flex items-end gap-2">
              <button className="rounded bg-blue-700 px-4 py-2 font-medium text-white">{editingCreditId ? "Save changes" : "Record credit"}</button>
              {editingCreditId && <button type="button" className="rounded border px-4 py-2" onClick={resetCreditForm}>Cancel edit</button>}
            </div>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left"><th className="p-2">Customer</th><th>Phone</th><th>ID Number</th><th>Balance</th><th>Due Date</th><th>Flag</th><th>Actions</th></tr></thead>
              <tbody>{manualCredits.map((account) => {
                const flag = account.flag === "permanent_red"
                  ? { label: "Permanent red", style: "bg-red-100 text-red-800" }
                  : account.flag === "temporary_red"
                    ? { label: "Temporary red", style: "bg-red-100 text-red-800" }
                    : { label: "Green", style: "bg-green-100 text-green-800" };
                return (
                  <tr key={account.id} className="border-b">
                    <td className="p-2">
                      {account.name}
                      {account.items?.length > 0 && (
                        <ul className="text-xs text-gray-500">
                          {account.items.map((item, index) => (
                            <li key={`${item.itemId}-${index}`}>{item.name} × {item.quantity} {item.unit}</li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td>{account.phone}</td>
                    <td>{account.idNumber}</td>
                    <td>Ksh {Number(account.balance).toFixed(2)}</td>
                    <td>{account.dueDate}</td>
                    <td>
                      <span className={`inline-block rounded-full px-2 py-1 text-xs font-semibold ${flag.style}`}>{flag.label}</span>
                      <div className="text-xs text-gray-500">{account.lateIncidentCount} late incident{account.lateIncidentCount === 1 ? "" : "s"}</div>
                    </td>
                    <td className="whitespace-nowrap">
                      <button type="button" className="mr-3 text-blue-700 underline" onClick={() => startCreditEdit(account)}>Edit</button>
                      <button type="button" className="mr-3 text-blue-700 underline" onClick={() => {
                        setIssuingCreditId(account.id);
                        setCreditIssueItems([]);
                        setCreditIssueDueDate(today());
                      }}>Add items</button>
                      {account.balance > 0 && <button type="button" className="text-blue-700 underline" onClick={() => {
                        setPayingCreditId(account.id);
                        setCreditPaymentForm({ amount: "", paymentMethod: "cash", reference: "" });
                      }}>Record payment</button>}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
            {!manualCredits.length && <p className="py-4 text-gray-500">No manual customer credit accounts recorded.</p>}
          </div>

          {issuingCreditId && (() => {
            const account = manualCredits.find((row) => row.id === issuingCreditId);
            if (!account) return null;
            return (
              <form onSubmit={issueManualCreditItems} className="space-y-3 rounded border p-3">
                <h3 className="font-medium">Issue items to {account.name}</h3>
                {Number(account.balance) <= 0 && (
                  <label className="block max-w-sm space-y-1 text-sm font-medium">
                    <span>Due Date for New Credit</span>
                    <input className={fieldClass} required type="date" value={creditIssueDueDate} onChange={(event) => setCreditIssueDueDate(event.target.value)} />
                  </label>
                )}
                <CreditItemPicker
                  products={items}
                  value={creditIssueItems}
                  onChange={setCreditIssueItems}
                  onError={(message) => setToast({ message, type: "error" })}
                  disabled={itemsLoading}
                />
                <div className="flex gap-2">
                  <button className="rounded bg-blue-700 px-4 py-2 font-medium text-white" disabled={!creditIssueItems.length || itemsLoading}>Issue items on credit</button>
                  <button type="button" className="rounded border px-4 py-2" onClick={() => {
                    setIssuingCreditId("");
                    setCreditIssueItems([]);
                  }}>Cancel</button>
                </div>
              </form>
            );
          })()}

          {payingCreditId && (() => {
            const account = manualCredits.find((row) => row.id === payingCreditId);
            if (!account) return null;
            return (
              <form onSubmit={recordManualCreditPayment} className="grid gap-3 rounded border p-3 md:grid-cols-4">
                <h3 className="font-medium md:col-span-4">Record payment for {account.name} · Ksh {Number(account.balance).toFixed(2)} outstanding</h3>
                <label className="block space-y-1 text-sm font-medium">
                  <span>Amount Collected (Ksh)</span>
                  <input className={fieldClass} required type="number" min="0.01" max={account.balance} step="0.01" placeholder="Enter amount collected" value={creditPaymentForm.amount} onChange={(event) => setCreditPaymentForm({ ...creditPaymentForm, amount: event.target.value })} />
                </label>
                <label className="block space-y-1 text-sm font-medium">
                  <span>Payment Method</span>
                  <select className={fieldClass} value={creditPaymentForm.paymentMethod} onChange={(event) => setCreditPaymentForm({ ...creditPaymentForm, paymentMethod: event.target.value })}>
                    {METHODS.map((method) => <option key={method} value={method}>{method.toUpperCase()}</option>)}
                  </select>
                </label>
                <label className="block space-y-1 text-sm font-medium">
                  <span>Reference (optional)</span>
                  <input className={fieldClass} maxLength={120} placeholder="Transaction reference" value={creditPaymentForm.reference} onChange={(event) => setCreditPaymentForm({ ...creditPaymentForm, reference: event.target.value })} />
                </label>
                <div className="flex items-end gap-2">
                  <button className="rounded bg-blue-700 px-4 py-2 font-medium text-white">Save payment</button>
                  <button type="button" className="rounded border px-4 py-2" onClick={() => setPayingCreditId("")}>Cancel</button>
                </div>
              </form>
            );
          })()}
        </section>

        <section>
          <h2 className="mb-2 font-semibold">Recent manual credit activity</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left"><th className="p-2">Date</th><th>Customer</th><th>Activity</th><th>Amount</th><th>Balance After</th><th>Method / Reason</th></tr></thead>
              <tbody>{manualCreditEvents.map((event) => {
                const amount = event.amount === null ? "-" : `${Number(event.amount) > 0 ? "+" : ""}Ksh ${Number(event.amount).toFixed(2)}`;
                const activity = {
                  created: "Credit recorded",
                  items_issued: "Items issued on credit",
                  payment: "Payment collected",
                  balance_adjustment: "Balance adjusted",
                  details_updated: "Details edited",
                  overdue: "Passed due date",
                }[event.eventType] || event.eventType;
                return (
                  <tr key={event.id} className="border-b">
                    <td className="p-2">{new Date(event.createdAt).toLocaleString()}</td>
                    <td>{event.customerName}</td>
                    <td>{activity}</td>
                    <td>{amount}</td>
                    <td>{event.balanceAfter === null ? "-" : `Ksh ${Number(event.balanceAfter).toFixed(2)}`}</td>
                    <td>{event.paymentMethod?.toUpperCase() || event.reason || "-"}</td>
                  </tr>
                );
              })}</tbody>
            </table>
            {!manualCreditEvents.length && <p className="py-3 text-gray-500">No manual credit activity recorded yet.</p>}
          </div>
        </section>

        <section className="space-y-2">
          <h2 className="font-semibold">Outstanding POS credit sales</h2>
          <p className="text-sm text-gray-500">These balances come from sales completed as credit in POS.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left"><th className="p-2">Customer</th><th>Sale receipt</th><th>Balance</th><th>Collection</th></tr></thead>
            <tbody>{receivables.map((sale) => (
              <tr key={sale.saleId} className="border-b">
                <td className="p-2">{sale.customerName || "Walk-in Customer"}</td>
                <td>{sale.receiptNo}</td>
                <td>{sale.currency} {Number(sale.balance).toFixed(2)}</td>
                <td className="py-2">
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="block space-y-1 text-xs font-medium">
                      <span>Amount to collect</span>
                      <input className="w-28 rounded border p-1 text-sm" type="number" min="0.01" max={sale.balance} step="0.01" placeholder="Amount" aria-label={`Amount to collect for ${sale.receiptNo}`} value={creditAmounts[sale.saleId] || ""} onChange={(event) => setCreditAmounts({ ...creditAmounts, [sale.saleId]: event.target.value })} />
                    </label>
                    <label className="block space-y-1 text-xs font-medium">
                      <span>Payment method</span>
                      <select className="rounded border p-1 text-sm" value={creditMethods[sale.saleId] || "mpesa"} onChange={(event) => setCreditMethods({ ...creditMethods, [sale.saleId]: event.target.value })}>
                        {METHODS.map((method) => <option key={method} value={method}>{method.toUpperCase()}</option>)}
                      </select>
                    </label>
                    <label className="block space-y-1 text-xs font-medium">
                      <span>Reference (optional)</span>
                      <input className="w-32 rounded border p-1 text-sm" placeholder="Transaction ID" value={creditReferences[sale.saleId] || ""} onChange={(event) => setCreditReferences({ ...creditReferences, [sale.saleId]: event.target.value })} />
                    </label>
                    <button className="text-blue-700 underline" onClick={() => collectCredit(sale)}>Record payment</button>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
          {!receivables.length && <p className="py-5 text-gray-500">No outstanding customer balances.</p>}
        </div>
        </section>
        <section>
          <h2 className="mb-2 font-semibold">Recent collection receipts</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left"><th className="p-2">Date</th><th>Customer</th><th>Receipt</th><th>Collected</th><th>Balance left</th><th /></tr></thead>
              <tbody>{customerReceipts.map((row) => {
                const receipt = row.receiptSnapshot;
                const payment = receipt?.payment || {};
                return (
                  <tr key={row.id} className="border-b">
                    <td className="p-2">{new Date(receipt?.createdAt || row.paidAt).toLocaleString()}</td>
                    <td>{receipt?.customer?.name || "Customer"}</td>
                    <td>{receipt?.receiptNo || row.receiptNo}</td>
                    <td>{receipt?.currency || "KES"} {Number(payment.amountCollected ?? row.amount).toFixed(2)}</td>
                    <td>{receipt?.currency || "KES"} {Number(payment.outstandingBalance || 0).toFixed(2)}</td>
                    <td>
                      <ReceiptActions
                        identifier={row.id}
                        endpoint={`/api/sales/customer-receipts/${encodeURIComponent(row.id)}`}
                        modalTitle="Credit collection receipt"
                        buttonLabel="View / print"
                      />
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
            {!customerReceipts.length && <p className="py-3 text-gray-500">No collection receipts recorded yet.</p>}
          </div>
        </section>
      </div>
    ),
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold">Business operations</h1>
      <div className="flex flex-wrap gap-2 border-b">{TABS.map((name) => <button key={name} onClick={() => setTab(name)} className={`border-b-2 px-3 py-2 text-sm ${tab === name ? "border-blue-700 text-blue-700" : "border-transparent text-gray-600"}`}>{name}</button>)}</div>
      <section className="rounded border bg-white p-4 dark:bg-gray-900">{tabs[tab]}</section>
      {toast && <div className="fixed bottom-4 right-4 z-50"><Toast {...toast} onClose={() => setToast(null)} /></div>}
    </div>
  );
}
