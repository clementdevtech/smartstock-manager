import { createContext, useCallback, useEffect, useState } from "react";
import {
  api,
  API_MODE_KEY,
  clearAuthTokens,
  getAuthToken,
  OFFLINE_SCANNER_ONLY_KEY,
  OFFLINE_TOKEN_KEY,
  saveAuthToken,
} from "../utils/api";
import {
  clearOfflineScannerGrant,
  loadOfflineScannerGrant,
  saveOfflineScannerGrant,
} from "../services/scanner/offlineScannerSession";

export const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  /**
   * 🔥 Restore user immediately from localStorage
   * prevents redirect flicker / POS auto-load
   */
  const [user, setUser] = useState(() => {
    try {
      const savedUser = localStorage.getItem("user");
      return savedUser ? JSON.parse(savedUser) : null;
    } catch {
      return null;
    }
  });

  const [loading, setLoading] = useState(true);
  const [offlineScannerOnly, setOfflineScannerOnly] = useState(false);
  const [offlineGrantAvailable, setOfflineGrantAvailable] = useState(false);

  /**
   * 🔁 Restore authentication on app load
   */
  useEffect(() => {
    const restoreAuth = async () => {
      try {
        const grant = await loadOfflineScannerGrant();
        setOfflineGrantAvailable(Boolean(grant));
        if (localStorage.getItem(OFFLINE_SCANNER_ONLY_KEY) === "true" && grant) {
          setUser(grant.user);
          setOfflineScannerOnly(true);
          localStorage.removeItem("user");
          setLoading(false);
          return;
        }
        localStorage.removeItem(OFFLINE_SCANNER_ONLY_KEY);
      } catch (grantError) {
        console.error("Offline scanner grant could not be restored:", grantError);
        localStorage.removeItem(OFFLINE_SCANNER_ONLY_KEY);
      }

      let token;
      try {
        token = await getAuthToken();
      } catch (tokenError) {
        console.error("Stored authentication credentials could not be read:", tokenError);
        localStorage.removeItem("user");
        setUser(null);
        setLoading(false);
        return;
      }

      if (!token) {
        setUser(null);
        localStorage.removeItem("user");
        setLoading(false);
        return;
      }

      try {
        const res = await api("/api/auth/me", "GET");

        setUser(res);

        /* ⭐ Persist user */
        localStorage.setItem("user", JSON.stringify(res));

        /* ⭐ SAVE STORE ID */
        if (res.storeId) {
          localStorage.setItem("storeId", res.storeId);
        }

      } catch (err) {
        console.error("Auth restore failed:", err);

        localStorage.removeItem("user");
        localStorage.removeItem("storeId");
        localStorage.removeItem(OFFLINE_TOKEN_KEY);
        localStorage.removeItem(API_MODE_KEY);

        if (err.status === 401 || err.status === 403) {
          await clearAuthTokens();
        }
        setUser(null);
        try {
          setOfflineGrantAvailable(Boolean(await loadOfflineScannerGrant()));
        } catch (grantError) {
          console.error("Offline scanner grant could not be read:", grantError);
          setOfflineGrantAvailable(false);
        }
      } finally {
        setLoading(false);
      }
    };

    restoreAuth();
  }, []);

  /**
   * ✅ Login handler
   */
  const loginUser = (userData, { offlineGrantAvailable: grantAvailable = false } = {}) => {
    setUser(userData);
    setOfflineScannerOnly(false);
    setOfflineGrantAvailable(grantAvailable);
    localStorage.removeItem(OFFLINE_SCANNER_ONLY_KEY);

    localStorage.setItem("user", JSON.stringify(userData));

    /* ⭐ SAVE STORE */
    if (userData.storeId) {
      localStorage.setItem("storeId", userData.storeId);
    }
  };

  const switchStore = useCallback(async (storeId) => {
    const result = await api("/api/auth/select-store", "POST", { storeId });
    await saveAuthToken(result.token, !sessionStorage.getItem("token"));
    const grantAvailable = await saveOfflineScannerGrant(result.user);
    localStorage.setItem("user", JSON.stringify(result.user));
    localStorage.setItem("storeId", result.user.storeId);
    setUser(result.user);
    setOfflineGrantAvailable(grantAvailable);
    return result.user;
  }, []);

  const enterOfflineScanner = useCallback(async () => {
    const grant = await loadOfflineScannerGrant();
    if (!grant) {
      setOfflineGrantAvailable(false);
      throw new Error("The offline scanner grant is missing or has expired. Connect and sign in again.");
    }
    localStorage.setItem(OFFLINE_SCANNER_ONLY_KEY, "true");
    localStorage.removeItem("user");
    setUser(grant.user);
    localStorage.setItem("storeId", grant.user.storeId);
    setOfflineScannerOnly(true);
    setOfflineGrantAvailable(true);
  }, []);

  /**
   * 🚪 Logout handler
   */
  const logoutUser = () => {
    localStorage.removeItem("user");
    localStorage.removeItem("storeId");
    localStorage.removeItem(API_MODE_KEY);
    localStorage.removeItem(OFFLINE_SCANNER_ONLY_KEY);

    void clearAuthTokens().catch((error) => {
      console.error("Stored authentication credentials could not be cleared:", error);
    });
    void clearOfflineScannerGrant().catch((error) => {
      console.error("Offline scanner grant could not be cleared:", error);
    });
    setUser(null);
    setOfflineScannerOnly(false);
    setOfflineGrantAvailable(false);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        offlineScannerOnly,
        offlineGrantAvailable,
        isAuthenticated: !!user,
        loginUser,
        switchStore,
        enterOfflineScanner,
        logoutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};