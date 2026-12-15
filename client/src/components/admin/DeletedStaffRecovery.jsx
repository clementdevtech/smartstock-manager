import { useCallback, useEffect, useState } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import { api } from "../../utils/api";

const formatDate = (value) => new Date(value).toLocaleString();

export default function DeletedStaffRecovery() {
  const [records, setRecords] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [restoringId, setRestoringId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api("/api/super-admin/staff-recycle-bin", "GET");
      setRecords(Array.isArray(result.records) ? result.records : []);
      setError("");
    } catch (err) {
      setError(err.message || "Could not load deleted staff records");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const restore = async (record) => {
    const label = record.name || record.email || "this record";
    if (!window.confirm(`Restore ${label} to ${record.storeName || "its store"}?`)) return;
    const key = `${record.type}:${record.recordId}`;
    setError("");
    setNotice("");
    setRestoringId(key);
    try {
      await api("/api/super-admin/staff-recycle-bin/restore", "POST", {
        type: record.type,
        recordId: String(record.recordId),
        adminId: String(record.adminId),
        storeId: String(record.storeId),
      });
      setNotice(`Restored ${label}.`);
      await load();
    } catch (err) {
      setError(err.message || "Could not restore this record");
    } finally {
      setRestoringId("");
    }
  };

  return (
    <section
      id="control-panel-recovery"
      role="tabpanel"
      aria-labelledby="control-tab-recovery"
      className="space-y-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6"
    >
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-bold">Deleted staff records</h2>
          <p className="mt-1 text-sm text-slate-500">
            Restore manager and employee records during their 30-day recovery period.
            Records are permanently deleted after that period.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          <RefreshCw size={16} />
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</p>}
      {loading && records.length === 0 && <p className="text-sm text-slate-500">Loading deleted records…</p>}
      {!loading && records.length === 0 && (
        <p className="text-sm text-slate-500">There are no records waiting for recovery.</p>
      )}
      <div className="space-y-3">
        {records.map((record) => {
          const key = `${record.type}:${record.recordId}`;
          return (
            <article
              key={key}
              className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center dark:border-slate-800"
            >
              <div className="min-w-0">
                <p className="break-words font-semibold">{record.name || record.email || "Unnamed record"}</p>
                <p className="break-all text-sm text-slate-500">
                  {[
                    record.type === "staff_login"
                      ? record.role?.replace("_", " ")
                      : record.position || "employee record",
                    record.email,
                    record.storeName,
                  ].filter(Boolean).join(" · ")}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Deleted {formatDate(record.deletedAt)} · Purge after {formatDate(record.purgeAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => restore(record)}
                disabled={restoringId === key}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
              >
                <RotateCcw size={15} />
                {restoringId === key ? "Restoring…" : "Restore"}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
