import { createHash } from "node:crypto";

const siteUrl = new URL(
  process.env.VITE_PUBLIC_SITE_URL || "https://smartstock-manager.pages.dev",
);
if (
  siteUrl.protocol !== "https:" ||
  siteUrl.origin !== "https://smartstock-manager.pages.dev" ||
  siteUrl.pathname !== "/" ||
  siteUrl.search ||
  siteUrl.hash ||
  siteUrl.username ||
  siteUrl.password
) {
  throw new Error("The public website URL is not the approved HTTPS origin.");
}

async function fetchWithRetry(path, options = {}) {
  let lastError;
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    try {
      const response = await fetch(new URL(path, siteUrl), {
        ...options,
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
      });
      if (response.ok) return response;
      lastError = new Error(`${path} returned HTTP ${response.status}.`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < 10) {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
  }
  throw new Error(`Public Pages verification failed: ${lastError.message}`);
}

const landingPage = await fetchWithRetry("/download/");
const landingHtml = await landingPage.text();
if (
  !landingPage.headers.get("content-type")?.includes("text/html") ||
  !landingHtml.includes("<title>Download SmartStock for Android, Windows, and Linux</title>")
) {
  throw new Error("The public /download/ route is not serving the cross-platform download page.");
}
const requiredDownloadLinks = [
  'href="https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Android.apk"',
  'href="https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Windows-Setup.exe"',
  'href="https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Linux-x86_64.AppImage"',
  'href="https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Linux-amd64.deb"',
];
if (requiredDownloadLinks.some((link) => !landingHtml.includes(link))) {
  throw new Error("The public download page is missing one or more platform download links.");
}

const manifestResponse = await fetchWithRetry("/download/latest.json", {
  headers: { Accept: "application/json" },
});
if (!manifestResponse.headers.get("content-type")?.includes("application/json")) {
  throw new Error("The public Android update manifest is not served as JSON.");
}
const manifest = await manifestResponse.json();
if (
  manifest.apkUrl !== new URL("/downloads/smartstock.apk", siteUrl).toString() ||
  !Number.isSafeInteger(Number(manifest.versionCode)) ||
  Number(manifest.versionCode) < 1 ||
  !/^[a-f0-9]{64}$/.test(String(manifest.sha256 || "").toLowerCase())
) {
  throw new Error("The public Android update manifest is invalid.");
}

const apkResponse = await fetchWithRetry("/downloads/smartstock.apk");
const apkContentType = apkResponse.headers.get("content-type") || "";
if (!apkContentType.includes("application/vnd.android.package-archive")) {
  throw new Error("The public APK URL is not served with the Android package MIME type.");
}
const apk = Buffer.from(await apkResponse.arrayBuffer());
const actualSha256 = createHash("sha256").update(apk).digest("hex");
if (
  apk.length < 1_000_000 ||
  apk[0] !== 0x50 ||
  apk[1] !== 0x4b ||
  actualSha256 !== manifest.sha256
) {
  throw new Error("The public APK is invalid or does not match its update manifest checksum.");
}

console.log(
  `Public Android release ${manifest.versionName} verified ` +
  `(${apk.length} APK bytes; manifest and checksum match).`,
);
