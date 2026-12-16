import { useEffect, useState } from "react";
import {
  Building2,
  Palette,
  Bell,
  Lock,
  LogOut,
  Trash2,
  Database,
  CloudUpload,
  CloudDownload,
  Settings as GearIcon,
} from "lucide-react";

import Modal from "../components/Modal";
import ToggleSwitch from "../components/ToggleSwitch";
import Toast from "../components/Toast";
import AdminDatabaseSetupCard from "../components/AdminDatabaseSetupCard";

import { api, clearAuthTokens } from "../utils/api";
import { clearOfflineScannerGrant } from "../services/scanner/offlineScannerSession";
import { useBusiness } from "../context/BusinessContext";
import { BUSINESS_TYPES } from "../utils/businessTypes";

import { changePassword,
  getBusinessInfo,
  updateBusinessInfo,
} from "../services/settings";

const Settings = () => {
  const [profile, setProfile] = useState(null);
  const [toast, setToast] = useState(null);
  const { businessType, updateBusinessType, businessTypeSyncPending } = useBusiness();

  const [darkMode, setDarkMode] = useState(
    localStorage.getItem("theme") === "dark"
  );

  const [notifications, setNotifications] = useState({
    salesMilestones: true,
    stockWarnings: true,
    backupReminders: false,
    dailyReports: false,
    errorAlerts: true,
  });

  const [businessInfo, setBusinessInfo] = useState({
    name: "",
    address: "",
    phone: "",
    email: "",
    logoUrl: "",
    registrationNumber: "",
    taxIdentificationNumber: "",
    taxPin: "",
    receiptFooter: "",
    returnPolicy: "",
    thankYouMessage: "",
    receiptWidth: "58mm",
  });

const PAYMENT_PROVIDER_FIELDS = {
  mpesa: ["consumerKey", "consumerSecret", "shortcode", "passkey", "callbackUrl"],
  stripe: ["secretKey", "webhookSecret", "successUrl", "cancelUrl"],
  paystack: ["secretKey", "callbackUrl"],
  pesapal: ["consumerKey", "consumerSecret", "ipnId", "callbackUrl"],
};

const fieldLabels = {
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

  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showBusinessModal, setShowBusinessModal] = useState(false);
  const [integrationStatus, setIntegrationStatus] = useState(null);
  const [integrationDrafts, setIntegrationDrafts] = useState({});
  const [savingIntegration, setSavingIntegration] = useState("");
  const [savingBusinessType, setSavingBusinessType] = useState(false);

  const [passwords, setPasswords] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });

  const isAdmin = ["admin", "superadmin"].includes(profile?.role);

  /* ================================
     LOAD USER PROFILE
  ================================= */
  useEffect(() => {
    api("/api/users/profile", "GET")
      .then(setProfile)
      .catch(() =>
        setToast({ message: "Failed to load profile", type: "error" })
      );
  }, []);

  /* ================================
     LOAD BUSINESS INFO (ADMIN)
  ================================= */
  useEffect(() => {
    if (isAdmin) {
      getBusinessInfo()
        .then((info) => setBusinessInfo((current) => ({ ...current, ...info })))
        .catch(() =>
          setToast({
            message: "Failed to load business info",
            type: "error",
          })
        );
    }
  }, [isAdmin]);

  useEffect(() => {
    if (profile?.role?.toLowerCase() !== "admin") return;
    api("/api/integrations", "GET")
      .then((result) => {
        setIntegrationStatus(result.providers || []);
      })
      .catch((err) => setToast({
        message: err.message || "Failed to load integration status",
        type: "error",
      }));
  }, [profile?.role]);

  const saveProviderSettings = async (provider) => {
    const secrets = integrationDrafts[provider] || {};
    setSavingIntegration(provider);
    try {
      await api(`/api/integrations/${provider}`, "PUT", { secrets });
      const result = await api("/api/integrations", "GET");
      setIntegrationStatus(result.providers || []);
      setIntegrationDrafts((drafts) => ({ ...drafts, [provider]: {} }));
      setToast({ message: `${provider} credentials saved securely`, type: "success" });
    } catch (err) {
      setToast({ message: err.message || "Could not save provider credentials", type: "error" });
    } finally {
      setSavingIntegration("");
    }
  };

  /* ================================
     THEME
  ================================= */
  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    localStorage.setItem("theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  /* ================================
     PASSWORD CHANGE
  ================================= */
  const handlePasswordChange = async (e) => {
    e.preventDefault();

    if (passwords.newPassword !== passwords.confirmPassword) {
      return setToast({
        message: "Passwords do not match",
        type: "error",
      });
    }

    try {
      await changePassword({
        currentPassword: passwords.currentPassword,
        newPassword: passwords.newPassword,
      });

      setToast({
        message: "Password updated successfully",
        type: "success",
      });

      setPasswords({
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
      });

      setShowPasswordModal(false);
    } catch (err) {
      setToast({
        message: err.message || "Password update failed",
        type: "error",
      });
    }
  };

  /* ================================
     BUSINESS INFO UPDATE
  ================================= */
  const handleBusinessUpdate = async (e) => {
    e.preventDefault();
    try {
      const result = await updateBusinessInfo(businessInfo);
      setToast({
        message: result.syncPending
          ? "Business details are saved on this device and will sync when the server is available"
          : "Business info updated",
        type: result.syncPending ? "warning" : "success",
      });
      setShowBusinessModal(false);
    } catch {
      setToast({
        message: "Failed to update business info",
        type: "error",
      });
    }
  };

  /* ================================
     BACKUP & RESTORE
  ================================= */
  const handleBackup = async () => {
    await api("/api/backup/backup", "POST");
    setToast({ message: "Backup completed", type: "success" });
  };

  const handleRestore = async () => {
    if (!window.confirm("Restore system data?")) return;
    await api("/api/backup/restore", "POST");
    setToast({ message: "System restored", type: "success" });
  };

  /* ================================
     LOGOUT
  ================================= */
  const handleLogout = async () => {
    await clearAuthTokens();
    await clearOfflineScannerGrant();
    window.location.href = "/login";
  };

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold flex items-center gap-2">
        <GearIcon className="text-blue-600" /> Settings
      </h1>

      {/* ===== APPEARANCE ===== */}
      <div className="card">
        <h2 className="section-title flex items-center gap-2">
          <Palette /> Appearance
        </h2>

        <label className="block space-y-1 text-sm font-medium">
          <span>Color Theme</span>
          <select
            value={darkMode ? "dark" : "light"}
            onChange={(e) => setDarkMode(e.target.value === "dark")}
            className="input"
          >
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </div>

      {/* ===== NOTIFICATIONS ===== */}
      <div className="card">
        <h2 className="section-title flex items-center gap-2">
          <Bell /> Notifications
        </h2>

        <ToggleSwitch
          label="Low stock alerts"
          checked={notifications.stockWarnings}
          onChange={(v) =>
            setNotifications({ ...notifications, stockWarnings: v })
          }
        />

        <ToggleSwitch
          label="Sales milestones"
          checked={notifications.salesMilestones}
          onChange={(v) =>
            setNotifications({ ...notifications, salesMilestones: v })
          }
        />
      </div>

      {/* ===== BUSINESS INFO (ADMIN ONLY) ===== */}
      {isAdmin && (
        <div className="card">
          <h2 className="section-title flex items-center gap-2">
            <Building2 /> Business Info
          </h2>

          <p className="text-sm text-gray-500">
            {businessInfo.name}
          </p>

          <button
            onClick={() => setShowBusinessModal(true)}
            className="btn-primary mt-3"
          >
            Edit Business Info
          </button>
        </div>
      )}



        {/* ===== BUSINESS TYPE (ADMIN ONLY) ===== */}

  {isAdmin && (
    <div className="card">
      <label htmlFor="business-type" className="block mb-1 font-medium">Business Type</label>
      <select
        id="business-type"
        value={businessType}
        disabled={savingBusinessType}
        onChange={async (event) => {
          setSavingBusinessType(true);
          try {
            const result = await updateBusinessType(event.target.value);
            setToast({
              message: result.syncPending
                ? "Business type saved on this device and will sync when the server is available"
                : "Business type updated for this store",
              type: result.syncPending ? "warning" : "success",
            });
          } catch (error) {
            setToast({ message: error.message || "Could not update business type", type: "error" });
          } finally {
            setSavingBusinessType(false);
          }
        }}
        className="w-full p-2 border rounded-md"
      >
        {BUSINESS_TYPES.map((type) => (
          <option key={type} value={type}>
            {type.charAt(0).toUpperCase() + type.slice(1)}
          </option>
        ))}
      </select>
      {businessTypeSyncPending && (
        <p className="mt-2 text-sm text-amber-700" role="status">
          This device has an unsynced store type change.
        </p>
      )}
    </div>
  )}


      {/* ===== BACKUP (ADMIN ONLY) ===== */}
      {isAdmin && (
        <div className="card">
          <h2 className="section-title flex items-center gap-2">
            <Database /> Data Management
          </h2>

          <div className="flex gap-3">
            <button onClick={handleBackup} className="btn-primary">
              <CloudUpload size={16} /> Backup
            </button>

            <button onClick={handleRestore} className="btn-secondary">
              <CloudDownload size={16} /> Restore
            </button>
          </div>
        </div>
      )}

      {profile?.role?.toLowerCase() === "admin" && (
        <>
          <AdminDatabaseSetupCard />
          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-bold">Payment integrations</h2>
              <p className="mt-1 text-sm text-slate-500">
                Credentials are encrypted by the server and never shown again after saving.
              </p>
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              {Object.entries(PAYMENT_PROVIDER_FIELDS).map(([provider, fields]) => {
                const status = integrationStatus?.find((item) => item.provider === provider);
                return (
                  <section key={provider} className="card space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="font-semibold capitalize">{provider}</h3>
                      <span className="text-xs text-slate-500">
                        {status?.configured ? "Credentials saved" : "Not configured"}
                      </span>
                    </div>
                    {fields.map((field) => (
                      <label key={field} className="block space-y-1 text-sm">
                        <span>{fieldLabels[field]}</span>
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={integrationDrafts[provider]?.[field] || ""}
                          onChange={(event) => setIntegrationDrafts((drafts) => ({
                            ...drafts,
                            [provider]: {
                              ...drafts[provider],
                              [field]: event.target.value,
                            },
                          }))}
                          placeholder={status?.configured ? "Enter a new value to replace the saved credential" : `Enter ${fieldLabels[field].toLowerCase()}`}
                          className="input"
                        />
                      </label>
                    ))}
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={savingIntegration === provider}
                      onClick={() => saveProviderSettings(provider)}
                    >
                      {savingIntegration === provider ? "Saving…" : "Save credentials"}
                    </button>
                  </section>
                );
              })}
            </div>
          </section>
        </>
      )}

      {/* ===== SECURITY ===== */}
      <div className="card">
        <h2 className="section-title flex items-center gap-2">
          <Lock /> Security
        </h2>

        <div className="flex gap-3">
          <button
            onClick={() => setShowPasswordModal(true)}
            className="btn-primary"
          >
            Change Password
          </button>

          <button onClick={handleLogout} className="btn-secondary">
            <LogOut size={16} /> Logout
          </button>

          {isAdmin && (
            <button className="btn-danger">
              <Trash2 size={16} /> Delete Account
            </button>
          )}
        </div>
      </div>

      {/* ===== PASSWORD MODAL ===== */}
      <Modal
        isOpen={showPasswordModal}
        onClose={() => setShowPasswordModal(false)}
        title="Change Password"
      >
        <form onSubmit={handlePasswordChange} className="space-y-4">
          <label className="block space-y-1 text-sm font-medium">
            <span>Current Password</span>
            <input
              type="password"
              autoComplete="current-password"
              placeholder="Enter your current password"
              value={passwords.currentPassword}
              onChange={(e) =>
                setPasswords({ ...passwords, currentPassword: e.target.value })
              }
              className="input"
              required
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>New Password</span>
            <input
              type="password"
              autoComplete="new-password"
              placeholder="Choose a new password"
              value={passwords.newPassword}
              onChange={(e) =>
                setPasswords({ ...passwords, newPassword: e.target.value })
              }
              className="input"
              required
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Confirm New Password</span>
            <input
              type="password"
              autoComplete="new-password"
              placeholder="Enter the new password again"
              value={passwords.confirmPassword}
              onChange={(e) =>
                setPasswords({
                  ...passwords,
                  confirmPassword: e.target.value,
                })
              }
              className="input"
              required
            />
          </label>
          <button className="btn-primary w-full">Save</button>
        </form>
      </Modal>

      {/* ===== BUSINESS MODAL ===== */}
      <Modal
        isOpen={showBusinessModal}
        onClose={() => setShowBusinessModal(false)}
        title="Edit Business Info"
      >
        <form onSubmit={handleBusinessUpdate} className="space-y-4">
          <label className="block space-y-1 text-sm font-medium">
            <span>Business Name</span>
            <input
              className="input"
              placeholder="Enter your business name"
              value={businessInfo.name}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, name: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Business Address</span>
            <input
              className="input"
              placeholder="Enter your business address"
              value={businessInfo.address}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, address: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Business Phone</span>
            <input
              className="input"
              placeholder="Enter your business phone number"
              value={businessInfo.phone}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, phone: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Business Email</span>
            <input
              className="input"
              placeholder="Enter your business email address"
              value={businessInfo.email}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, email: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Business Logo URL</span>
            <input
              className="input"
              type="url"
              placeholder="Paste an HTTPS link to your business logo"
              value={businessInfo.logoUrl}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, logoUrl: e.target.value })
              }
            />
          </label>
          {businessInfo.logoUrl && (
            <img
              src={businessInfo.logoUrl}
              alt="Business logo preview"
              className="max-h-20 max-w-40 object-contain"
            />
          )}
          <label className="block space-y-1 text-sm font-medium">
            <span>Business Registration Number</span>
            <input
              className="input"
              placeholder="Enter registration number if applicable"
              value={businessInfo.registrationNumber}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, registrationNumber: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Tax Identification Number</span>
            <input
              className="input"
              placeholder="Enter tax identification number if applicable"
              value={businessInfo.taxIdentificationNumber}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, taxIdentificationNumber: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Tax PIN</span>
            <input
              className="input"
              placeholder="Enter tax PIN if applicable"
              value={businessInfo.taxPin}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, taxPin: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Receipt Footer</span>
            <textarea
              className="input min-h-20"
              placeholder="Optional message printed at the bottom of receipts"
              maxLength={500}
              value={businessInfo.receiptFooter}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, receiptFooter: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Return Policy</span>
            <textarea
              className="input min-h-20"
              placeholder="Optional return or exchange policy"
              maxLength={500}
              value={businessInfo.returnPolicy}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, returnPolicy: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Thank-you Message</span>
            <input
              className="input"
              placeholder="e.g. Thank you for shopping with us"
              maxLength={200}
              value={businessInfo.thankYouMessage}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, thankYouMessage: e.target.value })
              }
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Receipt Paper Width</span>
            <select
              className="input"
              value={businessInfo.receiptWidth}
              onChange={(e) =>
                setBusinessInfo({ ...businessInfo, receiptWidth: e.target.value })
              }
            >
              <option value="58mm">58 mm</option>
              <option value="80mm">80 mm</option>
            </select>
            <span className="text-xs font-normal text-slate-500">
              Controls the width of receipt preview and browser/PDF print layout.
            </span>
          </label>
          <button className="btn-primary w-full">Save</button>
        </form>
      </Modal>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50">
          <Toast {...toast} onClose={() => setToast(null)} />
        </div>
      )}
    </div>
  );
};

export default Settings;
