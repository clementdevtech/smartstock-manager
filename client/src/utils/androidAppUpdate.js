import { DEFAULT_PUBLIC_SITE_URL } from "./mobileAppDownload.js";

const APK_PATH = "/downloads/smartstock.apk";
const MANIFEST_PATH = "/download/latest.json";

export async function getAvailableAndroidUpdate({
  siteUrl = DEFAULT_PUBLIC_SITE_URL,
  fetchImpl = fetch,
  getInstalledVersion,
}) {
  const site = new URL(siteUrl);
  if (site.protocol !== "https:" || site.username || site.password) {
    throw new Error("The Android update site must use HTTPS.");
  }

  const response = await fetchImpl(new URL(MANIFEST_PATH, site.origin), {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Update check failed with HTTP ${response.status}.`);

  const manifest = await response.json();
  const apkUrl = new URL(String(manifest.apkUrl || ""));
  const versionCode = Number(manifest.versionCode);
  const versionName = String(manifest.versionName || "").trim();
  const sha256 = String(manifest.sha256 || "").toLowerCase();
  if (
    apkUrl.protocol !== "https:" ||
    apkUrl.origin !== site.origin ||
    apkUrl.pathname !== APK_PATH ||
    apkUrl.search ||
    apkUrl.hash ||
    apkUrl.username ||
    apkUrl.password ||
    !Number.isSafeInteger(versionCode) ||
    versionCode < 1 ||
    !versionName ||
    !/^[a-f0-9]{64}$/.test(sha256)
  ) {
    throw new Error("The Android update manifest is invalid.");
  }

  const installed = await getInstalledVersion();
  const installedVersionCode = Number(installed.versionCode);
  if (!Number.isSafeInteger(installedVersionCode)) {
    throw new Error("The installed Android version could not be verified.");
  }
  if (versionCode <= installedVersionCode) return null;

  return {
    versionCode,
    versionName,
    apkUrl: apkUrl.toString(),
    sha256,
  };
}
