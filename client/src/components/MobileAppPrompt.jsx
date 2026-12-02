import { useEffect, useState } from "react";
import { Smartphone, X } from "lucide-react";

const DOWNLOAD_URL = String(import.meta.env.VITE_ANDROID_APP_URL || "").trim();
const REMINDER_DELAY_MS = 1400;
const REMIND_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

function isTrustedDownloadUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      ["github.com", "objects.githubusercontent.com", "play.google.com"].includes(url.hostname);
  } catch {
    return false;
  }
}

export default function MobileAppPrompt({ user }) {
  const [visible, setVisible] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const role = String(user?.role || "").toLowerCase();
  const eligible = ["admin", "store_manager"].includes(role);
  const promptKey = user?.id && user?.storeId
    ? `smartstock-mobile-prompt:${user.storeId}:${user.id}`
    : null;
  const downloadAvailable = isTrustedDownloadUrl(DOWNLOAD_URL);

  useEffect(() => {
    if (!window.electronAPI?.isDesktop || !eligible || !promptKey) {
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
  }, [eligible, promptKey]);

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
        await window.electronAPI.openMobileDownloadUrl(DOWNLOAD_URL);
        return;
      }
      window.open(DOWNLOAD_URL, "_blank", "noopener,noreferrer");
    } catch (error) {
      setDownloadError(error.message || "Could not open the Android app download.");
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
          Keep store operations close at hand with the SmartStock mobile app.
          {downloadAvailable
            ? " Download it for your Android device."
            : " The Android app is being prepared; its download link will appear here when it is published."}
        </p>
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
          {downloadAvailable && (
            <button
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              onClick={openDownload}
              type="button"
            >
              Download Android app
            </button>
          )}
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
