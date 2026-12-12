import test from "node:test";
import assert from "node:assert/strict";
import { createMobileAppDownloadLinks } from "./mobileAppDownload.js";

test("builds the download page and APK links on the approved HTTPS site", () => {
  assert.deepEqual(
    createMobileAppDownloadLinks("https://smartstock-manager.pages.dev"),
    {
      pageUrl: "https://smartstock-manager.pages.dev/download/",
      apkUrl: "https://smartstock-manager.pages.dev/downloads/smartstock.apk",
    },
  );
});

test("accepts only the configured site's exact HTTPS APK path", () => {
  assert.equal(
    createMobileAppDownloadLinks(
      "https://downloads.example.com",
      "https://downloads.example.com/downloads/smartstock.apk",
    )?.apkUrl,
    "https://downloads.example.com/downloads/smartstock.apk",
  );
  assert.equal(
    createMobileAppDownloadLinks(
      "https://downloads.example.com",
      "https://attacker.example/downloads/smartstock.apk",
    ),
    null,
  );
  assert.equal(
    createMobileAppDownloadLinks(
      "https://downloads.example.com",
      "https://downloads.example.com/other.apk",
    ),
    null,
  );
});

test("rejects insecure, credential-bearing, and query-modified download URLs", () => {
  assert.equal(
    createMobileAppDownloadLinks("http://downloads.example.com"),
    null,
  );
  assert.equal(
    createMobileAppDownloadLinks(
      "https://downloads.example.com",
      "https://user:pass@downloads.example.com/downloads/smartstock.apk",
    ),
    null,
  );
  assert.equal(
    createMobileAppDownloadLinks(
      "https://downloads.example.com",
      "https://downloads.example.com/downloads/smartstock.apk?token=secret",
    ),
    null,
  );
});
