import { useEffect, useState } from "react";
import { api } from "../utils/api";

export default function AdminDatabaseSetupCard({ onConfigured }) {
  const [configured, setConfigured] = useState(null);
  const [connectionString, setConnectionString] = useState("");
  const [caFile, setCaFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const refreshStatus = async () => {
    setError("");
    try {
      const status = await api("/api/admin/database", "GET");
      setConfigured(status.configured);
    } catch (statusError) {
      setError(statusError.message || "Could not check the store database setup.");
    }
  };

  useEffect(() => {
    refreshStatus();
  }, []);

  const saveDatabase = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const caCertificate = caFile ? await caFile.text() : null;
      await api("/api/admin/database", "PUT", {
        connectionString: connectionString.trim(),
        caCertificate,
      });
      setConnectionString("");
      setCaFile(null);
      setConfigured(true);
      onConfigured?.();
    } catch (saveError) {
      setError(saveError.message || "Could not verify and save this database.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="admin-store-database-title"
      className="card w-full space-y-4"
    >
      <div>
        <h2 className="section-title" id="admin-store-database-title">
          Secure SmartStock setup
        </h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          Configure the PostgreSQL database for this admin account and store.
          SmartStock verifies the connection and applies required migrations before
          activating it.
        </p>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          The connection URL and CA certificate contents are encrypted in the
          shared control database. Linked employees and managers use this saved
          setup after signing in; database credentials are never copied to their
          devices. Give each staff member their own account and permissions.
        </p>
      </div>

      <p className={`text-sm font-semibold ${configured ? "text-emerald-700" : "text-amber-700"}`}>
        {configured === null
          ? "Checking database setup…"
          : configured
            ? "Store database verified and configured"
            : "Store database setup required"}
      </p>

      <form className="space-y-4" onSubmit={saveDatabase}>
        <label className="block space-y-1 text-sm font-medium">
          <span>PostgreSQL connection URL</span>
          <input
            autoComplete="new-password"
            className="input w-full"
            onChange={(event) => setConnectionString(event.target.value)}
            placeholder="postgresql://user:password@host:5432/database"
            required
            type="password"
            value={connectionString}
          />
        </label>

        <label className="block space-y-1 text-sm font-medium">
          <span>Public CA certificate (optional)</span>
          <input
            accept=".pem,.crt,.cer"
            className="block w-full text-sm"
            onChange={(event) => setCaFile(event.target.files?.[0] || null)}
            type="file"
          />
        </label>

        {error && (
          <div className="space-y-2">
            <p className="text-sm text-red-600" role="alert">{error}</p>
            <button className="text-sm font-semibold text-blue-700 underline" onClick={refreshStatus} type="button">
              Retry database status
            </button>
          </div>
        )}

        <button
          className="btn-primary"
          disabled={saving || configured === null || (configured && !connectionString.trim())}
          type="submit"
        >
          {saving ? "Verifying and saving…" : "Verify and save database"}
        </button>
      </form>
    </section>
  );
}
