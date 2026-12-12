import { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../../utils/api";
import PaginationControls from "../PaginationControls";

const actionLabel = (method, statusCode) => {
  const action = {
    POST: "Create",
    PUT: "Update",
    PATCH: "Update",
    DELETE: "Delete",
  }[method] || method;
  return statusCode >= 200 && statusCode < 300 ? `${action}d` : `${action} attempt`;
};

export default function ActivityFeed({ limit = 8, showStore = false }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ pageCount: 1, total: 0 });

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api(`/api/activity/recent?limit=${limit}&page=${page}`, "GET");
      setEvents(result.events || []);
      setPagination({ pageCount: result.pageCount || 1, total: result.total || 0 });
    } catch (err) {
      setError(err.message || "Could not load activity");
    } finally {
      setLoading(false);
    }
  }, [limit, page]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Activity className="text-emerald-600" size={21} />
          <div>
            <h2 className="font-bold">Recent activity</h2>
            <p className="text-xs text-slate-500">Authenticated changes recorded by the server.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {loading && events.length === 0 && <p className="text-sm text-slate-500">Loading activity…</p>}
      {!loading && !error && events.length === 0 && (
        <p className="text-sm text-slate-500">No changes have been recorded yet.</p>
      )}

      {events.length > 0 && (
        <ol className="divide-y divide-slate-100 dark:divide-slate-800">
          {events.map((event) => (
            <li key={event.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">
                  {actionLabel(event.method, event.statusCode)} {event.route}
                </p>
                <p className="text-xs text-slate-500">
                  {event.actorName || event.actorEmail || "Account"} · {event.actorRole}
                  {` · ${event.statusCode >= 200 && event.statusCode < 300 ? "Success" : `Failed (${event.statusCode})`}`}
                  {showStore && ` · ${event.storeName || "Unknown store"}`}
                </p>
              </div>
              <time className="shrink-0 text-xs text-slate-500" dateTime={event.createdAt}>
                {new Date(event.createdAt).toLocaleString()}
              </time>
            </li>
          ))}
        </ol>
      )}
      {limit >= 25 && pagination.total > 0 && (
        <PaginationControls
          page={page}
          pageCount={pagination.pageCount}
          total={pagination.total}
          onPageChange={setPage}
        />
      )}
      {limit < 25 && (
        <Link
          to="/activity"
          className="inline-flex text-sm font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200"
        >
          View all actions
        </Link>
      )}
      <p className="text-xs text-slate-500">
        Offline-only actions are not included until they reach the server.
      </p>
    </section>
  );
}
