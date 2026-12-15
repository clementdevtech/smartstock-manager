import { useCallback, useEffect, useState } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import { api } from "../../utils/api";

const formatDate = (value) => new Date(value).toLocaleString();

export default function DeletedAdminRecovery() {
  const [admins, setAdmins] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [restoringId, setRestoringId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api("/api/super-admin/admin-recycle-bin", "GET");
      setAdmins(Array.isArray(result.admins) ? result.admins : []);
      setError("");
    } catch (err) {
      setError(err.message || "Could not load deleted administrator accounts");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const restore = async (admin) => {
    if (!window.confirm(
      `Restore ${admin.name || admin.email}'s administrator access? Their stores and data have been retained.`,
    )) return;
    setError("");
    setNotice("");
    setRestoringId(String(admin.adminId));
    try {
      await api("/api/super-admin/admin-recycle-bin/restore", "POST", {
        adminId: String(admin.adminId),
      });
      setNotice(`Restored ${admin.name || admin.email}.`);
      await load();
    } catch (err) {
      setError(err.message || "Could not restore this administrator");
    } finally {
      setRestoringId("");
    }
  };

  return (
    <section
      id="control-panel-admin-recovery"
      className="space-y-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6"
    >
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-bold">Deleted administrator accounts</h2>
          <p className="mt-1 text-sm text-slate-500">
            Restore admin access within 30 days. Stores and business data are retained;
            expired login details are anonymized.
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
      {loading && admins.length === 0 && <p className="text-sm text-slate-500">Loading deleted administrators…</p>}
      {!loading && admins.length === 0 && (
        <p className="text-sm text-slate-500">There are no administrator accounts waiting for recovery.</p>
      )}
      <div className="space-y-3">
        {admins.map((admin) => (
          <article
            key={admin.adminId}
            className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center dark:border-slate-800"
          >
            <div className="min-w-0">
              <p className="break-words font-semibold">{admin.name || "Unnamed administrator"}</p>
              <p className="break-all text-sm text-slate-500">{admin.email}</p>
              <p className="mt-1 text-xs text-slate-500">
                Deleted {formatDate(admin.deletedAt)} · Purge after {formatDate(admin.purgeAt)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => restore(admin)}
              disabled={restoringId === String(admin.adminId)}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
            >
              <RotateCcw size={15} />
              {restoringId === String(admin.adminId) ? "Restoring…" : "Restore admin"}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
