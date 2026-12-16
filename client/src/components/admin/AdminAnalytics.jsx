import { useCallback, useEffect, useState } from "react";
import { BarChart3 } from "lucide-react";
import {
  Bar,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  BarChart,
} from "recharts";
import { api } from "../../utils/api";

const CHART_COLORS = ["#059669", "#10b981", "#34d399", "#047857", "#6ee7b7", "#065f46"];

const dateString = (date) => {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};

const currencyAmount = (currency, value) =>
  `${currency} ${Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function AdminAnalytics({ storeId }) {
  const [rows, setRows] = useState([]);
  const [topProducts, setTopProducts] = useState([]);
  const [dailySales, setDailySales] = useState([]);
  const [paymentBreakdown, setPaymentBreakdown] = useState([]);
  const [selectedCurrency, setSelectedCurrency] = useState("");
  const [range, setRange] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [topProductsError, setTopProductsError] = useState("");

  const refresh = useCallback(async () => {
    const now = new Date();
    const from = dateString(new Date(now.getFullYear(), now.getMonth(), 1));
    const to = dateString(now);
    setLoading(true);
    setError("");
    try {
      const [financialResult, productsResult] = await Promise.allSettled([
        api(`/api/reports/financial?from=${from}&to=${to}`, "GET"),
        api(`/api/reports/top-products?from=${from}&to=${to}`, "GET"),
      ]);
      if (financialResult.status === "rejected") throw financialResult.reason;
      const result = financialResult.value;
      setRows(result.byCurrency || []);
      setDailySales(result.dailySales || []);
      setPaymentBreakdown(result.paymentBreakdown || []);
      setSelectedCurrency((current) => current || result.byCurrency?.[0]?.currency || "");
      setRange({ from: result.from, to: result.to });
      if (productsResult.status === "fulfilled") {
        setTopProducts(productsResult.value.products || []);
        setTopProductsError("");
      } else {
        setTopProducts([]);
        setTopProductsError(productsResult.reason.message || "Could not load top products");
      }
    } catch (err) {
      setError(err.message || "Could not load business analytics");
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  const currencies = rows.map((row) => row.currency);
  const revenueSeries = dailySales
    .filter((row) => row.currency === selectedCurrency)
    .map((row) => ({
      ...row,
      date: String(row.date).slice(5),
      revenue: Number(row.revenue || 0),
    }));
  const paymentSeries = paymentBreakdown
    .filter((row) => row.currency === selectedCurrency)
    .map((row) => ({
      name: row.paymentMethod || "other",
      value: Number(row.collected || 0),
    }))
    .filter((row) => row.value > 0);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
      <div className="flex items-center gap-3">
        <BarChart3 className="text-emerald-600" size={21} />
        <div>
          <h2 className="font-bold">This month at a glance</h2>
          <p className="text-xs text-slate-500">
            {range ? `${range.from} to ${range.to}` : "Store sales and cash-flow indicators"}
          </p>
        </div>
      </div>
      {currencies.length > 1 && (
        <label className="block space-y-1 text-sm">
          <span className="block font-medium">Chart Currency</span>
          <select
            value={selectedCurrency}
            onChange={(event) => setSelectedCurrency(event.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
          >
            {currencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
          </select>
        </label>
      )}
      {loading && rows.length === 0 && <p className="text-sm text-slate-500">Loading analytics…</p>}
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {!loading && !error && rows.length === 0 && (
        <p className="text-sm text-slate-500">No financial activity recorded for this month.</p>
      )}
      {!loading && !error && rows.length > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          These are operational indicators, not reconciled financial statements.
        </p>
      )}
      {rows.map((row) => (
        <div key={row.currency} className="grid gap-3 border-t border-slate-100 pt-4 dark:border-slate-800 sm:grid-cols-2 xl:grid-cols-6">
          <div><p className="text-xs text-slate-500">Revenue · {row.currency}</p><p className="mt-1 font-bold">{currencyAmount(row.currency, row.revenue)}</p></div>
          <div><p className="text-xs text-slate-500">Collected</p><p className="mt-1 font-bold">{currencyAmount(row.currency, row.collected)}</p></div>
          <div><p className="text-xs text-slate-500">Cash flow</p><p className={`mt-1 font-bold ${row.cashFlow < 0 ? "text-rose-600" : "text-emerald-700 dark:text-emerald-300"}`}>{currencyAmount(row.currency, row.cashFlow)}</p><p className="text-[10px] text-slate-500">Collected minus paid expenses and supplier payments</p></div>
          <div><p className="text-xs text-slate-500">Operating profit indicator</p><p className={`mt-1 font-bold ${row.netProfit < 0 ? "text-rose-600" : "text-emerald-700 dark:text-emerald-300"}`}>{currencyAmount(row.currency, row.netProfit)}</p></div>
          <div><p className="text-xs text-slate-500">Receivables</p><p className="mt-1 font-bold">{currencyAmount(row.currency, row.receivables)}</p></div>
          <div><p className="text-xs text-slate-500">Transactions</p><p className="mt-1 font-bold">{Number(row.transactions || 0).toLocaleString()}</p></div>
        </div>
      ))}
      <section className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
        <div>
          <h3 className="font-semibold">Top-selling products</h3>
          <p className="text-xs text-slate-500">This store only · {range ? `${range.from} to ${range.to}` : "This month"}</p>
        </div>
        {topProductsError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{topProductsError}</p>}
        {!topProductsError && topProducts.length === 0 && !loading && (
          <p className="text-sm text-slate-500">No product sales in this date range.</p>
        )}
        {topProducts.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">Units sold</th>
                  <th className="py-2">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {topProducts.map((product) => (
                  <tr key={`${product.name}:${product.currency}`} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-2 pr-3 font-medium">{product.name || "Unnamed product"}</td>
                    <td className="py-2 pr-3">{Number(product.unitsSold || 0).toLocaleString()}</td>
                    <td className="py-2">{currencyAmount(product.currency, product.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {rows.length > 0 && (
        <div className="grid min-w-0 gap-4 xl:grid-cols-2">
          <div className="min-w-0 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
            <h3 className="mb-3 text-sm font-semibold">Daily sales · {selectedCurrency}</h3>
            {revenueSeries.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">No sales in this date range.</p>
            ) : (
              <div className="h-64 min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={revenueSeries} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
                    <XAxis dataKey="date" minTickGap={20} tick={{ fontSize: 11 }} />
                    <YAxis width={48} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(value) => currencyAmount(selectedCurrency, value)} />
                    <Bar dataKey="revenue" name="Revenue" fill="#059669" radius={[5, 5, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
          <div className="min-w-0 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
            <h3 className="mb-3 text-sm font-semibold">Collections by payment method · {selectedCurrency}</h3>
            {paymentSeries.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">No payment collections in this date range.</p>
            ) : (
              <div className="h-64 min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={paymentSeries} dataKey="value" nameKey="name" innerRadius="48%" outerRadius="76%" paddingAngle={3}>
                      {paymentSeries.map((entry, index) => (
                        <Cell key={entry.name} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value) => currencyAmount(selectedCurrency, value)} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
