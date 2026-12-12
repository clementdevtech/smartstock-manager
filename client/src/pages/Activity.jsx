import ActivityFeed from "../components/admin/ActivityFeed";

export default function Activity() {
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-300">
          Audit trail
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Activity log</h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Review authenticated changes and their server outcomes. Offline-only actions are not included until they reach the server.
        </p>
      </header>
      <ActivityFeed limit={25} showStore />
    </div>
  );
}
