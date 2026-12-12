import test from "node:test";
import assert from "node:assert/strict";
import { getAvailableAndroidUpdate } from "./androidAppUpdate.js";

const hash = "a".repeat(64);
const manifest = {
  versionCode: 205,
  versionName: "2.0.5",
  apkUrl: "https://smartstock-manager.pages.dev/downloads/smartstock.apk",
  sha256: hash,
};

function createFetch(responseBody = manifest, status = 200) {
  return async (url, options) => {
    assert.equal(url.toString(), "https://smartstock-manager.pages.dev/download/latest.json");
    assert.equal(options.cache, "no-store");
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => responseBody,
    };
  };
}

test("returns a newer APK only when its HTTPS manifest matches the approved site", async () => {
  const update = await getAvailableAndroidUpdate({
    fetchImpl: createFetch(),
    getInstalledVersion: async () => ({ versionCode: 204 }),
  });

  assert.deepEqual(update, {
    versionCode: 205,
    versionName: "2.0.5",
    apkUrl: manifest.apkUrl,
    sha256: hash,
  });
});

test("does not offer an already installed or older version", async () => {
  assert.equal(
    await getAvailableAndroidUpdate({
      fetchImpl: createFetch(),
      getInstalledVersion: async () => ({ versionCode: 205 }),
    }),
    null,
  );
});

test("rejects cross-origin APK URLs and invalid checksums", async () => {
  for (const invalid of [
    { ...manifest, apkUrl: "https://attacker.example/downloads/smartstock.apk" },
    { ...manifest, sha256: "not-a-checksum" },
  ]) {
    await assert.rejects(
      getAvailableAndroidUpdate({
        fetchImpl: createFetch(invalid),
        getInstalledVersion: async () => ({ versionCode: 204 }),
      }),
      /manifest is invalid/,
    );
  }
});

test("reports a missing update manifest instead of treating it as an update", async () => {
  await assert.rejects(
    getAvailableAndroidUpdate({
      fetchImpl: createFetch(manifest, 404),
      getInstalledVersion: async () => ({ versionCode: 204 }),
    }),
    /HTTP 404/,
  );
});
