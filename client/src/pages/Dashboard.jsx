import { useContext, useState } from "react";
import { ArrowUpRight, BarChart3, Package, ShoppingCart } from "lucide-react";
import { Link } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import UserManagement from "../components/admin/UserManagement";
import EmployeeDirectory from "../components/admin/EmployeeDirectory";
import LowStockPanel from "../components/admin/LowStockPanel";
import SalesTargetPanel from "../components/admin/SalesTargetPanel";
import TargetProgressPanel from "../components/admin/TargetProgressPanel";
import AdminAnalytics from "../components/admin/AdminAnalytics";
import ActivityFeed from "../components/admin/ActivityFeed";
import EmployeeBiometricPolicy from "../components/admin/EmployeeBiometricPolicy";

const quickActions = [
  {
    title: "Start a sale",
    description: "Open the checkout and serve your next customer.",
    path: "/pos",
    icon: ShoppingCart,
  },
  {
    title: "Manage inventory",
    description: "Review products, quantities, and stock levels.",
    path: "/inventory",
    icon: Package,
  },
  {
    title: "Review sales",
    description: "Find transactions and check sales activity.",
    path: "/sales",
    icon: BarChart3,
  },
];

export default function Dashboard() {
  const { user } = useContext(AuthContext);
  const [targetProgressRefreshKey, setTargetProgressRefreshKey] = useState(0);
  const role = user?.role?.toLowerCase();
  const permissions = new Set(Array.isArray(user?.permissions) ? user.permissions : []);
  const isAdmin = role === "admin";
  const canManageEmployeeBiometrics = ["admin", "store_manager"].includes(role);
  const canAccess = (permission) =>
    isAdmin ||
    permissions.has(permission) ||
    (role === "user" && permissions.size === 0 && permission === "pos");
  const visibleQuickActions = quickActions.filter(({ path }) => {
    const permission = path.slice(1);
    return canAccess(permission);
  });

  return (
    <div className="space-y-7">
      <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 px-6 py-7 text-white shadow-lg sm:px-8 sm:py-9">
        <div className="absolute -right-10 -top-20 h-64 w-64 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="relative flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-300">
              Store overview
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              Your business, at a glance
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-300">
              Keep sales moving, stock in control, and your team on track from one workspace.
            </p>
          </div>
          {canAccess("pos") && (
            <Link
              to="/pos"
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-300 focus:ring-offset-2 focus:ring-offset-slate-900"
            >
              <ShoppingCart size={18} />
              Open point of sale
            </Link>
          )}
        </div>
      </header>

      <AdminAnalytics key={user?.storeId} storeId={user?.storeId} />

      <section aria-labelledby="quick-actions-title" className="space-y-3">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 id="quick-actions-title" className="text-lg font-bold tracking-tight">
              Quick actions
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Jump straight to common store tasks.
            </p>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {visibleQuickActions.map(({ title, description, path, icon: Icon }) => (
            <Link
              key={path}
              to={path}
              className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-800"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  <Icon size={20} />
                </span>
                <ArrowUpRight
                  size={18}
                  className="text-slate-400 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-emerald-600"
                />
              </div>
              <h3 className="mt-4 font-semibold">{title}</h3>
              <p className="mt-1 text-sm leading-5 text-slate-500 dark:text-slate-400">
                {description}
              </p>
            </Link>
          ))}
        </div>
      </section>

      <section
        aria-label="Store activity"
        className={isAdmin ? "grid gap-5 xl:grid-cols-2" : "grid gap-5"}
      >
        <LowStockPanel />
        {isAdmin && (
          <SalesTargetPanel
            onTargetGenerated={() =>
              setTargetProgressRefreshKey((key) => key + 1)
            }
          />
        )}
      </section>

      <section aria-label="Sales target progress">
        <TargetProgressPanel refreshKey={targetProgressRefreshKey} />
      </section>

      {canAccess("activity") && <ActivityFeed limit={8} />}

      {isAdmin && (
        <section
          id="team"
          aria-labelledby="team-management-title"
          className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-300">
              Store access
            </p>
            <h2 id="team-management-title" className="mt-1 text-xl font-bold tracking-tight">
              Team management
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Create and manage employee and store-manager accounts for this store.
            </p>
          </div>
          <UserManagement />
        </section>
      )}

      {isAdmin && (
        <section
          aria-labelledby="employee-directory-title"
          className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-300">
              Store personnel
            </p>
            <h2 id="employee-directory-title" className="mt-1 text-xl font-bold tracking-tight">
              Employee records
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Removed employee records remain recoverable by a Super Admin for 30 days.
            </p>
          </div>
          <EmployeeDirectory />
        </section>
      )}

      {canManageEmployeeBiometrics && (
        <section
          aria-labelledby="employee-biometric-policy-title"
          className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-300">
              Sign-in security
            </p>
            <h2 id="employee-biometric-policy-title" className="mt-1 text-xl font-bold tracking-tight">
              Employee fingerprint sign-in
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Set the store default and allow or block biometric quick sign-in for individual employees.
            </p>
          </div>
          <EmployeeBiometricPolicy />
        </section>
      )}
    </div>
  );
}
