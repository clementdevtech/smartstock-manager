import React, { Suspense, lazy, useContext, useEffect } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import BrandMark from "./components/BrandMark";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import AdminRoute from "./components/AdminRoute";
import SuperAdminRoute from "./components/SuperAdminRoute";
import OnboardingGuide from "./components/OnboardingGuide";
import MobileAppPrompt from "./components/MobileAppPrompt";
import AndroidAppUpdatePrompt from "./components/AndroidAppUpdatePrompt";
import StoreDatabaseSetupGate from "./components/StoreDatabaseSetupGate";
import { AuthProvider, AuthContext } from "./context/AuthContext";
import { ToastProvider } from "@/components/ui/toast";
import { Toaster } from "./components/ui/toaster";
import { BusinessProvider } from "./context/BusinessContext";
import { pageGuides } from "./lib/pageGuides";
import { api } from "./utils/api";
import { getStaffHomePath } from "./config/staffAccess";

/* ⚡ Lazy-loaded pages */
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Inventory = lazy(() => import("./pages/Inventory"));
const Sales = lazy(() => import("./pages/Sales"));
const POS = lazy(() => import("./pages/POS"));
const Reports = lazy(() => import("./pages/Reports"));
const Backup = lazy(() => import("./pages/Backup"));
const Settings = lazy(() => import("./pages/Settings"));
const Operations = lazy(() => import("./pages/Operations"));
const Customers = lazy(() => import("./pages/Customers"));
const Payments = lazy(() => import("./pages/Payments"));
const SuperAdmin = lazy(() => import("./pages/SuperAdmin"));
const Activity = lazy(() => import("./pages/Activity"));
const Resources = lazy(() => import("./pages/Resources"));
const AccountingSetup = lazy(() => import("./pages/AccountingSetup"));
const StockCounts = lazy(() => import("./pages/StockCounts"));
const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));

/* 🔓 Password reset pages */
const ForgotPassword = lazy(() => import("./pages/forgot-password"));
const VerifyResetCode = lazy(() => import("./pages/verify"));
const ResetPassword = lazy(() => import("./pages/change-password"));

/* 🌀 Loading screen */
function LoadingBlock({ className = "" }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-xl bg-slate-200 motion-reduce:animate-none dark:bg-slate-800 ${className}`}
    />
  );
}

function LoadingScreen({ authPage = false }) {
  if (authPage) {
    return (
      <div
        role="status"
        aria-label="Loading sign-in page"
        aria-busy="true"
        className="grid min-h-[calc(100vh-4rem)] overflow-hidden rounded-3xl bg-white shadow-xl ring-1 ring-slate-200 dark:bg-slate-950 dark:ring-slate-800 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"
      >
        <div className="flex min-h-64 flex-col justify-between bg-slate-950 p-7 sm:p-10">
          <div className="flex items-center gap-3">
            <BrandMark alt="" className="h-11 w-11" />
            <span className="text-sm font-bold text-white">SmartStock</span>
          </div>
          <div className="max-w-lg space-y-4 py-8">
            <LoadingBlock className="h-6 w-40 rounded-full bg-slate-700" />
            <LoadingBlock className="h-10 w-4/5 bg-slate-700" />
            <LoadingBlock className="h-4 w-full bg-slate-700" />
            <LoadingBlock className="h-4 w-3/4 bg-slate-700" />
          </div>
          <LoadingBlock className="h-3 w-56 bg-slate-700" />
        </div>
        <div className="flex items-center justify-center p-5 sm:p-8">
          <div className="w-full max-w-md space-y-5 rounded-3xl border border-slate-200 p-6 dark:border-slate-800 sm:p-8">
            <LoadingBlock className="mx-auto h-8 w-40" />
            <LoadingBlock className="mx-auto h-4 w-56 max-w-full" />
            <LoadingBlock className="h-12 w-full" />
            <LoadingBlock className="h-12 w-full" />
            <LoadingBlock className="h-12 w-full" />
            <p className="text-center text-sm text-slate-500 dark:text-slate-400">
              Loading sign-in page…
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div role="status" aria-label="Loading workspace" aria-busy="true" className="space-y-6">
      <div className="flex items-center gap-3">
        <BrandMark alt="" className="h-10 w-10" />
        <span className="text-sm font-semibold">SmartStock</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <LoadingBlock className="h-7 w-48 max-w-full" />
          <LoadingBlock className="h-4 w-72 max-w-full" />
        </div>
        <LoadingBlock className="h-10 w-32" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <LoadingBlock className="h-4 w-28" />
            <LoadingBlock className="h-8 w-36 max-w-full" />
            <LoadingBlock className="h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(18rem,1fr)]">
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <LoadingBlock className="h-5 w-40" />
          <LoadingBlock className="h-64 w-full" />
        </div>
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <LoadingBlock className="h-5 w-36" />
          {Array.from({ length: 4 }, (_, index) => (
            <LoadingBlock key={index} className="h-12 w-full" />
          ))}
        </div>
      </div>
      <p className="text-center text-sm text-slate-500 dark:text-slate-400">
        Loading your workspace…
      </p>
    </div>
  );
}

function AppContent() {
  const { user, loading, logoutUser, offlineScannerOnly } = useContext(AuthContext);
  const location = useLocation();
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(
    () => localStorage.getItem("sidebarCollapsed") === "true"
  );

  const currentPath = location.pathname;
  const authPages = [
    "/login",
    "/register",
    "/forgot-password",
    "/verify-reset-code",
    "/reset-password",
  ];

  const hideLayout = offlineScannerOnly || authPages.some((path) =>
    currentPath.startsWith(path)
  );
  const guide = hideLayout
    ? null
    : Object.values(pageGuides).find((item) => {
        const routePath = `/${item.pageKey}`;
        return currentPath === routePath || currentPath.startsWith(`${routePath}/`);
      });

  useEffect(() => {
    if (offlineScannerOnly || !user?.id || !user?.storeId) return undefined;
    const surface = currentPath.startsWith("/pos")
      ? "point-of-sale"
      : currentPath.startsWith("/inventory")
        ? "inventory"
        : currentPath.startsWith("/sales")
          ? "sales"
          : currentPath.startsWith("/customers")
            ? "customers"
            : currentPath.startsWith("/settings")
              ? "settings"
              : currentPath.startsWith("/dashboard")
                ? "dashboard"
                : "other";
    const sendHeartbeat = () => {
      api("/api/activity/heartbeat", "POST", { surface }).catch((error) => {
        console.warn("Platform activity sync unavailable:", error.message);
      });
    };

    sendHeartbeat();
    const timer = window.setInterval(sendHeartbeat, 30_000);
    return () => window.clearInterval(timer);
  }, [user?.id, user?.storeId, currentPath, offlineScannerOnly]);

  const isSuperAdmin = user?.role?.toLowerCase() === "superadmin";
  const isEmployee = ["employee", "user"].includes(user?.role?.toLowerCase());

  useEffect(() => {
    localStorage.setItem("sidebarCollapsed", String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  return (
    <div className="min-h-screen min-w-0 bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {!hideLayout && (
        <Navbar
          collapsed={sidebarCollapsed}
          onCollapsedChange={setSidebarCollapsed}
        />
      )}

      <div className={`${hideLayout ? "" : "app-shell-content"} flex min-h-screen min-w-0 flex-col ${hideLayout ? "" : sidebarCollapsed ? "lg:pl-20" : "lg:pl-72"}`}>
        {!hideLayout && !isEmployee && (
          <header className="hidden border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90 lg:sticky lg:top-0 lg:z-30 lg:block">
            <div className="mx-auto flex min-h-16 w-full max-w-[1600px] items-center justify-between gap-4 px-4 py-2 sm:px-6 lg:px-8">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                  {isSuperAdmin ? "Platform console" : "Store workspace"}
                </p>
                <p className="truncate text-sm font-semibold">
                  {user?.storeName || user?.email || "Business operations"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span
                  className={`hidden rounded-full px-3 py-1.5 text-xs font-semibold sm:inline-flex ${
                    isSuperAdmin
                      ? "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200"
                      : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                  }`}
                >
                  {isSuperAdmin ? "Superadmin" : user?.role || "User"}
                </span>
                <span className="hidden max-w-48 truncate text-sm text-slate-500 dark:text-slate-400 md:block">
                  {user?.email}
                </span>
              </div>
            </div>
          </header>
        )}

        <main
          className={`app-main min-w-0 w-full flex-1 ${
            hideLayout
              ? "p-4 md:p-6 lg:p-8"
              : "mx-auto max-w-[1600px] px-3 py-4 sm:px-6 sm:py-6 lg:px-8"
          }`}
        >
          {loading ? (
            <LoadingScreen authPage={hideLayout} />
          ) : (
            <Suspense fallback={<LoadingScreen authPage={hideLayout} />}>
              {guide && (
                <OnboardingGuide
                  key={guide.pageKey}
                  pageKey={guide.pageKey}
                  steps={guide.steps}
                  nextPage={guide.nextPage}
                  nextPageLabel={guide.nextPageLabel}
                  title={guide.title}
                />
              )}

              <Routes key={user?.storeId || "unscoped"}>
              <Route
                path="/"
                element={
                  !user
                    ? <Navigate to="/login" replace />
                    : offlineScannerOnly
                      ? <Navigate to="/inventory" replace />
                    : isSuperAdmin
                      ? <Navigate to="/super-admin" replace />
                      : user.role?.toLowerCase() === "admin"
                        ? <Navigate to="/dashboard" replace />
                        : <Navigate to={getStaffHomePath(user)} replace />
                }
              />

            {/* 🧾 POS — All authenticated users */}
            <Route
              path="/pos"
              element={
                <AdminRoute permission="pos">
                  <POS />
                </AdminRoute>
              }
            />

            {/* 🧑‍💼 ADMIN DASHBOARD */}
            <Route
              path="/dashboard"
              element={
                <AdminRoute permission="dashboard">
                  <Dashboard />
                </AdminRoute>
              }
            />

            {/* 🔐 ADMIN-ONLY PAGES */}
            <Route
              path="/inventory"
              element={
                <AdminRoute permission="inventory">
                  <Inventory />
                </AdminRoute>
              }
            />

            <Route
              path="/sales"
              element={
                <AdminRoute permission="sales">
                  <Sales />
                </AdminRoute>
              }
            />

            <Route
              path="/reports"
              element={
                <AdminRoute permission="reports">
                  <Reports />
                </AdminRoute>
              }
            />

            <Route
              path="/resource-centre"
              element={
                <AdminRoute permission="resources">
                  <Resources />
                </AdminRoute>
              }
            />

            <Route
              path="/accounting-setup"
              element={
                <AdminRoute>
                  <AccountingSetup />
                </AdminRoute>
              }
            />

            <Route
              path="/stock-counts"
              element={
                <AdminRoute>
                  <StockCounts />
                </AdminRoute>
              }
            />

            <Route
              path="/backup"
              element={
                <AdminRoute>
                  <Backup />
                </AdminRoute>
              }
            />

            <Route
              path="/settings"
              element={
                <AdminRoute>
                  <Settings />
                </AdminRoute>
              }
            />

            <Route
              path="/operations"
              element={
                <AdminRoute permission="operations">
                  <Operations />
                </AdminRoute>
              }
            />

            <Route
              path="/payments"
              element={
                <AdminRoute permission="payments">
                  <Payments />
                </AdminRoute>
              }
            />

            <Route
              path="/customers"
              element={
                <AdminRoute permission="customers">
                  <Customers />
                </AdminRoute>
              }
            />

            <Route
              path="/super-admin/*"
              element={
                <SuperAdminRoute>
                  <SuperAdmin />
                </SuperAdminRoute>
              }
            />

            <Route
              path="/activity"
              element={
                <AdminRoute permission="activity">
                  <Activity />
                </AdminRoute>
              }
            />

            {/* 🔓 PUBLIC AUTH */}
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />

            {/* 🔑 PASSWORD RESET */}
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/verify-reset-code" element={<VerifyResetCode />} />
            <Route path="/reset-password/:token" element={<ResetPassword />} />

              <Route
                path="*"
                element={
                  !user
                    ? <Navigate to="/login" replace />
                    : offlineScannerOnly
                      ? <Navigate to="/inventory" replace />
                    : isSuperAdmin
                      ? <Navigate to="/super-admin" replace />
                      : user.role?.toLowerCase() === "admin"
                        ? <Navigate to="/dashboard" replace />
                        : <Navigate to={getStaffHomePath(user)} replace />
                }
              />
              </Routes>
            </Suspense>
          )}
        </main>

        {!hideLayout && <Footer />}
      </div>
      <MobileAppPrompt user={user} />
      <AndroidAppUpdatePrompt />
      <StoreDatabaseSetupGate
        enabled={
          !loading &&
          Boolean(user) &&
          !isSuperAdmin &&
          !hideLayout
        }
        onSignOut={logoutUser}
        user={user}
      />
    </div>
  );
}

/* 🔐 AuthProvider wrapped ONCE */
export default function App() {
  return (
    <AuthProvider>
      <BusinessProvider>
        <ToastProvider>
          <AppContent />
          <Toaster />
        </ToastProvider>
      </BusinessProvider>
    </AuthProvider>
  );
}