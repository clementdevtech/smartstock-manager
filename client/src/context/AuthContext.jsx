import { createContext, useCallback, useEffect, useState } from "react";
import { api, API_MODE_KEY, OFFLINE_TOKEN_KEY } from "../utils/api";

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

  /**
   * 🔐 Get token from either storage
   */
  const getToken = () =>
    localStorage.getItem("token") || sessionStorage.getItem("token");

  /**
   * 🔁 Restore authentication on app load
   */
  useEffect(() => {
    const restoreAuth = async () => {
      const token = getToken();

      if (!token) {
        setUser(null);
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

        localStorage.removeItem("token");
        localStorage.removeItem("user");
        localStorage.removeItem("storeId");
        sessionStorage.removeItem("token");
        localStorage.removeItem(OFFLINE_TOKEN_KEY);
        localStorage.removeItem(API_MODE_KEY);

        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    restoreAuth();
  }, []);

  /**
   * ✅ Login handler
   */
  const loginUser = (userData) => {
    setUser(userData);

    localStorage.setItem("user", JSON.stringify(userData));

    /* ⭐ SAVE STORE */
    if (userData.storeId) {
      localStorage.setItem("storeId", userData.storeId);
    }
  };

  const switchStore = useCallback(async (storeId) => {
    const result = await api("/api/auth/select-store", "POST", { storeId });
    const tokenStorage = localStorage.getItem("token") ? localStorage : sessionStorage;
    tokenStorage.setItem("token", result.token);
    localStorage.setItem("user", JSON.stringify(result.user));
    localStorage.setItem("storeId", result.user.storeId);
    setUser(result.user);
    return result.user;
  }, []);

  /**
   * 🚪 Logout handler
   */
  const logoutUser = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    localStorage.removeItem("storeId");
    sessionStorage.removeItem("token");
    localStorage.removeItem(OFFLINE_TOKEN_KEY);
    localStorage.removeItem(API_MODE_KEY);

    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthenticated: !!user,
        loginUser,
        switchStore,
        logoutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};