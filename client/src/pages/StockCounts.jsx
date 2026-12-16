import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../utils/api";

const fieldClass = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950";
const PAGE_SIZE = 100;

function today() {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function quantity(value) {
  return Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 4 });
}

function CountStatus({ status }) {
  const styles = {
    draft: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
    pending_approval: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
    approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
    rejected: "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200",
    cancelled: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  };
  const labels = {
    draft: "Draft",
    pending_approval: "Pending approval",
    approved: "Approved",
    rejected: "Rejected",
    cancelled: "Cancelled",
  };
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${styles[status] || styles.cancelled}`}>{labels[status] || status}</span>;
}

export default function StockCounts() {
  const [sessions, setSessions] = useState([]);
  const [selected, setSelected] = useState(null);
  const [entries, setEntries] = useState([]);
  const [countDate, setCountDate] = useState(today);
  const [rejectionReason, setRejectionReason] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selectedIdRef = useRef(null);

  const loadSessions = useCallback(async (selectedId = selectedIdRef.current) => {
    setLoading(true);
    setError("");
    try {
      const result = await api("/api/accounting/stock-counts");
      setSessions(result);
      const targetId = selectedId || result[0]?.id;
      if (targetId) {
        const detail = await api(`/api/accounting/stock-counts/${encodeURIComponent(targetId)}`);
        setSelected(detail.session);
        selectedIdRef.current = detail.session.id;
        setEntries(detail.session.entries.map((entry) => ({
          ...entry,
          countedQuantity: entry.countedQuantity == null ? "" : String(entry.countedQuantity),
          notes: entry.notes || "",
        })));
        setPage(1);
        setCountDate(detail.session.countDate);
      } else {
        setSelected(null);
        selectedIdRef.current = null;
        setEntries([]);
      }
    } catch (loadError) {
      setError(loadError.message || "Could not load stock-count sessions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadSessions(); }, [loadSessions]);

  const filteredEntries = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter((entry) =>
      `${entry.sku} ${entry.itemName}`.toLowerCase().includes(needle)
    );
  }, [entries, search]);
  const pageCount = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const visibleEntries = filteredEntries.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const editable = selected?.status === "draft";
  const counted = entries.filter((entry) => entry.countedQuantity !== "").length;

  const createSession = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api("/api/accounting/stock-counts", "POST", { countDate });
      setNotice("Stock-count snapshot created. Record the observed physical quantity for every listed item.");
      await loadSessions(result.session.id);
    } catch (createError) {
      setError(createError.message || "Could not start a stock-count session");
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async () => {
    if (!selected) return;
    const result = await api(`/api/accounting/stock-counts/${encodeURIComponent(selected.id)}`, "PUT", {
      entries: entries.map((entry) => ({
        id: entry.id,
        countedQuantity: entry.countedQuantity,
        notes: entry.notes,
      })),
    });
    setSelected(result.session);
    setEntries(result.session.entries.map((entry) => ({
      ...entry,
      countedQuantity: entry.countedQuantity == null ? "" : String(entry.countedQuantity),
      notes: entry.notes || "",
    })));
  };

  const runAction = async (action, successMessage) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(successMessage);
      await loadSessions(selected?.id);
    } catch (actionError) {
      setError(actionError.message || "Could not complete the stock-count action");
    } finally {
      setBusy(false);
    }
  };

  const submit = () => runAction(async () => {
    await saveDraft();
    await api(`/api/accounting/stock-counts/${encodeURIComponent(selected.id)}/submit`, "POST");
  }, "Stock count submitted. Approval will recheck that inventory still matches its snapshot.");

  const approve = () => runAction(async () => {
    await api(`/api/accounting/stock-counts/${encodeURIComponent(selected.id)}/approve`, "POST");
  }, "Stock count approved and its variances applied to inventory.");

  const reject = () => runAction(async () => {
    await api(`/api/accounting/stock-counts/${encodeURIComponent(selected.id)}/reject`, "POST", {
      decisionNote: rejectionReason,
    });
  }, "Stock count rejected. Its records are retained; start a fresh count after corrections.");

  const cancel = () => runAction(async () => {
    await api(`/api/accounting/stock-counts/${encodeURIComponent(selected.id)}/cancel`, "POST");
  }, "Draft stock count cancelled.");

  if (loading && !sessions.length) {
    return <p role="status" className="py-8 text-sm text-slate-500">Loading stock counts…</p>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-10">
      <header className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Business owner tools</p>
        <h1 className="text-2xl font-bold sm:text-3xl">Stock-count sessions</h1>
        <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-300">
          Each session preserves the system quantity at its start. Enter what was physically counted, including zero; explain every difference. Approval applies counts only if the inventory has not changed since the snapshot.
        </p>
        <p className="text-sm text-amber-800 dark:text-amber-200">
          Online tenant inventory only. On desktop, sync or resolve pending inventory changes before starting or approving a count.
        </p>
      </header>

      {(error || notice) && (
        <div role={error ? "alert" : "status"} className={`rounded-xl border p-4 text-sm ${error
          ? "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
          : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"}`}>
          {error || notice}
        </div>
      )}

      <section className="grid gap-4 lg:grid-cols-[minmax(15rem,0.35fr)_minmax(0,1fr)]">
        <aside className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-2">
            <label className="block space-y-1 text-sm font-medium">
              <span>Count date</span>
              <input disabled={busy} className={`${fieldClass} w-full`} type="date" value={countDate} onChange={(event) => setCountDate(event.target.value)} />
            </label>
            <button type="button" disabled={busy || sessions.some((session) => ["draft", "pending_approval"].includes(session.status))} onClick={createSession} className="w-full rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              Start count from current inventory
            </button>
            {sessions.some((session) => ["draft", "pending_approval"].includes(session.status)) && (
              <p className="text-xs text-slate-500">Finish the active session before starting another.</p>
            )}
          </div>
          <div className="space-y-2" aria-label="Stock-count session history">
            <h2 className="text-sm font-semibold">Recent sessions</h2>
            {sessions.length ? sessions.map((session) => (
              <button key={session.id} type="button" onClick={() => loadSessions(session.id)} className={`w-full rounded-lg border p-3 text-left ${selected?.id === session.id ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30" : "border-slate-200 dark:border-slate-700"}`}>
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium">{session.countDate}</span>
                  <CountStatus status={session.status} />
                </span>
                <span className="mt-1 block text-xs text-slate-500">{session.countedItems}/{session.itemCount} items counted</span>
              </button>
            )) : <p className="text-sm text-slate-500">No stock counts yet.</p>}
          </div>
        </aside>

        <section className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
          {selected ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Count for {selected.countDate}</h2>
                  <p className="text-sm text-slate-500">{selected.itemCount} items captured in the system snapshot</p>
                </div>
                <CountStatus status={selected.status} />
              </div>
              {selected.decision_note && <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900 dark:bg-rose-950/30 dark:text-rose-200">{selected.decision_note}</p>}

              <label className="block space-y-1 text-sm font-medium">
                <span>Find item</span>
                <input className={`${fieldClass} w-full`} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search name or SKU" />
              </label>

              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                <table className="w-full min-w-[700px] text-sm">
                  <thead className="bg-slate-100 text-left dark:bg-slate-800">
                    <tr>
                      <th className="p-3">Item</th>
                      <th className="p-3">System quantity</th>
                      <th className="p-3">Physical quantity</th>
                      <th className="p-3">Variance</th>
                      <th className="p-3">Reason for difference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleEntries.map((entry) => {
                      const variance = entry.countedQuantity === ""
                        ? null
                        : Number(entry.countedQuantity) - Number(entry.systemQuantity);
                      return (
                        <tr key={entry.id} className="border-t border-slate-200 align-top dark:border-slate-700">
                          <td className="p-3">
                            <span className="block font-medium">{entry.itemName}</span>
                            <span className="text-xs text-slate-500">{entry.sku} · {entry.stockUnit}</span>
                          </td>
                          <td className="p-3 tabular-nums">{quantity(entry.systemQuantity)} {entry.stockUnit}</td>
                          <td className="p-3">
                            <input disabled={!editable || busy} type="number" min="0" max="9999999999.9999" step="0.0001" value={entry.countedQuantity} onChange={(event) => setEntries((current) => current.map((item) => item.id === entry.id ? { ...item, countedQuantity: event.target.value } : item))} className={`${fieldClass} w-36`} aria-label={`Physical quantity for ${entry.itemName}`} />
                          </td>
                          <td className="p-3 tabular-nums">
                            {variance === null ? "Not counted" : `${variance > 0 ? "+" : ""}${quantity(variance)}`}
                          </td>
                          <td className="p-3">
                            <input disabled={!editable || busy} value={entry.notes} maxLength={1000} onChange={(event) => setEntries((current) => current.map((item) => item.id === entry.id ? { ...item, notes: event.target.value } : item))} className={`${fieldClass} min-w-48`} aria-label={`Reason for variance for ${entry.itemName}`} placeholder={variance && variance !== 0 ? "Required for variance" : "Optional"} />
                          </td>
                        </tr>
                      );
                    })}
                    {!filteredEntries.length && <tr><td className="p-4 text-slate-500" colSpan="5">No items match this search.</td></tr>}
                  </tbody>
                </table>
              </div>
              {filteredEntries.length > PAGE_SIZE && (
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-slate-500">
                    Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredEntries.length)} of {filteredEntries.length}
                  </span>
                  <div className="flex gap-2">
                    <button type="button" disabled={page === 1} onClick={() => setPage((current) => Math.max(1, current - 1))} className="rounded-lg border px-3 py-1.5 disabled:opacity-50">Previous</button>
                    <span className="self-center">Page {page} of {pageCount}</span>
                    <button type="button" disabled={page >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))} className="rounded-lg border px-3 py-1.5 disabled:opacity-50">Next</button>
                  </div>
                </div>
              )}

              {editable && (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="mr-auto text-sm text-slate-500">{counted} of {entries.length} physical counts entered</span>
                  <button type="button" disabled={busy} onClick={() => runAction(saveDraft, "Draft saved. Blank physical counts remain unentered.")} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50 dark:border-slate-700">Save draft</button>
                  <button type="button" disabled={busy || counted !== entries.length} onClick={submit} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Submit for approval</button>
                  <button type="button" disabled={busy} onClick={cancel} className="rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700 disabled:opacity-50 dark:border-rose-900 dark:text-rose-300">Cancel draft</button>
                </div>
              )}
              {selected.status === "pending_approval" && (
                <div className="space-y-3 rounded-xl bg-sky-50 p-4 dark:bg-sky-950/30">
                  <p className="text-sm">Review the counts and variance reasons. Approval rechecks every current item and quantity before applying any changes.</p>
                  <label className="block space-y-1 text-sm font-medium">
                    <span>Rejection reason</span>
                    <input className={`${fieldClass} w-full`} maxLength={1000} value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} placeholder="Required only when rejecting" />
                  </label>
                  <div className="flex flex-wrap gap-3">
                    <button type="button" disabled={busy} onClick={approve} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Approve and apply variances</button>
                    <button type="button" disabled={busy || !rejectionReason.trim()} onClick={reject} className="rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700 disabled:opacity-50 dark:border-rose-900 dark:text-rose-300">Reject count</button>
                  </div>
                </div>
              )}
              {selected.status === "approved" && (
                <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                  Approved session and its original system/physical quantities are retained as the count record.
                </p>
              )}
            </>
          ) : (
            <p className="rounded-lg bg-slate-50 p-5 text-sm text-slate-600 dark:bg-slate-950 dark:text-slate-300">
              Start a count to capture a tenant inventory snapshot. Draft values can be saved over multiple visits; counts are not applied until approved.
            </p>
          )}
        </section>
      </section>
    </div>
  );
}
