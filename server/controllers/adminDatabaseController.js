"use strict";

const asyncHandler = require("express-async-handler");
const database = require("../config/db");
const storeDatabase = require("../services/storeDatabase");
const { encryptSecret, decryptSecret } = require("../utils/secretVault");
const { parsePostgresCaCertificate } = require("../utils/postgresCa");
const logDiagnostic = require("../utils/diagnosticLog");

const { CURRENT_STORE_SCHEMA_VERSION } = storeDatabase;
const CONTROL_STORE_DATA_TABLES = [
  "items",
  "smartstock_sales",
  "smartstock_employees",
  "smartstock_expenses",
  "smartstock_supplier_payments",
  "smartstock_sales_targets",
];

async function ensureAdminDatabaseConfigTable() {
  await database.query(`
    CREATE TABLE IF NOT EXISTS smartstock_admin_database_configs (
      admin_id TEXT PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      schema_version TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function ensureLegacyStoreDatabaseConfigTable() {
  await database.query(`
    CREATE TABLE IF NOT EXISTS smartstock_tenant_database_configs (
      admin_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      schema_version TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (admin_id, store_id)
    )
  `);
  await database.query(`
    ALTER TABLE smartstock_tenant_database_configs
    ADD COLUMN IF NOT EXISTS schema_version TEXT
  `);
}

function getDatabaseIdentity(connectionString) {
  try {
    const parsed = new URL(connectionString);
    return JSON.stringify([
      parsed.hostname.toLowerCase(),
      parsed.port || "5432",
      decodeURIComponent(parsed.pathname.replace(/^\/+/, "")),
    ]);
  } catch {
    throw Object.assign(new Error("Invalid PostgreSQL connection string."), {
      statusCode: 400,
    });
  }
}

function redactDatabaseConnectionDetails(message, connectionString, parsedUrl) {
  const sensitiveValues = new Set([
    connectionString,
    parsedUrl.host,
    parsedUrl.hostname,
    parsedUrl.username,
    parsedUrl.password,
    parsedUrl.pathname,
  ]);
  for (const value of [parsedUrl.username, parsedUrl.password, parsedUrl.pathname]) {
    try {
      sensitiveValues.add(decodeURIComponent(value));
    } catch {
      sensitiveValues.add(value);
    }
  }

  let safeMessage = typeof message === "string" ? message : "unknown error";
  for (const value of sensitiveValues) {
    if (value) safeMessage = safeMessage.split(value).join("[redacted]");
  }
  return safeMessage
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, "[redacted connection URL]")
    .slice(0, 300);
}

async function hasExistingTenantDatabaseProfiles(adminId) {
  await ensureLegacyStoreDatabaseConfigTable();
  const { rows } = await database.query(
    `SELECT EXISTS (
       SELECT 1 FROM smartstock_tenant_database_configs WHERE admin_id = $1
     ) AS configured`,
    [adminId],
  );
  return Boolean(rows[0]?.configured);
}

async function hasControlStoreData(adminId) {
  for (const table of CONTROL_STORE_DATA_TABLES) {
    const tableResult = await database.query(
      "SELECT to_regclass($1) AS table_name",
      [`public.${table}`],
    );
    if (!tableResult.rows[0]?.table_name) continue;

    const dataResult = await database.query(
      `SELECT EXISTS (
         SELECT 1 FROM public.${table} WHERE admin_id::text = $1 LIMIT 1
       ) AS has_data`,
      [adminId],
    );
    if (dataResult.rows[0]?.has_data) return true;
  }
  return false;
}

function getAdminId(req) {
  const role = req.user?.role?.toLowerCase();
  const adminId = role === "superadmin"
    ? req.params?.adminId
    : req.user?.adminId || req.user?.id;
  if (!adminId || !["admin", "superadmin"].includes(role)) {
    throw Object.assign(new Error("Store administrator access only"), {
      statusCode: 403,
    });
  }
  if (String(adminId).length > 128) {
    throw Object.assign(new Error("A valid administrator ID is required"), {
      statusCode: 400,
    });
  }
  return String(adminId);
}

const getAdminDatabaseConfig = asyncHandler(async (req, res) => {
  const adminId = getAdminId(req);
  await ensureAdminDatabaseConfigTable();
  const { rows } = await database.query(
    `SELECT schema_version, updated_at
     FROM smartstock_admin_database_configs
     WHERE admin_id = $1`,
    [adminId],
  );
  const config = rows[0];
  res.json({
    configured: Boolean(config),
    schemaVersion: config?.schema_version || null,
    updatedAt: config?.updated_at || null,
  });
});

const saveAdminDatabaseConfig = asyncHandler(async (req, res) => {
  const adminId = getAdminId(req);
  const connectionString = req.body?.connectionString;
  if (typeof connectionString !== "string" || connectionString.length > 4096) {
    return res.status(400).json({ message: "Provide a valid PostgreSQL connection string." });
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(connectionString.trim());
  } catch {
    return res.status(400).json({ message: "Invalid PostgreSQL connection string." });
  }
  if (
    !["postgres:", "postgresql:"].includes(parsedUrl.protocol) ||
    !parsedUrl.hostname ||
    parsedUrl.pathname.replace(/^\/+/, "").length === 0
  ) {
    return res.status(400).json({ message: "Invalid PostgreSQL connection string." });
  }

  await ensureAdminDatabaseConfigTable();
  const { rows: existingConfigs } = await database.query(
    `SELECT ciphertext, iv, auth_tag
     FROM smartstock_admin_database_configs
     WHERE admin_id = $1`,
    [adminId],
  );
  const existingConfig = existingConfigs[0];
  let existingCaCertificate = null;
  if (existingConfig) {
    let storedConfig;
    try {
      storedConfig = JSON.parse(decryptSecret({
        ciphertext: existingConfig.ciphertext,
        iv: existingConfig.iv,
        authTag: existingConfig.auth_tag,
      }));
    } catch (error) {
      logDiagnostic("admin_database_config_decryption_failed", req, error);
      return res.status(503).json({
        message: "The stored administrator database configuration is unavailable.",
      });
    }
    let existingIdentity;
    try {
      existingIdentity = getDatabaseIdentity(storedConfig?.connectionString);
    } catch {
      return res.status(503).json({
        message: "The stored administrator database configuration is invalid.",
      });
    }
    if (
      typeof storedConfig?.connectionString !== "string" ||
      existingIdentity !==
        getDatabaseIdentity(connectionString.trim())
    ) {
      return res.status(409).json({
        message: "Changing the administrator database requires a data migration first.",
      });
    }
    existingCaCertificate = storedConfig.caCertificate || null;
  } else {
    if (await hasExistingTenantDatabaseProfiles(adminId)) {
      return res.status(409).json({
        message: "This admin has existing per-store databases. Migrate their data before switching to a shared database.",
      });
    }
    if (await hasControlStoreData(adminId)) {
      return res.status(409).json({
        message: "This admin has existing store data in the control database. Migrate it before activating a tenant database.",
      });
    }
  }

  let caCertificate;
  try {
    caCertificate = parsePostgresCaCertificate(
      req.body?.caCertificate ?? existingCaCertificate,
    );
  } catch (error) {
    return res.status(error.statusCode || 400).json({ message: error.message });
  }

  let pool;
  let verificationStage = "connection";
  try {
    pool = await storeDatabase.createVerifiedPool(connectionString.trim(), caCertificate);
    await pool.query("SELECT 1");
    verificationStage = "migrations";
    await storeDatabase.initializeStoreSchema(pool);
  } catch (error) {
    if (error.statusCode === 400 || error.statusCode === 409) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error("Admin database verification failed", {
      requestId: req.requestId || "unavailable",
      stage: verificationStage,
      code: typeof error?.code === "string" ? error.code : "unknown",
      message: redactDatabaseConnectionDetails(
        error?.message,
        connectionString.trim(),
        parsedUrl,
      ),
    });
    return res.status(400).json({
      message: "Could not verify or provision this database. Check the URL, CA certificate, and database permissions.",
    });
  } finally {
    if (pool) await pool.end();
  }

  const encrypted = encryptSecret(JSON.stringify({
    connectionString: connectionString.trim(),
    caCertificate,
  }));
  await database.query(
    `INSERT INTO smartstock_admin_database_configs
       (admin_id, ciphertext, iv, auth_tag, schema_version, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (admin_id) DO UPDATE SET
       ciphertext = EXCLUDED.ciphertext,
       iv = EXCLUDED.iv,
       auth_tag = EXCLUDED.auth_tag,
       schema_version = EXCLUDED.schema_version,
       updated_at = NOW()`,
    [
      adminId,
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      CURRENT_STORE_SCHEMA_VERSION,
    ],
  );
  await storeDatabase.invalidateAdminPools(adminId);

  res.json({
    success: true,
    configured: true,
    schemaVersion: CURRENT_STORE_SCHEMA_VERSION,
  });
});

const deleteAdminDatabaseConfig = asyncHandler(async (req, res) => {
  if (req.user?.role?.toLowerCase() !== "superadmin") {
    return res.status(403).json({ message: "Superadmin access only" });
  }
  const adminId = getAdminId(req);
  await ensureAdminDatabaseConfigTable();
  const result = await database.query(
    `DELETE FROM smartstock_admin_database_configs
     WHERE admin_id = $1
     RETURNING admin_id`,
    [adminId],
  );
  if (!result.rowCount) {
    return res.status(404).json({ message: "Administrator database profile not found." });
  }
  await storeDatabase.invalidateAdminPools(adminId);
  return res.json({ success: true, adminId, configured: false });
});

module.exports = {
  getAdminDatabaseConfig,
  saveAdminDatabaseConfig,
  deleteAdminDatabaseConfig,
};
