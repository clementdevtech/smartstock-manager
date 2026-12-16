import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  BookOpen,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  Printer,
  Search,
} from "lucide-react";
import { api, downloadApiFile } from "../utils/api";
import { useBusiness } from "../context/BusinessContext";

const today = new Date().toISOString().slice(0, 10);
const monthStart = `${today.slice(0, 7)}-01`;
const formats = {
  csv: "CSV",
  xlsx: "Excel",
  pdf: "PDF",
  docx: "Word",
};

function queryString(values) {
  const query = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value) query.set(key, value);
  });
  return query.toString();
}

function saveBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

function displayValue(value) {
  if (value == null || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function ResourceCard({
  entry,
  onGenerate,
  onDownload,
  onPrint,
  busyAction,
}) {
  const isTemplate = entry.kind === "template";
  const isUnavailable = entry.status === "unavailable";
  const actions = entry.permissions || {};

  return (
    <article className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-emerald-50 p-2.5 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
          {isTemplate ? <BookOpen size={19} /> : <FileSpreadsheet size={19} />}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-slate-900 dark:text-slate-100">{entry.name}</h3>
          <p className="mt-1 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
            {entry.category}
          </p>
        </div>
        {isUnavailable && (
          <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-semibold uppercase text-amber-800 dark:bg-amber-950 dark:text-amber-200">
            Unavailable
          </span>
        )}
      </div>

      <p className="mt-4 flex-1 text-sm leading-6 text-slate-600 dark:text-slate-300">
        {entry.description}
      </p>
      {isUnavailable && entry.unavailableReason && (
        <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900 dark:bg-amber-950/50 dark:text-amber-100">
          {entry.unavailableReason}
        </p>
      )}
      {entry.limitations?.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
          {entry.limitations.map((limitation) => <li key={limitation}>• {limitation}</li>)}
        </ul>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        {!isTemplate && actions.generate && !isUnavailable && (
          <button
            type="button"
            onClick={() => onGenerate(entry)}
            disabled={Boolean(busyAction)}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-wait disabled:opacity-60"
          >
            {busyAction === `${entry.id}:generate`
              ? <LoaderCircle className="animate-spin" size={14} />
              : <Search size={14} />}
            Preview
          </button>
        )}
        {actions.download && !isUnavailable && (entry.formats || []).map((format) => (
          <button
            key={format}
            type="button"
            onClick={() => onDownload(entry, format)}
            disabled={Boolean(busyAction)}
            title={`Download ${formats[format] || format}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {busyAction === `${entry.id}:download:${format}`
              ? <LoaderCircle className="animate-spin" size={14} />
              : <ArrowDownToLine size={14} />}
            {formats[format] || format.toUpperCase()}
          </button>
        ))}
        {!isTemplate && actions.print && !isUnavailable && (
          <button
            type="button"
            onClick={() => onPrint(entry)}
            disabled={Boolean(busyAction)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {busyAction === `${entry.id}:print`
              ? <LoaderCircle className="animate-spin" size={14} />
              : <Printer size={14} />}
            Print PDF
          </button>
        )}
        {!isUnavailable && !actions.generate && !actions.download && (
          <span className="text-xs text-slate-500 dark:text-slate-400">
            View access only; generation and export are not permitted.
          </span>
        )}
      </div>
    </article>
  );
}

export default function Resources() {
  const { businessType } = useBusiness();
  const [catalog, setCatalog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [category, setCategory] = useState("All resources");
  const [reportResult, setReportResult] = useState(null);
  const [filters, setFilters] = useState({
    from: monthStart,
    to: today,
    productId: "",
    productCategory: "",
  });

  useEffect(() => {
    let active = true;
    api("/api/resources/catalog")
      .then((result) => {
        if (active) setCatalog(result);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || "Resource catalogue could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const entries = useMemo(
    () => [...(catalog?.templates || []), ...(catalog?.reports || [])],
    [catalog],
  );
  const categories = useMemo(
    () => ["All resources", ...new Set(entries.map((entry) => entry.category))],
    [entries],
  );
  const visibleEntries = useMemo(
    () => category === "All resources"
      ? entries
      : entries.filter((entry) => entry.category === category),
    [category, entries],
  );

  const reportQuery = (entry) => queryString({
    from: filters.from,
    to: filters.to,
    ...(entry.category === "Inventory reports" ? {
      productId: filters.productId.trim(),
      category: filters.productCategory.trim(),
    } : {}),
  });

  const handleGenerate = async (entry) => {
    setBusyAction(`${entry.id}:generate`);
    setError("");
    setReportResult(null);
    try {
      const query = reportQuery(entry);
      const result = await api(`/api/resources/reports/${encodeURIComponent(entry.id)}${query ? `?${query}` : ""}`);
      setReportResult(result);
    } catch (requestError) {
      setError(requestError.message || "The report could not be generated.");
    } finally {
      setBusyAction("");
    }
  };

  const handleDownload = async (entry, format) => {
    const action = `${entry.id}:download:${format}`;
    setBusyAction(action);
    setError("");
    try {
      const base = entry.kind === "template"
        ? `/api/resources/templates/${encodeURIComponent(entry.id)}/download?format=${encodeURIComponent(format)}`
        : `/api/resources/reports/${encodeURIComponent(entry.id)}/download?${queryString({ ...Object.fromEntries(new URLSearchParams(reportQuery(entry))), format })}`;
      const { blob, filename } = await downloadApiFile(base);
      saveBlob(blob, filename);
    } catch (requestError) {
      setError(requestError.message || "The file could not be downloaded.");
    } finally {
      setBusyAction("");
    }
  };

  const handlePrint = async (entry) => {
    const printWindow = window.open("about:blank", "_blank");
    if (!printWindow) {
      setError("Allow pop-ups to open the print-ready report.");
      return;
    }
    setBusyAction(`${entry.id}:print`);
    setError("");
    try {
      const query = queryString({ ...Object.fromEntries(new URLSearchParams(reportQuery(entry))), format: "pdf" });
      const { blob } = await downloadApiFile(`/api/resources/reports/${encodeURIComponent(entry.id)}/print?${query}`);
      const objectUrl = URL.createObjectURL(blob);
      printWindow.location.href = objectUrl;
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (requestError) {
      printWindow.close();
      setError(requestError.message || "The print-ready report could not be opened.");
    } finally {
      setBusyAction("");
    }
  };

  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-800 p-6 text-white shadow-sm sm:p-8">
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-200">Business Resource Centre</p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Reports, registers and business templates</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-emerald-50/85">
              Generate store-scoped reports and download practical worksheets for the active business profile.
              Reports are limited to data currently recorded by SmartStock.
            </p>
          </div>
          <div className="rounded-2xl border border-white/15 bg-white/10 px-4 py-3 text-sm">
            <p className="text-xs font-medium text-emerald-100">Active business profile</p>
            <p className="mt-1 font-semibold capitalize">{catalog?.businessType || businessType}</p>
          </div>
        </div>
      </section>

      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="mt-0.5 shrink-0" size={17} />
          <span>{error}</span>
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold">Find a resource</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Only resources you are allowed to view are listed.
            </p>
          </div>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
            Category
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="min-w-56 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              {categories.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
        </div>
      </section>

      {loading ? (
        <div role="status" className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-12 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <LoaderCircle className="animate-spin" size={18} />
          Loading resources…
        </div>
      ) : visibleEntries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <FileText className="mx-auto text-slate-400" size={24} />
          <p className="mt-3 text-sm font-medium">No resources are available for this category.</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Ask an administrator to grant access if you need additional reports or templates.
          </p>
        </div>
      ) : (
        <>
          {visibleEntries.some((entry) => entry.kind === "report") && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
              <h2 className="text-sm font-semibold">Report filters</h2>
              <div className={`mt-4 grid gap-3 sm:grid-cols-2 ${visibleEntries.some((entry) => entry.category === "Inventory reports") ? "lg:grid-cols-4" : "lg:grid-cols-2"}`}>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  From
                  <input type="date" value={filters.from} max={filters.to} onChange={(event) => updateFilter("from", event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                </label>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  To
                  <input type="date" value={filters.to} min={filters.from} onChange={(event) => updateFilter("to", event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                </label>
                {visibleEntries.some((entry) => entry.category === "Inventory reports") && (
                  <>
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Product ID or SKU
                      <input value={filters.productId} onChange={(event) => updateFilter("productId", event.target.value)} placeholder="Optional" className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                    </label>
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Product category
                      <input value={filters.productCategory} onChange={(event) => updateFilter("productCategory", event.target.value)} placeholder="Optional" className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
                    </label>
                  </>
                )}
              </div>
            </section>
          )}

          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visibleEntries.map((entry) => (
              <ResourceCard
                key={`${entry.kind}:${entry.id}`}
                entry={entry}
                onGenerate={handleGenerate}
                onDownload={handleDownload}
                onPrint={handlePrint}
                busyAction={busyAction}
              />
            ))}
          </section>
        </>
      )}

      {reportResult && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 p-5 dark:border-slate-800">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold">{reportResult.report?.name || "Report preview"}</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {reportResult.period?.from} – {reportResult.period?.to}
                  {reportResult.generatedAt ? ` · Generated ${new Date(reportResult.generatedAt).toLocaleString()}` : ""}
                </p>
              </div>
              <button type="button" onClick={() => setReportResult(null)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
                Close preview
              </button>
            </div>
            {reportResult.summary && (
              <dl className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {Object.entries(reportResult.summary).map(([key, value]) => (
                  <div key={key} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/70">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{key.replace(/([A-Z])/g, " $1")}</dt>
                    <dd className="mt-1 break-words text-sm font-semibold">{displayValue(value)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {reportResult.warnings?.length > 0 && (
              <ul className="mt-4 space-y-1 text-xs leading-5 text-amber-800 dark:text-amber-200">
                {reportResult.warnings.map((warning) => <li key={warning}>• {warning}</li>)}
              </ul>
            )}
          </div>
          <div className="max-h-[32rem] overflow-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <tr>{(reportResult.columns || []).map((column) => <th key={column.key} className="whitespace-nowrap px-3 py-2.5 font-semibold">{column.label}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(reportResult.rows || []).slice(0, 200).map((row, index) => (
                  <tr key={row.id || `${row.sku || row.date || "row"}-${index}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    {(reportResult.columns || []).map((column) => <td key={column.key} className="whitespace-nowrap px-3 py-2 text-slate-700 dark:text-slate-200">{displayValue(row[column.key])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {reportResult.rows?.length === 0 && <p className="p-8 text-center text-sm text-slate-500">No records matched the selected filters.</p>}
            {reportResult.rows?.length > 200 && (
              <p className="border-t border-slate-100 p-3 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Showing the first 200 of {reportResult.rows.length} rows. Download the report for the complete result.
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
