import { useCallback, useContext, useEffect, useState } from "react";
import { AuthContext } from "../context/AuthContext";
import { api } from "../utils/api";

export default function StoreSwitcher({ user }) {
  const { switchStore } = useContext(AuthContext);
  const [stores, setStores] = useState([]);
  const [error, setError] = useState("");
  const [switching, setSwitching] = useState(false);

  const loadStores = useCallback(async () => {
    try {
      const result = await api("/api/auth/stores", "GET");
      setStores(Array.isArray(result.stores) ? result.stores : []);
      setError("");
    } catch (err) {
      setError(err.message || "Could not load this administrator's stores");
    }
  }, []);

  useEffect(() => {
    if (user?.role?.toLowerCase() === "admin") loadStores();
  }, [loadStores, user?.id, user?.role]);

  const changeStore = async (event) => {
    const storeId = event.target.value;
    if (!storeId || storeId === String(user?.storeId)) return;
    setSwitching(true);
    setError("");
    try {
      await switchStore(storeId);
    } catch (err) {
      setError(err.message || "Could not switch stores");
    } finally {
      setSwitching(false);
    }
  };

  if (user?.role?.toLowerCase() !== "admin") return null;
  const selectedStore = stores.find((store) => String(store.storeId) === String(user.storeId));

  return (
    <div className="mt-3 space-y-1.5">
      <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400" htmlFor="active-store">
        Active store
      </label>
      <select
        id="active-store"
        aria-label="Select active store"
        value={String(user.storeId || "")}
        onChange={changeStore}
        disabled={switching || stores.length === 0}
        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        {stores.length === 0 && <option value="">Loading stores…</option>}
        {stores.map((store) => (
          <option key={store.storeId} value={store.storeId}>
            {store.storeName}
          </option>
        ))}
      </select>
      {selectedStore?.location && (
        <p className="line-clamp-2 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
          {selectedStore.location}
        </p>
      )}
      {switching && <p role="status" className="text-[11px] text-slate-500">Switching store…</p>}
      {error && <p role="alert" className="text-[11px] text-rose-700 dark:text-rose-300">{error}</p>}
    </div>
  );
}
