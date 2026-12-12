import { useEffect, useState } from "react";
import { Smartphone, X } from "lucide-react";
import MobileAppDownloadCard from "./MobileAppDownloadCard";
import {
  MOBILE_APP_DOWNLOAD_URL,
  MOBILE_DOWNLOAD_PAGE_URL,
} from "../utils/mobileAppDownload";
const REMINDER_DELAY_MS = 1400;
const REMIND_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export default function MobileAppPrompt({ user }) {
  const [visible, setVisible] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const role = String(user?.role || "").toLowerCase();
  const eligible = ["admin", "store_manager"].includes(role);
  const promptKey = user?.id && user?.storeId
    ? `smartstock-mobile-prompt:${user.storeId}:${user.id}`
    : null;
  const downloadAvailable = Boolean(MOBILE_APP_DOWNLOAD_URL && MOBILE_DOWNLOAD_PAGE_URL);

  useEffect(() => {
    if (!window.electronAPI?.isDesktop || !eligible || !promptKey || !downloadAvailable) {
      setVisible(false);
      return undefined;
    }

    let preference;
    try {
      preference = JSON.parse(localStorage.getItem(promptKey) || "null");
    } catch {
      preference = null;
    }
    if (preference?.installed || Number(preference?.remindAt) > Date.now()) {
      setVisible(false);
      return undefined;
    }

    const timer = window.setTimeout(() => setVisible(true), REMINDER_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [downloadAvailable, eligible, promptKey]);

  const dismiss = (installed = false) => {
    localStorage.setItem(promptKey, JSON.stringify({
      installed,
      remindAt: installed ? null : Date.now() + REMIND_AFTER_MS,
    }));
    setVisible(false);
  };

  const openDownload = async () => {
    if (!downloadAvailable) return;
    setDownloadError("");
    try {
      if (window.electronAPI?.openMobileDownloadUrl) {
        await window.electronAPI.openMobileDownloadUrl(MOBILE_DOWNLOAD_PAGE_URL);
        return;
      }
      window.open(MOBILE_DOWNLOAD_PAGE_URL, "_blank", "noopener,noreferrer");
    } catch (error) {
      setDownloadError(error.message || "Could not open the Android download page.");
    }
  };

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4" role="presentation">
      <section
        aria-labelledby="mobile-app-prompt-title"
        aria-modal="true"
        className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900"
        role="dialog"
      >
        <button
          aria-label="Remind me later"
          className="absolute right-4 top-4 rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          onClick={() => dismiss()}
          type="button"
        >
          <X size={18} />
        </button>
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
          <Smartphone size={24} />
        </div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white" id="mobile-app-prompt-title">
          SmartStock on Android
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">
          Scan the QR code or open the website download page to get SmartStock for your phone.
        </p>
        <div className="mt-4">
          <MobileAppDownloadCard compact light />
        </div>
        {downloadError && (
          <p className="mt-3 text-sm text-red-600" role="alert">{downloadError}</p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button
            className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            onClick={() => dismiss(true)}
            type="button"
          >
            I already have it
          </button>
          <button
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            onClick={openDownload}
            type="button"
          >
            Open download page
          </button>
          <button
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            onClick={() => dismiss()}
            type="button"
          >
            Remind me later
          </button>
        </div>
      </section>
    </div>
  );
}
