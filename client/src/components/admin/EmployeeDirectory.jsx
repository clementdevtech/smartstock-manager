import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../../utils/api";

export default function EmployeeDirectory() {
  const [employees, setEmployees] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api("/api/employees", "GET");
      setEmployees(Array.isArray(result) ? result : []);
      setError("");
    } catch (err) {
      setError(err.message || "Could not load employee records");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const removeEmployee = async (employee) => {
    if (!window.confirm(
      `Remove ${employee.full_name} from this store? A Super Admin can restore this record for 30 days before permanent deletion.`,
    )) return;
    setError("");
    setNotice("");
    setDeletingId(employee.id);
    try {
      const result = await api(
        `/api/employees/${encodeURIComponent(employee.id)}`,
        "DELETE",
      );
      setNotice(
        result.syncStatus === "pending"
          ? "Employee record removed. Its deletion will sync when the store database is available."
          : "Employee record removed. A Super Admin can restore it for 30 days.",
      );
      await load();
    } catch (err) {
      setError(err.message || "Could not remove the employee record");
    } finally {
      setDeletingId("");
    }
  };

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</p>}
      {loading && <p className="text-sm text-slate-500">Loading employee records…</p>}
      {!loading && employees.length === 0 && (
        <p className="text-sm text-slate-500">No employee records for this store.</p>
      )}
      {!loading && employees.map((employee) => (
        <article
          key={employee.id}
          className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center dark:border-slate-800"
        >
          <div className="min-w-0">
            <p className="break-words font-semibold">{employee.full_name}</p>
            <p className="text-sm text-slate-500">
              {[employee.position, employee.email, employee.phone].filter(Boolean).join(" · ") || "No contact details"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => removeEmployee(employee)}
            disabled={deletingId === employee.id}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-rose-300 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/40"
          >
            <Trash2 size={15} />
            {deletingId === employee.id ? "Removing…" : "Remove record"}
          </button>
        </article>
      ))}
    </div>
  );
}
