import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export async function createAndroidUpdateManifest({
  apkPath,
  outputPath,
  publicSiteUrl,
  versionCode,
  versionName,
}) {
  const site = new URL(publicSiteUrl);
  const numericVersionCode = Number(versionCode);
  const safeVersionName = String(versionName || "").trim();
  if (
    site.protocol !== "https:" ||
    site.username ||
    site.password ||
    site.origin !== "https://smartstock-manager.pages.dev" ||
    site.pathname !== "/" ||
    site.search ||
    site.hash
  ) {
    throw new Error("The public website must be the approved HTTPS origin.");
  }
  if (!Number.isSafeInteger(numericVersionCode) || numericVersionCode < 1) {
    throw new Error("The Android version code must be a positive integer.");
  }
  if (!safeVersionName) throw new Error("The Android version name is required.");

  const apk = await readFile(apkPath);
  if (!apk.length) throw new Error("The Android APK is empty.");
  const manifest = {
    versionCode: numericVersionCode,
    versionName: safeVersionName,
    apkUrl: new URL("/downloads/smartstock.apk", site.origin).toString(),
    sha256: createHash("sha256").update(apk).digest("hex"),
  };
  await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const apkPath = process.env.ANDROID_APK_PATH;
  const publicSiteUrl = process.env.VITE_PUBLIC_SITE_URL;
  const versionCode = process.env.ANDROID_VERSION_CODE;
  const versionName = process.env.ANDROID_VERSION_NAME;
  if (!apkPath || !publicSiteUrl || !versionCode || !versionName) {
    throw new Error(
      "Set ANDROID_APK_PATH, VITE_PUBLIC_SITE_URL, ANDROID_VERSION_CODE, and ANDROID_VERSION_NAME."
    );
  }
  const outputPath = resolve(dirname(apkPath), "latest.json");
  const manifest = await createAndroidUpdateManifest({
    apkPath,
    outputPath,
    publicSiteUrl,
    versionCode,
    versionName,
  });
  console.log(`Created Android update manifest for version ${manifest.versionName}.`);
}
