import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAndroidUpdateManifest } from "./create-android-update-manifest.mjs";

test("creates a same-origin update manifest with the APK SHA-256", async () => {
  const directory = await mkdtemp(join(tmpdir(), "smartstock-android-update-"));
  try {
    const apkPath = join(directory, "app-release.apk");
    const outputPath = join(directory, "latest.json");
    await writeFile(apkPath, "signed APK fixture");

    const manifest = await createAndroidUpdateManifest({
      apkPath,
      outputPath,
      publicSiteUrl: "https://smartstock-manager.pages.dev",
      versionCode: "205",
      versionName: "2.0.5",
    });

    assert.deepEqual(manifest, {
      versionCode: 205,
      versionName: "2.0.5",
      apkUrl: "https://smartstock-manager.pages.dev/downloads/smartstock.apk",
      sha256: "e2b7d03cc74ca3e8959c4fd418b272f503a79d8d1d6ec2959ba9773992473475",
    });
    assert.deepEqual(JSON.parse(await readFile(outputPath, "utf8")), manifest);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects insecure origins and invalid Android version metadata", async () => {
  const directory = await mkdtemp(join(tmpdir(), "smartstock-android-update-"));
  const apkPath = join(directory, "app-release.apk");
  await writeFile(apkPath, "signed APK fixture");
  const base = {
    apkPath,
    outputPath: join(directory, "latest.json"),
    publicSiteUrl: "https://smartstock-manager.pages.dev",
    versionCode: "205",
    versionName: "2.0.5",
  };

  try {
    await assert.rejects(
      createAndroidUpdateManifest({ ...base, publicSiteUrl: "http://smartstock-manager.pages.dev" }),
      /approved HTTPS origin/,
    );
    await assert.rejects(
      createAndroidUpdateManifest({ ...base, publicSiteUrl: "https://other.example" }),
      /approved HTTPS origin/,
    );
    await assert.rejects(
      createAndroidUpdateManifest({ ...base, versionCode: "0" }),
      /positive integer/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
