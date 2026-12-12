import { parse } from "dotenv";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const productionConfigPath = resolve("client/.env.production");
const productionConfig = existsSync(productionConfigPath)
  ? parse(readFileSync(productionConfigPath))
  : {};

const publicSiteUrl = (
  process.env.VITE_PUBLIC_SITE_URL ||
  productionConfig.VITE_PUBLIC_SITE_URL ||
  "https://smartstock-manager.pages.dev"
).trim();
const apiBase = (process.env.VITE_API_URL || productionConfig.VITE_API_URL || "").trim();
if (!apiBase) {
  throw new Error("VITE_API_URL must be configured for a production release.");
}
const androidAppUrl = (
  process.env.VITE_ANDROID_APP_URL ||
  productionConfig.VITE_ANDROID_APP_URL ||
  ""
).trim();
if (!androidAppUrl) {
  throw new Error("VITE_ANDROID_APP_URL must point to the signed APK on the public website.");
}

const baseUrl = new URL(apiBase);
if (baseUrl.protocol !== "https:") {
  throw new Error("The production API must use HTTPS.");
}
const siteUrl = new URL(publicSiteUrl);
if (siteUrl.protocol !== "https:" || siteUrl.username || siteUrl.password ||
    siteUrl.origin !== "https://smartstock-manager.pages.dev" ||
    siteUrl.pathname !== "/" || siteUrl.search || siteUrl.hash) {
  throw new Error("VITE_PUBLIC_SITE_URL must be the approved HTTPS origin https://smartstock-manager.pages.dev.");
}
const appUrl = new URL(androidAppUrl);
if (
  appUrl.protocol !== "https:" ||
  appUrl.origin !== siteUrl.origin ||
  appUrl.pathname !== "/downloads/smartstock.apk" ||
  appUrl.search ||
  appUrl.hash ||
  appUrl.username ||
  appUrl.password
) {
  throw new Error("VITE_ANDROID_APP_URL must use the configured website's exact /downloads/smartstock.apk path.");
}

const healthResponse = await fetch(new URL("/api/health", baseUrl), {
  signal: AbortSignal.timeout(30_000),
});
const failures = [];
if (!healthResponse.ok) failures.push(`API health returned HTTP ${healthResponse.status}.`);
const health = await healthResponse.json();
if (health.status !== "ok") failures.push("API health status is not ok.");
if (health.postgres?.configured === false) {
  failures.push("Production PostgreSQL URL is not configured in the backend.");
}
if (health.postgres?.connected !== true) failures.push("Production PostgreSQL is not connected.");

const allowedOrigins = [
  "https://localhost",
  "capacitor://localhost",
  "https://smartstock-manager.pages.dev",
];
for (const origin of allowedOrigins) {
  const response = await fetch(new URL("/api/auth/login", baseUrl), {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    failures.push(`Production CORS preflight failed for ${origin} (HTTP ${response.status}).`);
  }
  if (response.headers.get("access-control-allow-origin") !== origin) {
    failures.push(`Production API does not allow the configured origin ${origin}.`);
  }
  if (response.headers.get("access-control-allow-credentials") !== "true") {
    failures.push(`Production API does not allow credentialed requests for ${origin}.`);
  }
  const methods = (response.headers.get("access-control-allow-methods") || "")
    .split(",")
    .map((method) => method.trim().toUpperCase());
  if (!methods.includes("POST")) {
    failures.push(`Production CORS preflight does not allow POST for ${origin}.`);
  }
  const headers = (response.headers.get("access-control-allow-headers") || "")
    .split(",")
    .map((header) => header.trim().toLowerCase());
  if (!headers.includes("authorization") || !headers.includes("content-type")) {
    failures.push(`Production CORS preflight is missing required headers for ${origin}.`);
  }
}

const untrustedOrigin = "https://untrusted.invalid";
const untrustedResponse = await fetch(new URL("/api/auth/login", baseUrl), {
  method: "OPTIONS",
  headers: {
    Origin: untrustedOrigin,
    "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "authorization,content-type",
  },
  signal: AbortSignal.timeout(30_000),
});
if (untrustedResponse.headers.has("access-control-allow-origin")) {
  failures.push("Production API grants CORS access to an untrusted origin.");
}

if (failures.length) {
  throw new Error(`Production release blocked:\n- ${failures.join("\n- ")}`);
}

console.log("Production API, PostgreSQL, and Android CORS checks passed.");
