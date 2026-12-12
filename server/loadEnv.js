const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const dotenv = require("dotenv");

const ENV_ALIASES = {
  JWT_SECRET: ["SMARTSTOCK_JWT_SECRET", "JWT_SECRET"],
  DATABASE_URL: ["SMARTSTOCK_DATABASE_URL", "DATABASE_URL"],
  CLIENT_ORIGIN: ["SMARTSTOCK_CLIENT_ORIGIN", "CLIENT_ORIGIN"],
  CLOUDINARY_CLOUD_NAME: ["SMARTSTOCK_CLOUDINARY_CLOUD_NAME", "CLOUDINARY_CLOUD_NAME"],
  CLOUDINARY_API_KEY: ["SMARTSTOCK_CLOUDINARY_API_KEY", "CLOUDINARY_API_KEY"],
  CLOUDINARY_API_SECRET: ["SMARTSTOCK_CLOUDINARY_API_SECRET", "CLOUDINARY_API_SECRET"],
  ZOHO_ACCOUNTS_HOST: ["ZOHO_ACCOUNTS_HOST"],
  ZOHO_CLIENT_ID: ["ZOHO_CLIENT_ID"],
  ZOHO_CLIENT_SECRET: ["ZOHO_CLIENT_SECRET"],
  ZOHO_FROM: ["ZOHO_FROM"],
  ZOHO_MAIL_HOST: ["ZOHO_MAIL_HOST"],
  ZOHO_REDIRECT_URI: ["ZOHO_REDIRECT_URI"],
  ZOHO_REFRESH_TOKEN: ["ZOHO_REFRESH_TOKEN"],
  POSTGRES_ONLINE: ["SMARTSTOCK_POSTGRES_ONLINE", "POSTGRES_ONLINE"],
  PGSSL: ["SMARTSTOCK_PGSSL", "PGSSL"],
  PGSSL_CA: ["SMARTSTOCK_PGSSL_CA", "PGSSL_CA"],
  PGSSL_REJECT_UNAUTHORIZED: ["SMARTSTOCK_PGSSL_REJECT_UNAUTHORIZED", "PGSSL_REJECT_UNAUTHORIZED"],
};

function pickFirst(...keys) {
  for (const key of keys) {
    const value = process.env[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }
  return null;
}

function applyAliases() {
  for (const [targetKey, sourceKeys] of Object.entries(ENV_ALIASES)) {
    const value = pickFirst(...sourceKeys);
    if (value !== null) {
      process.env[targetKey] = value;
    }
  }
}

module.exports = function loadEnv() {
  const explicitEnvPath = process.env.SMARTSTOCK_ENV_PATH || process.env.ENV_PATH;
  const envPath = explicitEnvPath || path.join(__dirname, ".env");
  const isElectron = process.env.ELECTRON_RUN === "true";
  if (explicitEnvPath && !fs.existsSync(envPath)) {
    throw new Error(`Configured env file not found: ${explicitEnvPath}`);
  }
  if (fs.existsSync(envPath)) {
    const parsedEnv = dotenv.config({ path: envPath }).parsed || {};
    if (isElectron && process.env.SMARTSTOCK_DATABASE_MODE === "sqlite") {
      delete process.env.SMARTSTOCK_DATABASE_URL;
      delete process.env.DATABASE_URL;
    } else if (
      isElectron &&
      process.env.SMARTSTOCK_DEV_MODE === "true"
    ) {
      const developmentDatabaseUrl =
        parsedEnv.SMARTSTOCK_DATABASE_URL || parsedEnv.DATABASE_URL;
      if (developmentDatabaseUrl?.trim()) {
        process.env.SMARTSTOCK_DATABASE_URL = developmentDatabaseUrl;
        process.env.DATABASE_URL = developmentDatabaseUrl;
      }
    }
  }

  applyAliases();

  const jwtSecret = pickFirst("SMARTSTOCK_JWT_SECRET", "JWT_SECRET");
  const databaseUrl = pickFirst("SMARTSTOCK_DATABASE_URL", "DATABASE_URL");

  if (databaseUrl) {
    let parsedDatabaseUrl;
    try {
      parsedDatabaseUrl = new URL(databaseUrl);
    } catch {
      throw new Error("Invalid DATABASE_URL. Provide a valid PostgreSQL connection URL.");
    }

    if (
      !["postgres:", "postgresql:"].includes(parsedDatabaseUrl.protocol) ||
      !parsedDatabaseUrl.hostname ||
      parsedDatabaseUrl.pathname.replace(/^\/+/, "").length === 0
    ) {
      throw new Error("Invalid DATABASE_URL. Provide a valid PostgreSQL connection URL.");
    }
  }

  if (!jwtSecret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "Missing JWT_SECRET. Configure SMARTSTOCK_JWT_SECRET through the desktop secure setup or a deployment secret manager."
      );
    }

    if (isElectron) {
      throw new Error(
        "Missing JWT_SECRET in the Electron backend environment. Complete desktop secure setup before starting the backend."
      );
    }

    process.env.JWT_SECRET = crypto.randomBytes(48).toString("base64url");
    console.warn("⚠️ JWT_SECRET missing in development; generated ephemeral secret.");
  }
};
