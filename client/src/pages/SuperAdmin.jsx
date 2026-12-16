import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  BarChart3,
  Check,
  Copy,
  CreditCard,
  Database,
  KeyRound,
  PieChart as PieChartIcon,
  PanelsTopLeft,
  RefreshCw,
  Shield,
  Store,
  Trash2,
  UserPlus,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../utils/api";
import ActivityFeed from "../components/admin/ActivityFeed";
import PaginationControls from "../components/PaginationControls";
import AuthExperienceSettings from "../components/admin/AuthExperienceSettings";
import DeletedStaffRecovery from "../components/admin/DeletedStaffRecovery";
import DeletedAdminRecovery from "../components/admin/DeletedAdminRecovery";

const CHART_COLORS = ["#7c3aed", "#a78bfa", "#34d399", "#059669", "#f59e0b", "#0ea5e9"];
const ADMIN_PAGE_SIZE = 10;
const PRODUCT_KEY_PAGE_SIZE = 8;

const initialAdmin = {
  storeName: "",
  storeLocation: "",
  email: "",
  phone: "",
  password: "",
};

const platformProviderFields = {
  mpesa: ["consumerKey", "consumerSecret", "shortcode", "passkey", "callbackUrl"],
  stripe: ["secretKey", "webhookSecret", "successUrl", "cancelUrl"],
  paystack: ["secretKey", "callbackUrl"],
  pesapal: ["consumerKey", "consumerSecret", "ipnId", "callbackUrl"],
};

const platformFieldLabels = {
  consumerKey: "Consumer key",
  consumerSecret: "Consumer secret",
  shortcode: "Business shortcode",
  passkey: "STK passkey",
  callbackUrl: "Public callback URL",
  secretKey: "Secret key",
  webhookSecret: "Webhook signing secret",
  successUrl: "Success URL",
  cancelUrl: "Cancel URL",
  ipnId: "IPN ID",
};

const platformProviderLabels = {
  mpesa: "M-Pesa",
  stripe: "Stripe",
  paystack: "Paystack",
  pesapal: "Pesapal",
};

export default function SuperAdmin() {
  const navigate = useNavigate();
  const location = useLocation();
  const requestedSection = location.pathname.replace(/^\/super-admin\/?/, "").split("/")[0];
  const validSections = ["overview", "admins", "databases", "keys", "payments", "activity", "branding", "recovery"];
  const activeSection = validSections.includes(requestedSection) ? requestedSection : "overview";
  const goToSection = (section) =>
    navigate(section === "overview" ? "/super-admin" : `/super-admin/${section}`);
  const [productKey, setProductKey] = useState("");
  const [createdAdmin, setCreatedAdmin] = useState(null);
  const [adminForm, setAdminForm] = useState(initialAdmin);
  const [error, setError] = useState("");
  const [generatingKey, setGeneratingKey] = useState(false);
  const [creatingAdmin, setCreatingAdmin] = useState(false);
  const [platformStatus, setPlatformStatus] = useState(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [platformIntegrations, setPlatformIntegrations] = useState([]);
  const [platformDrafts, setPlatformDrafts] = useState({});
  const [savingPlatformProvider, setSavingPlatformProvider] = useState("");
  const [integrationError, setIntegrationError] = useState("");
  const [selectedPlatformProvider, setSelectedPlatformProvider] = useState("mpesa");
  const [adminDatabaseConfigs, setAdminDatabaseConfigs] = useState([]);
  const [adminDatabaseDrafts, setAdminDatabaseDrafts] = useState({});
  const [adminDatabaseCaFiles, setAdminDatabaseCaFiles] = useState({});
  const [loadingAdminDatabases, setLoadingAdminDatabases] = useState(false);
  const [savingAdminDatabase, setSavingAdminDatabase] = useState("");
  const [storeDatabaseCaFiles, setStoreDatabaseCaFiles] = useState({});
  const [deletingDatabaseProfile, setDeletingDatabaseProfile] = useState("");
  const [storeDatabaseConfigs, setStoreDatabaseConfigs] = useState([]);
  const [storeDatabaseDrafts, setStoreDatabaseDrafts] = useState({});
  const [loadingStoreDatabases, setLoadingStoreDatabases] = useState(false);
  const [savingStoreDatabase, setSavingStoreDatabase] = useState("");
  const [storeDatabaseError, setStoreDatabaseError] = useState("");
  const [productKeys, setProductKeys] = useState([]);
  const [productKeyPage, setProductKeyPage] = useState(1);
  const [productKeyPageCount, setProductKeyPageCount] = useState(1);
  const [productKeyTotal, setProductKeyTotal] = useState(0);
  const [productKeyStatus, setProductKeyStatus] = useState("all");
  const [loadingProductKeys, setLoadingProductKeys] = useState(false);
  const [productKeyError, setProductKeyError] = useState("");
  const [copyError, setCopyError] = useState("");
  const [copiedKey, setCopiedKey] = useState("");
  const [adminPage, setAdminPage] = useState(1);
  const [analyticsCurrency, setAnalyticsCurrency] = useState("");
  const [deletingAdminId, setDeletingAdminId] = useState("");
  const [adminActionError, setAdminActionError] = useState("");
  const [adminActionNotice, setAdminActionNotice] = useState("");

  const refreshProductKeys = useCallback(async (page = productKeyPage, status = productKeyStatus) => {
    setLoadingProductKeys(true);
    setProductKeyError("");
    try {
      const result = await api(
        `/api/super-admin/product-keys?page=${page}&pageSize=${PRODUCT_KEY_PAGE_SIZE}&status=${status}`,
        "GET"
      );
      setProductKeys(result.keys || []);
      setProductKeyPage(result.page || 1);
      setProductKeyPageCount(result.pageCount || 1);
      setProductKeyTotal(result.total || 0);
    } catch (err) {
      setProductKeyError(err.message || "Could not load product keys");
    } finally {
      setLoadingProductKeys(false);
    }
  }, [productKeyPage, productKeyStatus]);

  useEffect(() => {
    refreshProductKeys();
  }, [refreshProductKeys]);

  const refreshPlatformStatus = async () => {
    setLoadingStatus(true);
    setStatusError("");
    try {
      setPlatformStatus(await api("/api/super-admin/platform-status", "GET"));
    } catch (err) {
      setStatusError(err.message || "Could not load platform status");
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    refreshPlatformStatus();
  }, []);

  const refreshPlatformIntegrations = async () => {
    setIntegrationError("");
    try {
      const result = await api("/api/super-admin/integrations", "GET");
      setPlatformIntegrations(result.providers || []);
    } catch (err) {
      setIntegrationError(err.message || "Could not load platform credentials status");
    }
  };

  useEffect(() => {
    refreshPlatformIntegrations();
  }, []);

  const refreshStoreDatabaseConfigs = useCallback(async () => {
    setLoadingStoreDatabases(true);
    setStoreDatabaseError("");
    try {
      const result = await api("/api/super-admin/store-databases", "GET");
      setStoreDatabaseConfigs(result.stores || []);
    } catch (err) {
      setStoreDatabaseError(err.message || "Could not load store database configurations");
    } finally {
      setLoadingStoreDatabases(false);
    }
  }, []);

  const refreshAdminDatabaseConfigs = useCallback(async () => {
    setLoadingAdminDatabases(true);
    setStoreDatabaseError("");
    try {
      const result = await api("/api/super-admin/admin-databases", "GET");
      setAdminDatabaseConfigs(result.admins || []);
    } catch (err) {
      setStoreDatabaseError(err.message || "Could not load administrator database profiles");
    } finally {
      setLoadingAdminDatabases(false);
    }
  }, []);

  useEffect(() => {
    refreshStoreDatabaseConfigs();
    refreshAdminDatabaseConfigs();
  }, [refreshAdminDatabaseConfigs, refreshStoreDatabaseConfigs]);

  const savePlatformProvider = async (provider) => {
    setSavingPlatformProvider(provider);
    setIntegrationError("");
    try {
      await api(`/api/super-admin/integrations/${provider}`, "PUT", {
        secrets: platformDrafts[provider] || {},
      });
      await refreshPlatformIntegrations();
      setPlatformDrafts((drafts) => ({ ...drafts, [provider]: {} }));
    } catch (err) {
      setIntegrationError(err.message || "Could not save platform credentials");
    } finally {
      setSavingPlatformProvider("");
    }
  };

  const saveStoreDatabase = async (storeId) => {
    const connectionString = storeDatabaseDrafts[storeId] || "";
    if (!connectionString.trim()) {
      setStoreDatabaseError("Enter the store’s PostgreSQL connection string.");
      return;
    }

    setSavingStoreDatabase(storeId);
    setStoreDatabaseError("");
    try {
      const caFile = storeDatabaseCaFiles[storeId];
      await api(
        `/api/super-admin/stores/${encodeURIComponent(storeId)}/database`,
        "PUT",
        {
          connectionString,
          caCertificate: caFile ? await caFile.text() : undefined,
        }
      );
      setStoreDatabaseDrafts((drafts) => ({ ...drafts, [storeId]: "" }));
      setStoreDatabaseCaFiles((files) => ({ ...files, [storeId]: null }));
      await refreshStoreDatabaseConfigs();
    } catch (err) {
      console.error("Error saving store database:", err.message || err);
      setStoreDatabaseError(err.message || "Could not verify and save this database");
    } finally {
      setSavingStoreDatabase("");
    }
  };

  const saveAdminDatabase = async (adminId) => {
    const connectionString = adminDatabaseDrafts[adminId] || "";
    if (!connectionString.trim()) {
      setStoreDatabaseError("Enter the administrator’s PostgreSQL connection string.");
      return;
    }

    setSavingAdminDatabase(adminId);
    setStoreDatabaseError("");
    try {
      const caFile = adminDatabaseCaFiles[adminId];
      await api(
        `/api/super-admin/admins/${encodeURIComponent(adminId)}/database`,
        "PUT",
        {
          connectionString,
          caCertificate: caFile ? await caFile.text() : undefined,
        },
      );
      setAdminDatabaseDrafts((drafts) => ({ ...drafts, [adminId]: "" }));
      setAdminDatabaseCaFiles((files) => ({ ...files, [adminId]: null }));
      await Promise.all([refreshAdminDatabaseConfigs(), refreshStoreDatabaseConfigs()]);
    } catch (err) {
      setStoreDatabaseError(err.message || "Could not verify and save this administrator database");
    } finally {
      setSavingAdminDatabase("");
    }
  };

  const deleteAdminDatabase = async (admin) => {
    if (!window.confirm(
      `Remove the shared database profile for ${admin.adminEmail || admin.adminName}? Store data will remain in PostgreSQL, but this app will stop routing to it.`,
    )) {
      return;
    }

    const profileKey = `admin:${admin.adminId}`;
    setDeletingDatabaseProfile(profileKey);
    setStoreDatabaseError("");
    try {
      await api(
        `/api/super-admin/admins/${encodeURIComponent(admin.adminId)}/database`,
        "DELETE",
      );
      await Promise.all([refreshAdminDatabaseConfigs(), refreshStoreDatabaseConfigs()]);
    } catch (err) {
      setStoreDatabaseError(err.message || "Could not remove the administrator database profile");
    } finally {
      setDeletingDatabaseProfile("");
    }
  };

  const deleteStoreDatabase = async (store) => {
    if (!window.confirm(
      `Remove the database profile for ${store.storeName || "this store"}? This does not delete database data.`,
    )) {
      return;
    }

    const profileKey = `store:${store.storeId}`;
    setDeletingDatabaseProfile(profileKey);
    setStoreDatabaseError("");
    try {
      await api(
        `/api/super-admin/stores/${encodeURIComponent(store.storeId)}/database`,
        "DELETE",
      );
      await refreshStoreDatabaseConfigs();
    } catch (err) {
      setStoreDatabaseError(err.message || "Could not remove the store database profile");
    } finally {
      setDeletingDatabaseProfile("");
    }
  };

  const generateKey = async () => {
    setError("");
    setCopyError("");
    setProductKey("");
    setGeneratingKey(true);
    try {
      const result = await api("/api/super-admin/product-keys", "POST", {});
      setProductKey(result.productKey);
      goToSection("keys");
      setProductKeyStatus("all");
      await refreshProductKeys(1, "all");
    } catch (err) {
      setError(err.message || "Could not generate product key");
    } finally {
      setGeneratingKey(false);
    }
  };

  const createAdmin = async (event) => {
    event.preventDefault();
    setError("");
    setCreatedAdmin(null);
    setCreatingAdmin(true);
    try {
      const result = await api("/api/super-admin/admins", "POST", adminForm);
      setCreatedAdmin(result);
      setAdminForm(initialAdmin);
      goToSection("admins");
      setProductKeyStatus("all");
      setAdminPage(1);
      await refreshProductKeys(1, "all");
      await refreshPlatformStatus();
    } catch (err) {
      setError(err.message || "Could not create administrator");
    } finally {
      setCreatingAdmin(false);
    }
  };

  const deleteAdminAccount = async (admin) => {
    if (!window.confirm(
      `Remove ${admin.name || admin.email}'s admin access? Their stores and business data will be retained. A Super Admin can restore the account for 30 days; after that, its login details will be anonymized.`,
    )) return;

    setDeletingAdminId(String(admin.adminId));
    setAdminActionError("");
    setAdminActionNotice("");
    try {
      await api(
        `/api/super-admin/admins/${encodeURIComponent(admin.adminId)}`,
        "DELETE",
      );
      setAdminActionNotice(
        `${admin.name || admin.email} was removed. Their stores and business data remain available.`,
      );
      await refreshPlatformStatus();
    } catch (err) {
      setAdminActionError(err.message || "Could not remove this administrator");
    } finally {
      setDeletingAdminId("");
    }
  };

  const copyProductKey = async (key) => {
    setCopyError("");
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(key);
      } else {
        const temporaryInput = document.createElement("textarea");
        temporaryInput.value = key;
        temporaryInput.setAttribute("readonly", "");
        temporaryInput.style.position = "fixed";
        temporaryInput.style.left = "-9999px";
        document.body.appendChild(temporaryInput);
        let copied = false;
        try {
          temporaryInput.select();
          copied = document.execCommand("copy");
        } finally {
          temporaryInput.remove();
        }
        if (!copied) throw new Error("Clipboard access is unavailable in this window.");
      }
      setCopiedKey(key);
    } catch (err) {
      setCopyError(err.message || "Could not copy product key");
    }
  };

  const adminAccounts = platformStatus?.adminAccounts || [];
  const adminCount = Number(platformStatus?.adminCount || 0);
  const adminPageCount = Math.max(1, Math.ceil(adminAccounts.length / ADMIN_PAGE_SIZE));
  const visibleAdmins = adminAccounts.slice(
    (adminPage - 1) * ADMIN_PAGE_SIZE,
    adminPage * ADMIN_PAGE_SIZE
  );
  const topProducts = (platformStatus?.topProducts || []).map((product) => ({
    ...product,
    units_sold: Number(product.units_sold || 0),
    chartName: String(product.name || "Product").slice(0, 14),
  }));
  const adminStatusData = [
    { name: "Online", value: Number(platformStatus?.onlineAdmins || 0) },
    { name: "Offline", value: Math.max(0, adminCount - Number(platformStatus?.onlineAdmins || 0)) },
  ].filter((entry) => entry.value > 0);
  const platformCurrencies = (platformStatus?.monthSalesByCurrency || []).map((row) => row.currency);
  const chartCurrency = platformCurrencies.includes(analyticsCurrency)
    ? analyticsCurrency
    : platformCurrencies[0] || "";
  const paymentMethodData = (platformStatus?.monthPaymentsByMethod || [])
    .filter((row) => row.currency === chartCurrency)
    .map((row) => ({ name: row.paymentMethod || "other", value: Number(row.collected || 0) }))
    .filter((row) => row.value > 0);

  const fieldClass =
    "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white";

  return (
    <div className="mx-auto min-w-0 max-w-7xl space-y-6">
      <header className="rounded-3xl bg-gradient-to-br from-violet-950 via-slate-950 to-slate-900 px-6 py-7 text-white shadow-lg sm:px-8 sm:py-9">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-violet-200 ring-1 ring-white/15">
            <Shield size={24} />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-violet-300">
              Platform management
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              Superadmin control center
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
              Manage administrator onboarding and product licensing separately from day-to-day store operations.
            </p>
          </div>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      <nav
        className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-4 lg:grid-cols-8"
        aria-label="Control center sections"
        role="tablist"
      >
        {[
          { id: "overview", label: "Overview", icon: BarChart3 },
          { id: "admins", label: "Administrators", icon: UserPlus },
          { id: "databases", label: "Store databases", icon: Database },
          { id: "keys", label: "Product keys", icon: KeyRound },
          { id: "payments", label: "Payment setup", icon: CreditCard },
          { id: "activity", label: "Activity log", icon: Activity },
          { id: "branding", label: "Auth & splash", icon: PanelsTopLeft },
          { id: "recovery", label: "Recovery", icon: Trash2 },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            id={`control-tab-${id}`}
            aria-current={activeSection === id ? "page" : undefined}
            type="button"
            role="tab"
            aria-selected={activeSection === id}
            aria-controls={`control-panel-${id}`}
            onClick={() => goToSection(id)}
            className={`flex min-w-0 items-center justify-center gap-2 rounded-xl px-2 py-3 text-xs font-semibold transition sm:px-3 sm:text-sm ${
              activeSection === id
                ? "bg-violet-700 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <Icon size={17} className="shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </nav>

      <section
        id="control-panel-overview"
        role="tabpanel"
        aria-labelledby="control-tab-overview"
        className={`min-w-0 space-y-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6 ${activeSection === "overview" ? "" : "hidden"}`}
      >
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <Activity className="text-emerald-600" size={21} />
            <div>
              <h2 className="font-bold">Platform activity</h2>
              <p className="text-xs text-slate-500">
                Store presence, monthly sales, and recent audited changes; no device GPS is collected.
              </p>
            </div>
          </div>
          <button type="button" className="btn-secondary" onClick={refreshPlatformStatus} disabled={loadingStatus}>
            {loadingStatus ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        {statusError && <p role="alert" className="text-sm text-rose-700">{statusError}</p>}
        {adminActionError && <p role="alert" className="text-sm text-rose-700">{adminActionError}</p>}
        {adminActionNotice && <p role="status" className="text-sm text-emerald-700">{adminActionNotice}</p>}
        {platformStatus?.salesAnalyticsPartial && (
          <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            Sales analytics could not be loaded for {platformStatus.salesAnalyticsUnavailableStores?.length || 0} store(s). Check those stores&apos; database connections.
          </p>
        )}
        {platformStatus && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-2xl bg-slate-50 p-4 dark:bg-slate-950">
                <p className="text-xs text-slate-500">Stores</p>
                <p className="mt-1 text-2xl font-bold">{platformStatus.storeCount || 0}</p>
              </div>
              <div className="rounded-2xl bg-slate-50 p-4 dark:bg-slate-950">
                <p className="text-xs text-slate-500">Store administrators</p>
                <p className="mt-1 text-2xl font-bold">{adminCount}</p>
              </div>
              <div className="rounded-2xl bg-slate-50 p-4 dark:bg-slate-950">
                <p className="text-xs text-slate-500">Online now</p>
                <p className="mt-1 text-2xl font-bold">{platformStatus.onlineAdmins || 0}</p>
              </div>
              <div className="rounded-2xl bg-slate-50 p-4 dark:bg-slate-950">
                <p className="text-xs text-slate-500">Shared database</p>
                <p className="mt-1 inline-flex items-center gap-2 text-sm font-bold">
                  <Database size={16} />
                  {platformStatus.databaseConnected ? "Connected" : "Offline"}
                </p>
              </div>
            </div>
            <div className="space-y-3">
              <h3 className="text-sm font-bold">Platform sales this month</h3>
              {(platformStatus.monthSalesByCurrency || []).length === 0 ? (
                <p className="text-sm text-slate-500">No sales data available for this month.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {platformStatus.monthSalesByCurrency.map((row) => (
                    <div key={row.currency} className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <p className="text-xs font-semibold uppercase text-slate-500">{row.currency}</p>
                      <p className="mt-2 text-lg font-bold">{Number(row.sales).toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {Number(row.transactions).toLocaleString()} transactions · {Number(row.collected).toLocaleString(undefined, { maximumFractionDigits: 2 })} collected
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="grid min-w-0 gap-4 xl:grid-cols-3">
              <section className="min-w-0 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="mb-3 inline-flex items-center gap-2 text-sm font-bold">
                  <BarChart3 size={17} className="text-violet-600" />
                  Top products · units
                </h3>
                {topProducts.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">No product sales to chart.</p>
                ) : (
                  <div className="h-64 min-w-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={topProducts} margin={{ top: 8, right: 8, bottom: 42, left: -18 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
                        <XAxis dataKey="chartName" angle={-30} textAnchor="end" interval={0} height={55} tick={{ fontSize: 10 }} />
                        <YAxis width={42} tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="units_sold" name="Units sold" fill="#7c3aed" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>

              <section className="min-w-0 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="mb-3 inline-flex items-center gap-2 text-sm font-bold">
                  <PieChartIcon size={17} className="text-violet-600" />
                  Administrator presence
                </h3>
                {adminStatusData.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">No administrator presence data.</p>
                ) : (
                  <div className="h-64 min-w-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={adminStatusData} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="72%" paddingAngle={3}>
                          {adminStatusData.map((entry, index) => (
                            <Cell key={entry.name} fill={index === 0 ? "#7c3aed" : "#cbd5e1"} />
                          ))}
                        </Pie>
                        <Tooltip />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>

              <section className="min-w-0 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-2 text-sm font-bold">
                    <PieChartIcon size={17} className="text-emerald-600" />
                    Collections by method
                  </h3>
                  {platformCurrencies.length > 1 && (
                    <label className="block space-y-1 text-xs font-medium">
                      <span>Chart Currency</span>
                      <select
                        value={chartCurrency}
                        onChange={(event) => setAnalyticsCurrency(event.target.value)}
                        className="max-w-24 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        {platformCurrencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
                      </select>
                    </label>
                  )}
                </div>
                {paymentMethodData.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">No collection data to chart.</p>
                ) : (
                  <div className="h-64 min-w-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={paymentMethodData} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="72%" paddingAngle={3}>
                          {paymentMethodData.map((entry, index) => (
                            <Cell key={entry.name} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(value) => [`${chartCurrency} ${Number(value).toLocaleString()}`, "Collected"]} />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>
            </div>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
              <table className="w-full min-w-[48rem] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950">
                  <tr>
                    <th className="px-4 py-3">Administrator</th>
                    <th className="px-4 py-3">Store</th>
                    <th className="px-4 py-3">Last active</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visibleAdmins.map((admin) => (
                    <tr key={`${admin.adminId}-${admin.storeId || "no-store"}`}>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{admin.name || "Unnamed admin"}</p>
                        <p className="text-xs text-slate-500">{admin.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        {admin.stores?.map((store) => store.storeName).filter(Boolean).join(", ") || "No store"}
                      </td>
                      <td className="px-4 py-3 text-slate-500">
                        {admin.lastSeenAt ? new Date(admin.lastSeenAt).toLocaleString() : "No activity yet"}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                          admin.online
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                            : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        }`}>
                          {admin.online ? "Online" : "Offline"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          aria-label={`Delete administrator ${admin.name || admin.email}`}
                          onClick={() => deleteAdminAccount(admin)}
                          disabled={deletingAdminId === String(admin.adminId)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 size={14} />
                          {deletingAdminId === String(admin.adminId) ? "Removing…" : "Delete admin"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationControls
              page={adminPage}
              pageCount={adminPageCount}
              total={adminAccounts.length}
              onPageChange={setAdminPage}
            />
          </>
        )}
      </section>

      {activeSection === "activity" && (
        <div id="control-panel-activity" role="tabpanel" aria-labelledby="control-tab-activity">
          <ActivityFeed limit={25} showStore />
        </div>
      )}

      {activeSection === "branding" && (
        <div id="control-panel-branding" role="tabpanel" aria-labelledby="control-tab-branding">
          <AuthExperienceSettings />
        </div>
      )}

      {activeSection === "recovery" && (
        <div className="space-y-4">
          <DeletedStaffRecovery />
          <DeletedAdminRecovery />
        </div>
      )}

      <section
        id="control-panel-databases"
        role="tabpanel"
        aria-labelledby="control-tab-databases"
        className={`space-y-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6 ${activeSection === "databases" ? "" : "hidden"}`}
      >
        <div>
          <h2 className="font-bold">Database profiles and credentials</h2>
          <p className="mt-1 text-sm text-slate-500">
            Superadmin-only controls for shared admin and per-store PostgreSQL profiles.
            URLs and CA certificates are verified and encrypted before storage; saved values
            are never returned to the browser. The encryption key remains in the server secret manager.
          </p>
        </div>
        {storeDatabaseError && (
          <p role="alert" className="text-sm text-rose-700">{storeDatabaseError}</p>
        )}
        {loadingStoreDatabases && (
          <p className="text-sm text-slate-500">Loading stores…</p>
        )}
        {loadingAdminDatabases && (
          <p className="text-sm text-slate-500">Loading administrator profiles…</p>
        )}
        <div className="space-y-3">
          <h3 className="text-sm font-bold">Shared administrator profiles</h3>
          {!loadingAdminDatabases && adminDatabaseConfigs.length === 0 && (
            <p className="text-sm text-slate-500">No administrator accounts are provisioned.</p>
          )}
          <div className="grid gap-4 xl:grid-cols-2">
            {adminDatabaseConfigs.map((admin) => (
              <section
                key={admin.adminId}
                className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="font-semibold">{admin.adminName || "Administrator"}</h4>
                    <p className="text-xs text-slate-500">
                      {admin.adminEmail || admin.adminId} · {admin.storeCount} store(s)
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    admin.configured
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                      : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  }`}>
                    {admin.configured ? "Shared profile saved" : "Not configured"}
                  </span>
                </div>
                <label className="block space-y-1 text-sm">
                  <span>PostgreSQL connection string</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={adminDatabaseDrafts[admin.adminId] || ""}
                    onChange={(event) => setAdminDatabaseDrafts((drafts) => ({
                      ...drafts,
                      [admin.adminId]: event.target.value,
                    }))}
                    placeholder={admin.configured ? "Enter a new URL to replace the saved connection" : "postgresql://user:password@host:5432/database"}
                    className={fieldClass}
                  />
                </label>
                <label className="block space-y-1 text-sm">
                  <span>CA certificate (optional)</span>
                  <input
                    type="file"
                    accept=".pem,.crt,.cer"
                    className={fieldClass}
                    onChange={(event) => setAdminDatabaseCaFiles((files) => ({
                      ...files,
                      [admin.adminId]: event.target.files?.[0] || null,
                    }))}
                  />
                </label>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-500">
                    {admin.updatedAt
                      ? `Updated ${new Date(admin.updatedAt).toLocaleString()}`
                      : "TLS certificate verification is required."}
                  </p>
                  <div className="flex gap-2">
                    {admin.configured && (
                      <button
                        type="button"
                        className="rounded-xl border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700 disabled:opacity-50"
                        onClick={() => deleteAdminDatabase(admin)}
                        disabled={deletingDatabaseProfile === `admin:${admin.adminId}`}
                      >
                        {deletingDatabaseProfile === `admin:${admin.adminId}` ? "Removing…" : "Remove"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
                      onClick={() => saveAdminDatabase(admin.adminId)}
                      disabled={savingAdminDatabase === admin.adminId}
                    >
                      {savingAdminDatabase === admin.adminId ? "Verifying…" : "Verify and save"}
                    </button>
                  </div>
                </div>
              </section>
            ))}
          </div>
        </div>
        {!loadingStoreDatabases && storeDatabaseConfigs.length === 0 && (
          <p className="text-sm text-slate-500">No stores are provisioned yet.</p>
        )}
        <div className="grid gap-4 xl:grid-cols-2">
          {storeDatabaseConfigs.map((store) => (
            <section
              key={store.storeId}
              className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{store.storeName || "Unnamed store"}</h3>
                  <p className="text-xs text-slate-500">{store.adminEmail || store.adminId}</p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                  store.configured
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                }`}>
                  {store.adminDatabaseConfigured
                    ? "Shared admin profile active"
                    : store.storeDatabaseConfigured
                      ? "Store profile saved"
                      : "Not configured"}
                </span>
              </div>
              {store.adminDatabaseConfigured ? (
                <p className="text-xs text-slate-500">
                  This store uses its administrator’s shared database profile.
                  {store.storeDatabaseConfigured && " A saved store-specific override is inactive while the shared profile exists."}
                </p>
              ) : (
                <>
                  <label className="block space-y-1 text-sm">
                    <span>PostgreSQL connection string</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={storeDatabaseDrafts[store.storeId] || ""}
                      onChange={(event) => setStoreDatabaseDrafts((drafts) => ({
                        ...drafts,
                        [store.storeId]: event.target.value,
                      }))}
                      placeholder={store.storeDatabaseConfigured ? "Enter a new URL to replace the saved connection" : "postgresql://user:password@host:5432/database"}
                      className={fieldClass}
                    />
                  </label>
                  <label className="block space-y-1 text-sm">
                    <span>CA certificate (optional)</span>
                    <input
                      type="file"
                      accept=".pem,.crt,.cer"
                      className={fieldClass}
                      onChange={(event) => setStoreDatabaseCaFiles((files) => ({
                        ...files,
                        [store.storeId]: event.target.files?.[0] || null,
                      }))}
                    />
                  </label>
                </>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-500">
                  {store.storeDatabaseConfigured
                    ? `Store profile verified ${store.updatedAt ? new Date(store.updatedAt).toLocaleString() : ""}`
                    : store.adminDatabaseConfigured
                      ? `Shared profile updated ${store.adminDatabaseUpdatedAt ? new Date(store.adminDatabaseUpdatedAt).toLocaleString() : ""}`
                      : "TLS certificate verification is required."}
                </p>
                <div className="flex gap-2">
                  {store.storeDatabaseConfigured && (
                    <button
                      type="button"
                      className="rounded-xl border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700 disabled:opacity-50"
                      onClick={() => deleteStoreDatabase(store)}
                      disabled={deletingDatabaseProfile === `store:${store.storeId}`}
                    >
                      {deletingDatabaseProfile === `store:${store.storeId}` ? "Removing…" : "Remove store profile"}
                    </button>
                  )}
                  {!store.adminDatabaseConfigured && (
                    <button
                      type="button"
                      className="rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
                      onClick={() => saveStoreDatabase(store.storeId)}
                      disabled={savingStoreDatabase === store.storeId}
                    >
                      {savingStoreDatabase === store.storeId ? "Verifying…" : "Verify and save"}
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                {store.salesRoutingEnabled &&
                store.salesReportingRoutingEnabled &&
                store.salesExportRoutingEnabled &&
                store.backupRoutingEnabled
                ? store.expenseRoutingEnabled &&
                    store.employeeRoutingEnabled &&
                    store.supplierPaymentRoutingEnabled &&
                    store.targetRoutingEnabled
                  ? "Inventory, sales, expenses, supplier payments, and targets use this store database. Employee data is stored in local SQLite and synchronized to this store when available. Customer records and app settings remain in the control database; JSON backup/restore covers inventory and sales."
                    : "Inventory and sales reporting, CSV export, and JSON backup/restore use this store database. Employee data is stored in local SQLite and synchronized to PostgreSQL when available. Expenses, supplier payments, and targets remain in the control database."
                  : store.inventoryRoutingEnabled
                    ? "Inventory reads and offline item sync use this store database. Sales and other modules still use the existing database."
                  : store.configured
                    ? "The connection is saved, but inventory routing is not active yet."
                    : "A fresh store schema will be provisioned. Existing operational data will not be moved."}
              </p>
            </section>
          ))}
        </div>
      </section>

      <section
        id="control-panel-payments"
        role="tabpanel"
        aria-labelledby="control-tab-payments"
        className={`space-y-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6 ${activeSection === "payments" ? "" : "hidden"}`}
      >
        <div>
          <h2 className="font-bold">Platform payment credentials</h2>
          <p className="mt-1 text-xs text-slate-500">
            Global gateway defaults are encrypted at rest. Store-specific credentials can override these. Saved values are never sent back to the browser.
          </p>
        </div>
        {integrationError && <p role="alert" className="text-sm text-rose-700">{integrationError}</p>}
        <nav
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          aria-label="Payment provider credentials"
          role="tablist"
        >
          {Object.keys(platformProviderFields).map((provider) => (
            <button
              key={provider}
              id={`provider-tab-${provider}`}
              type="button"
              role="tab"
              aria-selected={selectedPlatformProvider === provider}
              aria-controls={`provider-panel-${provider}`}
              onClick={() => setSelectedPlatformProvider(provider)}
              className={`rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                selectedPlatformProvider === provider
                  ? "bg-violet-700 text-white"
                  : "border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              {platformProviderLabels[provider]}
            </button>
          ))}
        </nav>
        <div className="max-w-3xl">
          {Object.entries(platformProviderFields).map(([provider, fields]) => {
            if (provider !== selectedPlatformProvider) return null;
            const configured = platformIntegrations.find((item) => item.provider === provider)?.configured;
            return (
              <section
                key={provider}
                id={`provider-panel-${provider}`}
                role="tabpanel"
                aria-labelledby={`provider-tab-${provider}`}
                className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-800 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">{platformProviderLabels[provider]} credentials</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      These are platform defaults; a store can provide its own override.
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    configured
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                      : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  }`}>
                    {configured ? "Defaults saved" : "Not configured"}
                  </span>
                </div>
                {fields.map((field) => (
                  <label key={field} className="block space-y-1 text-sm">
                    <span>{platformFieldLabels[field]}</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={platformDrafts[provider]?.[field] || ""}
                      onChange={(event) => setPlatformDrafts((drafts) => ({
                        ...drafts,
                        [provider]: {
                          ...drafts[provider],
                          [field]: event.target.value,
                        },
                      }))}
                      placeholder={configured ? "Enter a new value to replace the saved credential" : `Enter ${platformFieldLabels[field].toLowerCase()}`}
                      className={fieldClass}
                    />
                  </label>
                ))}
                <button
                  type="button"
                  className="rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
                  onClick={() => savePlatformProvider(provider)}
                  disabled={savingPlatformProvider === provider}
                >
                  {savingPlatformProvider === provider ? "Saving…" : "Save platform credentials"}
                </button>
              </section>
            );
          })}
        </div>
      </section>

      <div className={`space-y-4 ${["admins", "keys"].includes(activeSection) ? "" : "hidden"}`}>
        <section
          id="control-panel-keys"
          role="tabpanel"
          aria-labelledby="control-tab-keys"
          className={`min-w-0 space-y-5 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6 ${activeSection === "keys" ? "" : "hidden"}`}
        >
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
              <KeyRound size={21} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-tight">Product keys and licenses</h2>
              <p className="mt-1 text-sm leading-5 text-slate-500 dark:text-slate-400">
                Generate invitation keys, review active licenses, and copy keys when needed.
              </p>
            </div>
          </div>
          <div className="space-y-4">
            <button
              type="button"
              onClick={generateKey}
              disabled={generatingKey}
              className="inline-flex items-center justify-center rounded-xl bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-800 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:focus:ring-offset-slate-900"
            >
              {generatingKey ? "Generating key…" : "Generate product key"}
            </button>
            {productKey && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 p-4 dark:border-violet-900 dark:bg-violet-950/40">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                    New available key
                  </p>
                  <p className="mt-2 break-all font-mono text-lg font-semibold text-slate-900 dark:text-white">
                    {productKey}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyProductKey(productKey)}
                  className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-800"
                >
                  {copiedKey === productKey ? <Check size={16} /> : <Copy size={16} />}
                  {copiedKey === productKey ? "Copied" : "Copy"}
                </button>
              </div>
            )}
            {copyError && <p role="alert" className="text-sm text-rose-700">{copyError}</p>}
          </div>

          <section className="space-y-4 border-t border-slate-200 pt-5 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-bold">Active product keys</h3>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-slate-500">Show</span>
                  <select
                    value={productKeyStatus}
                    onChange={(event) => {
                      setProductKeyStatus(event.target.value);
                      setProductKeyPage(1);
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="all">All keys</option>
                    <option value="active">Active licenses</option>
                    <option value="available">Available keys</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => refreshProductKeys()}
                  disabled={loadingProductKeys}
                  aria-label="Refresh product keys"
                  className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <RefreshCw size={16} className={loadingProductKeys ? "animate-spin" : ""} />
                </button>
              </div>
            </div>
            {productKeyError && <p role="alert" className="text-sm text-rose-700">{productKeyError}</p>}
            {loadingProductKeys && <p className="text-sm text-slate-500">Loading keys…</p>}
            {!loadingProductKeys && productKeys.length === 0 && (
              <p className="text-sm text-slate-500">No keys match this filter.</p>
            )}
            {productKeys.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[34rem] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950">
                    <tr>
                      <th className="px-3 py-3">Product key</th>
                      <th className="px-3 py-3">Assigned account</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {productKeys.map((keyRow) => (
                      <tr key={keyRow.id}>
                        <td className="max-w-48 break-all px-3 py-3 font-mono text-xs">{keyRow.key}</td>
                        <td className="px-3 py-3">{keyRow.assignedEmail || "Unassigned"}</td>
                        <td className="px-3 py-3">
                          <span className={`rounded-full px-2 py-1 text-xs font-semibold ${
                            keyRow.active
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                              : keyRow.used
                                ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200"
                                : "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200"
                          }`}>
                            {keyRow.active ? "Active" : keyRow.used ? "Assigned" : "Available"}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() => copyProductKey(keyRow.key)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                          >
                            {copiedKey === keyRow.key ? <Check size={14} /> : <Copy size={14} />}
                            {copiedKey === keyRow.key ? "Copied" : "Copy"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <PaginationControls
              page={productKeyPage}
              pageCount={productKeyPageCount}
              total={productKeyTotal}
              onPageChange={setProductKeyPage}
            />
          </section>
        </section>

        <section
          id="control-panel-admins"
          role="tabpanel"
          aria-labelledby="control-tab-admins"
          className={`min-w-0 space-y-5 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6 ${activeSection === "admins" ? "" : "hidden"}`}
        >
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <UserPlus size={21} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-tight">Add a store administrator</h2>
              <p className="mt-1 text-sm leading-5 text-slate-500 dark:text-slate-400">
                An existing administrator email reuses that account and adds a store. New emails create a new administrator.
              </p>
            </div>
          </div>

          <form onSubmit={createAdmin} className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
              <span>Store name</span>
              <input
                className={fieldClass}
                autoComplete="organization"
                placeholder="e.g. Central Market"
                value={adminForm.storeName}
                onChange={(event) => setAdminForm({ ...adminForm, storeName: event.target.value })}
                required
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
              <span>Store location <span className="font-normal text-slate-400">optional</span></span>
              <input
                className={fieldClass}
                autoComplete="street-address"
                placeholder="Address or area"
                value={adminForm.storeLocation}
                onChange={(event) => setAdminForm({ ...adminForm, storeLocation: event.target.value })}
                maxLength={500}
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              <span>Administrator email</span>
              <input
                className={fieldClass}
                type="email"
                autoComplete="email"
                placeholder="name@example.com"
                value={adminForm.email}
                onChange={(event) => setAdminForm({ ...adminForm, email: event.target.value })}
                required
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              <span>Phone <span className="font-normal text-slate-400">optional</span></span>
              <input
                className={fieldClass}
                type="tel"
                autoComplete="tel"
                placeholder="Phone number"
                value={adminForm.phone}
                onChange={(event) => setAdminForm({ ...adminForm, phone: event.target.value })}
              />
            </label>
            <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
              <span>Initial password <span className="font-normal text-slate-400">only for a new administrator</span></span>
              <input
                className={fieldClass}
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                placeholder="At least 12 characters"
                value={adminForm.password}
                onChange={(event) => setAdminForm({ ...adminForm, password: event.target.value })}
              />
            </label>
            <button
              className="mt-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2 dark:focus:ring-offset-slate-900"
              type="submit"
              disabled={creatingAdmin}
            >
              <Store size={17} />
              {creatingAdmin ? "Saving store…" : "Create administrator / add store"}
            </button>
          </form>

          {createdAdmin && (
            <div
              role="status"
              className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100"
            >
              <p className="font-semibold">
                {createdAdmin.reusedAdmin ? "Store added to existing administrator" : "Administrator created"}: {createdAdmin.admin.email}
              </p>
              <p className="text-sm">Store: {createdAdmin.store?.name || createdAdmin.admin.storeId}</p>
              {createdAdmin.store?.location && <p className="text-sm">Location: {createdAdmin.store.location}</p>}
              {createdAdmin.productKey && <p className="text-sm">
                Active license key: <span className="break-all font-mono">{createdAdmin.productKey}</span>
              </p>}
              {createdAdmin.productKey && <button
                type="button"
                onClick={() => copyProductKey(createdAdmin.productKey)}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
              >
                {copiedKey === createdAdmin.productKey ? <Check size={16} /> : <Copy size={16} />}
                {copiedKey === createdAdmin.productKey ? "Copied" : "Copy assigned key"}
              </button>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
