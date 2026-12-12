import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { MOBILE_DOWNLOAD_PAGE_URL } from "../utils/mobileAppDownload";

export default function MobileAppDownloadCard({ compact = false, light = false }) {
  const [error, setError] = useState("");
  if (!MOBILE_DOWNLOAD_PAGE_URL) return null;

  const openDownloadPage = async (event) => {
    if (!window.electronAPI?.isDesktop || !window.electronAPI.openMobileDownloadUrl) {
      return;
    }

    event.preventDefault();
    setError("");
    try {
      await window.electronAPI.openMobileDownloadUrl(MOBILE_DOWNLOAD_PAGE_URL);
    } catch (openError) {
      setError(openError.message || "Could not open the mobile download page.");
    }
  };

  return (
    <section
      aria-label="Download SmartStock for Android"
      className={`flex items-center gap-3 rounded-2xl border p-3 ${
        light ? "border-slate-200 bg-slate-50" : "border-white/15 bg-white/10 backdrop-blur"
      } ${
        compact ? "max-w-sm" : "w-full"
      }`}
    >
      <div className="shrink-0 rounded-lg bg-white p-2">
        <QRCodeSVG
          aria-label="QR code for the SmartStock Android download page"
          size={compact ? 88 : 112}
          value={MOBILE_DOWNLOAD_PAGE_URL}
        />
      </div>
      <div className="min-w-0">
          <h2 className={`text-sm font-bold ${light ? "text-slate-900" : "text-white"}`}>
            SmartStock for Android
          </h2>
          <p className={`mt-1 text-xs leading-5 ${light ? "text-slate-600" : "text-slate-200"}`}>
          Scan with your phone or open the download page.
        </p>
        <a
            className={`mt-2 inline-flex text-xs font-semibold underline underline-offset-2 ${
              light
                ? "text-emerald-700 hover:text-emerald-900"
                : "text-emerald-200 hover:text-white"
            }`}
          href={MOBILE_DOWNLOAD_PAGE_URL}
          onClick={openDownloadPage}
          rel="noreferrer"
          target="_blank"
        >
          Open download page
        </a>
        {error && (
          <p className={`mt-1 text-xs ${light ? "text-red-600" : "text-red-200"}`} role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
