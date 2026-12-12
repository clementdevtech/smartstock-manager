import { useContext } from "react";
import { Navigate } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";

export default function SuperAdminRoute({ children }) {
  const { user, loading } = useContext(AuthContext);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <span className="text-gray-500">Checking permissions...</span>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;
  if (!user.isSuperAdmin) {
    return <Navigate to={["admin", "superadmin"].includes(user.role) ? "/dashboard" : "/pos"} replace />;
  }

  return children;
}
