import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

export async function preparePagesRelease({
  siteDirectory,
  apkPath,
  manifestPath,
}) {
  const [apkStats, apk, manifestText] = await Promise.all([
    stat(apkPath),
    readFile(apkPath),
    readFile(manifestPath, "utf8"),
  ]);
  if (!apkStats.isFile() || apkStats.size < 1_000_000) {
    throw new Error("The signed Android APK is missing or unexpectedly small.");
  }
  if (apk[0] !== 0x50 || apk[1] !== 0x4b) {
    throw new Error("The Android APK does not have a valid ZIP signature.");
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    throw new Error("The generated Android update manifest is not valid JSON.");
  }

  const apkSha256 = createHash("sha256").update(apk).digest("hex");
  if (
    manifest.apkUrl !== "https://smartstock-manager.pages.dev/downloads/smartstock.apk" ||
    !Number.isSafeInteger(manifest.versionCode) ||
    manifest.versionCode < 1 ||
    !String(manifest.versionName || "").trim() ||
    manifest.sha256 !== apkSha256
  ) {
    throw new Error("The Android update manifest does not match the signed APK.");
  }

  const apkOutput = resolve(siteDirectory, "downloads/smartstock.apk");
  const manifestOutput = resolve(siteDirectory, "download/latest.json");
  await Promise.all([
    mkdir(resolve(siteDirectory, "downloads"), { recursive: true }),
    mkdir(resolve(siteDirectory, "download"), { recursive: true }),
  ]);
  await Promise.all([
    copyFile(apkPath, apkOutput),
    copyFile(manifestPath, manifestOutput),
  ]);
  return { apkSize: apkStats.size, manifest };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const result = await preparePagesRelease({
    siteDirectory: resolve(process.env.PAGES_OUTPUT_DIR || "client/dist"),
    apkPath: resolve(
      process.env.ANDROID_APK_PATH ||
      "android/app/build/outputs/apk/release/app-release.apk",
    ),
    manifestPath: resolve(
      process.env.ANDROID_MANIFEST_PATH ||
      "android/app/build/outputs/apk/release/latest.json",
    ),
  });
  console.log(
    `Prepared Cloudflare Pages release ${result.manifest.versionName} ` +
    `(${result.apkSize} APK bytes, SHA-256 verified).`,
  );
}
