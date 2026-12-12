import { createContext, useContext, useEffect, useState } from "react";
import { api } from "../utils/api";
import {
  businessTypeCacheKey,
  normalizeBusinessType,
} from "../utils/businessTypes";
import { AuthContext } from "./AuthContext";

const BusinessContext = createContext();

export const BusinessProvider = ({ children }) => {
  const [businessType, setBusinessType] = useState("retail");
  const [businessTypeSyncPending, setBusinessTypeSyncPending] = useState(false);
  const { user, loading } = useContext(AuthContext);

  useEffect(() => {
    if (loading) return undefined;
    if (!user) {
      setBusinessType("retail");
      setBusinessTypeSyncPending(false);
      return undefined;
    }

    const storeId = user.storeId || localStorage.getItem("storeId");
    const cacheKey = businessTypeCacheKey(user.adminId || user.id, storeId);
    const cachedValue = localStorage.getItem(cacheKey);
    const cachedType = cachedValue ? normalizeBusinessType(cachedValue) : null;
    setBusinessType(cachedType || "retail");
    setBusinessTypeSyncPending(Boolean(cachedType));
    let active = true;

    const loadSettings = async () => {
      try {
        const res = await api("/api/settings/business-type", "GET");
        const nextType = normalizeBusinessType(res.businessType);
        localStorage.setItem(cacheKey, nextType);
        if (active) {
          setBusinessType(nextType);
          setBusinessTypeSyncPending(Boolean(res.syncPending));
        }
      } catch (err) {
        console.warn("Store business type could not be refreshed:", err.message);
      }
    };

    loadSettings();
    return () => {
      active = false;
    };
  }, [user, loading]);

  const updateBusinessType = async (value) => {
    const nextType = normalizeBusinessType(value);
    if (nextType !== value) throw new Error("Select a supported business type");
    const storeId = user?.storeId || localStorage.getItem("storeId");
    if (!storeId) throw new Error("A store is required to change its business type");

    const result = await api("/api/settings/business-type", "PUT", {
      businessType: nextType,
    });
    const persistedType = normalizeBusinessType(result.businessType);
    const cacheKey = businessTypeCacheKey(
      user.adminId || user.id,
      storeId,
    );
    localStorage.setItem(cacheKey, persistedType);
    setBusinessType(persistedType);
    setBusinessTypeSyncPending(Boolean(result.syncPending));
    return result;
  };

  return (
    <BusinessContext.Provider
      value={{ businessType, updateBusinessType, businessTypeSyncPending }}
    >
      {children}
    </BusinessContext.Provider>
  );
};

export const useBusiness = () => useContext(BusinessContext);