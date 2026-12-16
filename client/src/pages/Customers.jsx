import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  Clock3,
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  UserRound,
  Users,
} from "lucide-react";
import { api } from "../utils/api";
import ReceiptActions from "../components/ReceiptActions";

const emptyForm = {
  name: "",
  phone: "",
  email: "",
  notes: "",
};

function formatCurrency(value, currency = "KES") {
  try {
    return new Intl.NumberFormat("en-KE", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toFixed(2)}`;
  }
}

function formatDate(value) {
  if (!value) return "No purchases yet";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat("en-KE", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

export default function Customers() {
  const [customers, setCustomers] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [history, setHistory] = useState(null);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [success, setSuccess] = useState("");

  const loadCustomers = useCallback(async (searchTerm = search) => {
    setLoading(true);
    try {
      const result = await api(
        `/api/customers?search=${encodeURIComponent(searchTerm)}`,
        "GET"
      );
      const rows = Array.isArray(result) ? result : [];
      setCustomers(rows);
      setSelectedId((current) =>
        rows.some((customer) => customer.id === current)
          ? current
          : rows[0]?.id || ""
      );
      setError("");
    } catch (loadError) {
      setError(loadError.message || "Could not load customers");
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const timer = setTimeout(() => loadCustomers(), 180);
    return () => clearTimeout(timer);
  }, [loadCustomers]);

  useEffect(() => {
    if (!selectedId) {
      setHistory(null);
      return undefined;
    }

    let active = true;
    setLoadingHistory(true);
    setHistoryError("");
    api(`/api/customers/${encodeURIComponent(selectedId)}/history`, "GET")
      .then((result) => {
        if (active) setHistory(result);
      })
      .catch((historyLoadError) => {
        if (active) setHistoryError(historyLoadError.message || "Could not load purchase history");
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });

    return () => {
      active = false;
    };
  }, [selectedId]);

  const startEditing = () => {
    if (!history?.customer) return;
    setForm({
      name: history.customer.name || "",
      phone: history.customer.phone || "",
      email: history.customer.email || "",
      notes: history.customer.notes || "",
    });
    setEditingId(history.customer.id);
    setError("");
    setSuccess("");
  };

  const resetForm = () => {
    setForm(emptyForm);
    setEditingId(null);
    setError("");
  };

  const handleSave = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const result = editingId
        ? await api(`/api/customers/${encodeURIComponent(editingId)}`, "PATCH", form)
        : await api("/api/customers", "POST", form);
      setSelectedId(result.id);
      setForm(emptyForm);
      setEditingId(null);
      setSearch("");
      setSuccess(editingId ? "Customer details updated." : "Customer added to this store.");
      await loadCustomers("");
    } catch (saveError) {
      setError(saveError.message || "Could not save customer");
    } finally {
      setSaving(false);
    }
  };

  const selectedCustomer = history?.customer;
  const purchases = history?.sales || [];
  const summary = history?.summary || {};

  return (
    <div className="space-y-7">
      <header className="rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 px-6 py-7 text-white shadow-lg sm:px-8 sm:py-9">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-emerald-200 ring-1 ring-white/15">
            <Users size={24} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-300">
              Customer relations
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              Customer CRM
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
              Keep customer contact details and review their purchases for this store.
            </p>
          </div>
        </div>
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}
      {success && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">
          {success}
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(19rem,0.85fr)_minmax(0,1.6fr)]">
        <div className="space-y-5">
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-bold tracking-tight">
                  {editingId ? "Edit customer" : "Add a customer"}
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Contact information is stored for this store.
                </p>
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  Cancel
                </button>
              )}
            </div>
            <form onSubmit={handleSave} className="space-y-3">
              <label className="block space-y-1.5 text-sm font-medium">
                <span>Name</span>
                <input
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950"
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  maxLength={160}
                  required
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                <span>Phone</span>
                <input
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950"
                  type="tel"
                  autoComplete="tel"
                  value={form.phone}
                  onChange={(event) => setForm({ ...form, phone: event.target.value })}
                  maxLength={40}
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                <span>Email</span>
                <input
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950"
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })}
                  maxLength={254}
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium">
                <span>Notes</span>
                <textarea
                  className="min-h-20 w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950"
                  value={form.notes}
                  onChange={(event) => setForm({ ...form, notes: event.target.value })}
                  maxLength={1000}
                />
              </label>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {editingId ? <Pencil size={16} /> : <Plus size={17} />}
                {saving ? "Saving…" : editingId ? "Save changes" : "Add customer"}
              </button>
            </form>
          </section>

          <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 p-4 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <h2 className="font-bold tracking-tight">Customers</h2>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {customers.length}
                </span>
              </div>
              <label className="mt-3 block space-y-1 text-sm font-medium">
                <span>Search Customers</span>
                <span className="relative block">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search by name, phone, or email"
                  />
                </span>
              </label>
            </div>
            <div className="max-h-[34rem] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {loading ? (
                <p className="p-5 text-sm text-slate-500">Loading customers…</p>
              ) : customers.length === 0 ? (
                <div className="p-6 text-center">
                  <UserRound className="mx-auto text-slate-400" size={25} />
                  <p className="mt-2 text-sm font-semibold">No customers found</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Add a customer or adjust your search.
                  </p>
                </div>
              ) : (
                customers.map((customer) => (
                  <button
                    type="button"
                    key={customer.id}
                    onClick={() => {
                      setSelectedId(customer.id);
                      setEditingId(null);
                      setForm(emptyForm);
                      setSuccess("");
                    }}
                    aria-pressed={selectedId === customer.id}
                    className={`w-full px-4 py-3 text-left transition ${
                      selectedId === customer.id
                        ? "bg-emerald-50 dark:bg-emerald-950/30"
                        : "hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    }`}
                  >
                    <span className="flex items-center justify-between gap-3">
                      <span className="truncate text-sm font-semibold">{customer.name}</span>
                      <ArrowUpRight size={15} className="shrink-0 text-slate-400" />
                    </span>
                    <span className="mt-1 block truncate text-xs text-slate-500 dark:text-slate-400">
                      {customer.phone || customer.email || "No contact details"}
                    </span>
                    <span className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{Number(customer.purchaseCount || 0)} purchases</span>
                      <span>{formatCurrency(customer.lifetimeSpend)}</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </section>
        </div>

        <section className="min-h-96 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          {loadingHistory ? (
            <p className="text-sm text-slate-500">Loading customer profile…</p>
          ) : historyError ? (
            <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{historyError}</p>
          ) : !selectedCustomer ? (
            <div className="flex min-h-80 flex-col items-center justify-center text-center">
              <UserRound size={32} className="text-slate-400" />
              <h2 className="mt-3 font-semibold">Select a customer</h2>
              <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
                Choose a customer from the list to see their profile and purchase history.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                    <UserRound size={22} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-300">
                      Customer profile
                    </p>
                    <h2 className="mt-1 truncate text-xl font-bold tracking-tight">
                      {selectedCustomer.name}
                    </h2>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
                      {selectedCustomer.phone && (
                        <span className="inline-flex items-center gap-1.5">
                          <Phone size={14} /> {selectedCustomer.phone}
                        </span>
                      )}
                      {selectedCustomer.email && (
                        <span className="inline-flex items-center gap-1.5">
                          <Mail size={14} /> {selectedCustomer.email}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={startEditing}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold transition hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <Pencil size={15} /> Edit profile
                </button>
              </div>

              {selectedCustomer.notes && (
                <div className="rounded-2xl bg-slate-50 p-4 dark:bg-slate-950">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Notes</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{selectedCustomer.notes}</p>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <p className="text-xs font-medium text-slate-500">Purchases</p>
                  <p className="mt-2 text-xl font-bold">{summary.purchaseCount || 0}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <p className="text-xs font-medium text-slate-500">Lifetime spend</p>
                  <p className="mt-2 truncate text-xl font-bold">
                    {formatCurrency(summary.lifetimeSpend)}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <p className="text-xs font-medium text-slate-500">Last visit</p>
                  <p className="mt-2 flex items-center gap-2 text-sm font-semibold">
                    <Clock3 size={15} className="shrink-0 text-slate-400" />
                    {formatDate(summary.lastVisit)}
                  </p>
                </div>
              </div>

              <div>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold tracking-tight">Purchase history</h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Sales linked to this customer in this store.
                    </p>
                  </div>
                  <span className="text-xs font-medium text-slate-500">
                    {purchases.length} shown
                  </span>
                </div>
                {purchases.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-700">
                    No linked purchases yet. Select this customer at checkout to build their history.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full min-w-[34rem] text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950">
                        <tr>
                          <th className="px-4 py-3 font-semibold">Receipt</th>
                          <th className="px-4 py-3 font-semibold">Date</th>
                          <th className="px-4 py-3 font-semibold">Status</th>
                          <th className="px-4 py-3 text-right font-semibold">Total</th>
                          <th className="px-4 py-3 font-semibold">Receipt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {purchases.map((sale) => (
                          <tr key={sale.saleId || sale.id}>
                            <td className="px-4 py-3 font-medium">
                              {sale.receiptNo || sale.saleId}
                            </td>
                            <td className="px-4 py-3 text-slate-500 dark:text-slate-400">
                              {formatDate(sale.createdAt)}
                            </td>
                            <td className="px-4 py-3 capitalize">
                              {sale.paymentStatus || "paid"}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold">
                              {formatCurrency(sale.total, sale.currency || "KES")}
                            </td>
                            <td className="px-4 py-3">
                              <ReceiptActions identifier={sale.saleId || sale.receiptNo || sale.id} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
