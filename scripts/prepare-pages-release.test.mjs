import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { preparePagesRelease } from "./prepare-pages-release.mjs";

test("copies only an APK whose checksum matches the approved update manifest", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "smartstock-pages-"));
  const siteDirectory = path.join(directory, "site");
  const apkPath = path.join(directory, "release.apk");
  const manifestPath = path.join(directory, "latest.json");
  const apk = Buffer.alloc(1_000_001, 0x41);
  apk[0] = 0x50;
  apk[1] = 0x4b;
  const manifest = {
    versionCode: 42,
    versionName: "1.2.9",
    apkUrl: "https://smartstock-manager.pages.dev/downloads/smartstock.apk",
    sha256: createHash("sha256").update(apk).digest("hex"),
  };

  try {
    await mkdir(siteDirectory);
    await writeFile(apkPath, apk);
    await writeFile(manifestPath, JSON.stringify(manifest));

    const result = await preparePagesRelease({ siteDirectory, apkPath, manifestPath });

    assert.equal(result.apkSize, apk.length);
    assert.deepEqual(
      await readFile(path.join(siteDirectory, "downloads/smartstock.apk")),
      apk,
    );
    assert.deepEqual(
      JSON.parse(await readFile(path.join(siteDirectory, "download/latest.json"), "utf8")),
      manifest,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects an APK that does not match the manifest checksum", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "smartstock-pages-invalid-"));
  const siteDirectory = path.join(directory, "site");
  const apkPath = path.join(directory, "release.apk");
  const manifestPath = path.join(directory, "latest.json");
  const apk = Buffer.alloc(1_000_001, 0x41);
  apk[0] = 0x50;
  apk[1] = 0x4b;

  try {
    await mkdir(siteDirectory);
    await writeFile(apkPath, apk);
    await writeFile(manifestPath, JSON.stringify({
      versionCode: 42,
      versionName: "1.2.9",
      apkUrl: "https://smartstock-manager.pages.dev/downloads/smartstock.apk",
      sha256: "0".repeat(64),
    }));

    await assert.rejects(
      preparePagesRelease({ siteDirectory, apkPath, manifestPath }),
      /does not match the signed APK/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
