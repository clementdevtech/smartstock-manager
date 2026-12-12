export const DEFAULT_PUBLIC_SITE_URL = "https://smartstock-manager.pages.dev";
const DOWNLOAD_PATH = "/downloads/smartstock.apk";

export function createMobileAppDownloadLinks(
  siteValue = DEFAULT_PUBLIC_SITE_URL,
  downloadValue,
) {
  try {
    const site = new URL(siteValue);
    if (site.protocol !== "https:" || site.username || site.password) return null;

    const download = new URL(downloadValue || DOWNLOAD_PATH, site.origin);
    if (
      download.protocol !== "https:" ||
      download.origin !== site.origin ||
      download.pathname !== DOWNLOAD_PATH ||
      download.search ||
      download.hash ||
      download.username ||
      download.password
    ) {
      return null;
    }

    return {
      pageUrl: new URL("/download/", site.origin).toString(),
      apkUrl: download.toString(),
    };
  } catch {
    return null;
  }
}

const environment = import.meta.env || {};
const configuredLinks = createMobileAppDownloadLinks(
  environment.VITE_PUBLIC_SITE_URL || DEFAULT_PUBLIC_SITE_URL,
  environment.VITE_ANDROID_APP_URL,
);

export const MOBILE_DOWNLOAD_PAGE_URL = configuredLinks?.pageUrl || "";
export const MOBILE_APP_DOWNLOAD_URL = configuredLinks?.apkUrl || "";
