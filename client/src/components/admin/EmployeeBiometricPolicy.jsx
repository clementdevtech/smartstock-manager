import { useCallback, useEffect, useState } from "react";
import {
  getEmployeeBiometricPolicy,
  updateEmployeeBiometricPolicy,
} from "../../services/employeeBiometricPolicy";

export default function EmployeeBiometricPolicy() {
  const [defaultEnabled, setDefaultEnabled] = useState(false);
  const [employees, setEmployees] = useState([]);
  const [overrides, setOverrides] = useState({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const policy = await getEmployeeBiometricPolicy();
      setDefaultEnabled(policy.defaultEnabled);
      setEmployees(policy.employees);
      setOverrides(Object.fromEntries(
        policy.employees.map(({ email, override }) => [
          email,
          override === null ? "inherit" : override ? "allow" : "deny",
        ]),
      ));
      setError("");
    } catch (loadError) {
      setError(loadError.message || "Could not load employee biometric settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (event) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setSaving(true);
    try {
      await updateEmployeeBiometricPolicy({
        defaultEnabled,
        overrides: employees.map(({ email }) => ({
          email,
          allowed: overrides[email] === "inherit"
            ? null
            : overrides[email] === "allow",
        })),
      });
      setNotice("Employee biometric sign-in settings saved.");
    } catch (saveError) {
      setError(saveError.message || "Could not save employee biometric settings");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-slate-500">Loading employee biometric settings…</p>;
  }

  return (
    <form onSubmit={save} className="space-y-4">
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</p>}

      <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
        <input
          type="checkbox"
          checked={defaultEnabled}
          onChange={(event) => setDefaultEnabled(event.target.checked)}
          className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
        />
        <span>
          <span className="block font-semibold">Allow employee biometric sign-in by default</span>
          <span className="mt-1 block text-slate-500">
            Employees still need to opt in on their own Android device. Individual settings below override this default.
          </span>
        </span>
      </label>

      {employees.length === 0 ? (
        <p className="text-sm text-slate-500">No linked employee accounts are available yet.</p>
      ) : (
        <div className="space-y-2">
          {employees.map((employee) => (
            <label key={employee.id} className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
              <span className="min-w-0">
                <span className="block font-medium">{employee.name || "Employee"}</span>
                <span className="block break-all text-slate-500">{employee.email}</span>
              </span>
              <select
                value={overrides[employee.email] || "inherit"}
                onChange={(event) => setOverrides((current) => ({
                  ...current,
                  [employee.email]: event.target.value,
                }))}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                aria-label={`Biometric sign-in for ${employee.name || employee.email}`}
              >
                <option value="inherit">Use store default</option>
                <option value="allow">Allow for this employee</option>
                <option value="deny">Block for this employee</option>
              </select>
            </label>
          ))}
        </div>
      )}

      <button
        type="submit"
        disabled={saving}
        className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
      >
        {saving ? "Saving…" : "Save biometric policy"}
      </button>
    </form>
  );
}
