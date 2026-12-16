import { useContext } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";

export default function AdminRoute({ children, permission }) {
  const { user, loading, offlineScannerOnly } = useContext(AuthContext);
  const location = useLocation();

  // Wait until auth state is restored
  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <span className="text-gray-500">Checking permissions...</span>
      </div>
    );
  }

  // Not logged in
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (offlineScannerOnly && !["/inventory", "/pos"].includes(location.pathname)) {
    return <Navigate to="/inventory" replace />;
  }

  const role = user.role?.toLowerCase();
  const permissions = Array.isArray(user.permissions) ? user.permissions : [];
  const isLegacyPosUser = role === "user" && permissions.length === 0 && permission === "pos";
  const allowed =
    role === "admin" ||
    (role === "superadmin" && permission === "activity") ||
    isLegacyPosUser ||
    (permission && permissions.includes(permission));

  if (!allowed) {
    return (
      <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
        Your account does not have permission to view this page.
      </div>
    );
  }

  return children;
}
