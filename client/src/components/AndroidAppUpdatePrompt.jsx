import { useEffect, useState } from "react";
import { registerPlugin } from "@capacitor/core";
import { getAvailableAndroidUpdate } from "../utils/androidAppUpdate";

const AppUpdater = registerPlugin("AppUpdater");
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const REMIND_AFTER_MS = 24 * 60 * 60 * 1000;

export default function AndroidAppUpdatePrompt() {
  const [update, setUpdate] = useState(null);
  const [message, setMessage] = useState("");
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (window.Capacitor?.getPlatform?.() !== "android") return undefined;

    let active = true;
    const checkForUpdate = async () => {
      try {
        const available = await getAvailableAndroidUpdate({
          getInstalledVersion: () => AppUpdater.getInstalledVersion(),
        });
        if (!active || !available) return;
        const remindAt = Number(
          localStorage.getItem(`smartstock-update-remind:${available.versionCode}`)
        );
        if (remindAt > Date.now()) return;
        setUpdate(available);
      } catch (error) {
        console.warn("Android update check failed:", error.message);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") checkForUpdate();
    };

    checkForUpdate();
    const interval = window.setInterval(checkForUpdate, CHECK_INTERVAL_MS);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const installUpdate = async () => {
    if (!update || installing) return;
    setInstalling(true);
    setMessage("");
    try {
      const result = await AppUpdater.installUpdate({
        url: update.apkUrl,
        sha256: update.sha256,
      });
      if (result.status === "permission_required") {
        setMessage("Allow installs from SmartStock in Android settings, return here, then tap Update again.");
      } else {
        setMessage("The Android installer is open. Confirm the update there to finish installing.");
      }
    } catch (error) {
      setMessage(error.message || "Could not download the update. Check your connection and try again.");
    } finally {
      setInstalling(false);
    }
  };

  const remindLater = () => {
    if (update) {
      localStorage.setItem(
        `smartstock-update-remind:${update.versionCode}`,
        String(Date.now() + REMIND_AFTER_MS),
      );
    }
    setUpdate(null);
    setMessage("");
  };

  if (!update) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4">
      <section
        aria-labelledby="android-update-title"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900"
        role="dialog"
      >
        <h2 className="text-xl font-bold text-slate-900 dark:text-white" id="android-update-title">
          SmartStock update available
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">
          Version {update.versionName} is ready. Download and verify the update, then confirm
          installation in Android to keep your app current.
        </p>
        {message && <p className="mt-3 text-sm text-blue-700 dark:text-blue-300" role="status">{message}</p>}
        <div className="mt-6 flex justify-end gap-3">
          <button
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
            onClick={remindLater}
            type="button"
          >
            Later
          </button>
          <button
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            disabled={installing}
            onClick={installUpdate}
            type="button"
          >
            {installing ? "Preparing update…" : "Update now"}
          </button>
        </div>
      </section>
    </div>
  );
}
