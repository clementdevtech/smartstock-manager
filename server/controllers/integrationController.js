const asyncHandler = require("express-async-handler");
const { query } = require("../config/db");
const { encryptSecret, decryptSecret } = require("../utils/secretVault");
const { parsePostgresCaCertificate } = require("../utils/postgresCa");
const storeDatabase = require("../services/storeDatabase");

const PROVIDER_FIELDS = {
  mpesa: ["consumerKey", "consumerSecret", "shortcode", "passkey", "callbackUrl"],
  stripe: ["secretKey", "webhookSecret", "successUrl", "cancelUrl"],
  paystack: ["secretKey", "callbackUrl"],
  pesapal: ["consumerKey", "consumerSecret", "ipnId", "callbackUrl"],
};

function getTenant(req) {
  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId;
  if (!adminId || !storeId) {
    throw Object.assign(new Error("A store is required to manage integrations"), {
      statusCode: 400,
    });
  }
  return { adminId: String(adminId), storeId: String(storeId) };
}

async function ensureTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS smartstock_store_integrations (
      admin_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (admin_id, store_id, provider)
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS smartstock_admin_database_configs (
      admin_id TEXT PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      schema_version TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query(`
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
  await query(`
    ALTER TABLE smartstock_tenant_database_configs
    ADD COLUMN IF NOT EXISTS schema_version TEXT
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS smartstock_platform_integrations (
      provider TEXT PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

const getIntegrations = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  await ensureTable();
  const { rows } = await query(
    `SELECT provider, updated_at
     FROM smartstock_store_integrations
     WHERE admin_id = $1 AND store_id = $2`,
    [tenant.adminId, tenant.storeId]
  );
  const configured = new Set(rows.map((row) => row.provider));
  res.json({
    providers: Object.keys(PROVIDER_FIELDS).map((provider) => ({
      provider,
      configured: configured.has(provider),
      updatedAt: rows.find((row) => row.provider === provider)?.updated_at || null,
    })),
  });
});

const saveIntegration = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const { provider } = req.params;
  const fields = PROVIDER_FIELDS[provider];
  const secrets = req.body?.secrets;
  if (!fields || !secrets || typeof secrets !== "object" || Array.isArray(secrets)) {
    return res.status(400).json({ message: "Unsupported provider or invalid secrets" });
  }
  for (const [key, value] of Object.entries(secrets)) {
    if (!fields.includes(key) || typeof value !== "string" || value.length > 4096) {
      return res.status(400).json({ message: "Invalid provider credential fields" });
    }
  }
  if (!fields.every((field) => typeof secrets[field] === "string" && secrets[field].trim())) {
    return res.status(400).json({ message: "Provide every required credential for this provider" });
  }

  await ensureTable();
  const encrypted = encryptSecret(JSON.stringify(secrets));
  await query(
    `INSERT INTO smartstock_store_integrations
       (admin_id, store_id, provider, ciphertext, iv, auth_tag, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (admin_id, store_id, provider) DO UPDATE SET
       ciphertext = EXCLUDED.ciphertext,
       iv = EXCLUDED.iv,
       auth_tag = EXCLUDED.auth_tag,
       updated_at = NOW()`,
    [tenant.adminId, tenant.storeId, provider,
      encrypted.ciphertext, encrypted.iv, encrypted.authTag]
  );
  res.json({ success: true, provider, configured: true });
});

const getPlatformIntegrations = asyncHandler(async (_req, res) => {
  await ensureTable();
  const { rows } = await query(
    `SELECT provider, updated_at FROM smartstock_platform_integrations`
  );
  const configured = new Set(rows.map((row) => row.provider));
  res.json({
    providers: Object.keys(PROVIDER_FIELDS).map((provider) => ({
      provider,
      configured: configured.has(provider),
      updatedAt: rows.find((row) => row.provider === provider)?.updated_at || null,
    })),
  });
});

const savePlatformIntegration = asyncHandler(async (req, res) => {
  const { provider } = req.params;
  const fields = PROVIDER_FIELDS[provider];
  const secrets = req.body?.secrets;
  if (!fields || !secrets || typeof secrets !== "object" || Array.isArray(secrets)) {
    return res.status(400).json({ message: "Unsupported provider or invalid secrets" });
  }
  for (const [key, value] of Object.entries(secrets)) {
    if (!fields.includes(key) || typeof value !== "string" || value.length > 4096) {
      return res.status(400).json({ message: "Invalid provider credential fields" });
    }
  }
  if (!fields.every((field) => typeof secrets[field] === "string" && secrets[field].trim())) {
    return res.status(400).json({ message: "Provide every required credential for this provider" });
  }

  await ensureTable();
  const encrypted = encryptSecret(JSON.stringify(secrets));
  await query(
    `INSERT INTO smartstock_platform_integrations
       (provider, ciphertext, iv, auth_tag, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (provider) DO UPDATE SET
       ciphertext = EXCLUDED.ciphertext,
       iv = EXCLUDED.iv,
       auth_tag = EXCLUDED.auth_tag,
       updated_at = NOW()`,
    [provider, encrypted.ciphertext, encrypted.iv, encrypted.authTag]
  );
  res.json({ success: true, provider, configured: true });
});

const getStoreDatabaseConfigs = asyncHandler(async (_req, res) => {
  await ensureTable();
  const { rows } = await query(`
    SELECT s.id::text AS "storeId",
           s.name AS "storeName",
           s.admin_id::text AS "adminId",
           u.email AS "adminEmail",
           c.updated_at AS "updatedAt",
           (c.store_id IS NOT NULL) AS "storeDatabaseConfigured",
           admin_config.updated_at AS "adminDatabaseUpdatedAt",
           (admin_config.admin_id IS NOT NULL) AS "adminDatabaseConfigured",
           (c.store_id IS NOT NULL OR admin_config.admin_id IS NOT NULL) AS configured,
           (c.schema_version IS NOT NULL) AS "inventoryRoutingEnabled",
           COALESCE(c.schema_version >= $1, false) AS "salesRoutingEnabled",
           COALESCE(c.schema_version >= $1, false) AS "salesReportingRoutingEnabled",
           COALESCE(c.schema_version >= $1, false) AS "salesExportRoutingEnabled",
           COALESCE(c.schema_version >= $1, false) AS "backupRoutingEnabled",
           COALESCE(c.schema_version >= $2, false) AS "expenseRoutingEnabled",
           COALESCE(c.schema_version >= $2, false) AS "employeeRoutingEnabled",
           COALESCE(c.schema_version >= $2, false) AS "supplierPaymentRoutingEnabled",
           COALESCE(c.schema_version >= $2, false) AS "targetRoutingEnabled",
           false AS "operationalRoutingEnabled"
    FROM stores s
    LEFT JOIN users u ON u.id::text = s.admin_id::text
    LEFT JOIN smartstock_tenant_database_configs c
      ON c.admin_id = s.admin_id::text
      AND c.store_id = s.id::text
    LEFT JOIN smartstock_admin_database_configs admin_config
      ON admin_config.admin_id = s.admin_id::text
    ORDER BY s.name, s.id
  `, [storeDatabase.SALES_SCHEMA_VERSION, storeDatabase.OPERATIONS_SCHEMA_VERSION]);
  res.json({
    stores: rows,
  });
});

const getAdminDatabaseConfigs = asyncHandler(async (_req, res) => {
  await ensureTable();
  const { rows } = await query(`
    SELECT u.id::text AS "adminId",
           u.name AS "adminName",
           u.email AS "adminEmail",
           COUNT(s.id)::int AS "storeCount",
           (c.admin_id IS NOT NULL) AS configured,
           c.updated_at AS "updatedAt"
    FROM users u
    LEFT JOIN stores s ON s.admin_id::text = u.id::text
    LEFT JOIN smartstock_admin_database_configs c
      ON c.admin_id = u.id::text
    WHERE LOWER(u.role) = 'admin'
    GROUP BY u.id, u.name, u.email, c.admin_id, c.updated_at
    ORDER BY u.name, u.id
  `);
  res.json({ admins: rows });
});

const saveTenantDatabase = asyncHandler(async (req, res) => {
  const storeId = String(req.params.storeId || "").trim();
  if (!storeId || storeId.length > 128) {
    return res.status(400).json({ message: "A valid store ID is required" });
  }

  const connectionString = req.body?.connectionString;
  if (typeof connectionString !== "string" || connectionString.length > 4096) {
    return res.status(400).json({ message: "Provide a valid PostgreSQL connection string" });
  }

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    return res.status(400).json({ message: "Invalid PostgreSQL connection string" });
  }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname) {
    return res.status(400).json({ message: "Only PostgreSQL connection strings are supported" });
  }

  await ensureTable();
  const storeResult = await query(
    `SELECT id::text AS store_id, admin_id::text AS admin_id
     FROM stores
     WHERE id::text = $1`,
    [storeId]
  );
  const store = storeResult.rows[0];
  if (!store) {
    return res.status(404).json({ message: "Store not found" });
  }

  const existingConfigResult = await query(
    `SELECT ciphertext, iv, auth_tag
     FROM smartstock_tenant_database_configs
     WHERE admin_id = $1 AND store_id = $2`,
    [store.admin_id, store.store_id],
  );
  let existingCaCertificate = null;
  const existingConfig = existingConfigResult.rows[0];
  if (existingConfig) {
    let savedValue;
    try {
      savedValue = decryptSecret({
        ciphertext: existingConfig.ciphertext,
        iv: existingConfig.iv,
        authTag: existingConfig.auth_tag,
      });
    } catch {
      return res.status(503).json({
        message: "The stored store database profile is unavailable.",
      });
    }

    try {
      const savedConfig = JSON.parse(savedValue);
      if (typeof savedConfig?.caCertificate === "string") {
        existingCaCertificate = savedConfig.caCertificate;
      }
    } catch {
      // Older per-store profiles contain only the encrypted connection URL.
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
  try {
    pool = await storeDatabase.createVerifiedPool(connectionString, caCertificate);
    await pool.query("SELECT 1");
    await storeDatabase.initializeStoreSchema(pool);
  } catch (error) {
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return res.status(400).json({
      message: "Could not verify or provision this database. Check the URL, TLS certificate, and database permissions.",
    });
  } finally {
    if (pool) await pool.end();
  }

  const encrypted = encryptSecret(JSON.stringify({
    connectionString: connectionString.trim(),
    caCertificate,
  }));
  await query(
    `INSERT INTO smartstock_tenant_database_configs
       (admin_id, store_id, ciphertext, iv, auth_tag, schema_version, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (admin_id, store_id) DO UPDATE SET
       ciphertext = EXCLUDED.ciphertext,
       iv = EXCLUDED.iv,
       auth_tag = EXCLUDED.auth_tag,
       schema_version = EXCLUDED.schema_version,
       updated_at = NOW()`,
    [store.admin_id, store.store_id,
      encrypted.ciphertext, encrypted.iv, encrypted.authTag,
      storeDatabase.CURRENT_STORE_SCHEMA_VERSION]
  );
  await storeDatabase.invalidateStorePool(store.admin_id, store.store_id);
  res.json({
    success: true,
    storeId: store.store_id,
    configured: true,
    inventoryRoutingEnabled: true,
    salesRoutingEnabled: true,
    salesReportingRoutingEnabled: true,
    salesExportRoutingEnabled: true,
    backupRoutingEnabled: true,
    expenseRoutingEnabled: true,
    employeeRoutingEnabled: true,
    supplierPaymentRoutingEnabled: true,
    targetRoutingEnabled: true,
    operationalRoutingEnabled: false,
  });
});

const deleteTenantDatabase = asyncHandler(async (req, res) => {
  const storeId = String(req.params.storeId || "").trim();
  if (!storeId || storeId.length > 128) {
    return res.status(400).json({ message: "A valid store ID is required" });
  }

  await ensureTable();
  const storeResult = await query(
    `SELECT id::text AS store_id, admin_id::text AS admin_id
     FROM stores
     WHERE id::text = $1`,
    [storeId],
  );
  const store = storeResult.rows[0];
  if (!store) return res.status(404).json({ message: "Store not found" });

  const deleted = await query(
    `DELETE FROM smartstock_tenant_database_configs
     WHERE admin_id = $1 AND store_id = $2
     RETURNING store_id`,
    [store.admin_id, store.store_id],
  );
  if (!deleted.rowCount) {
    return res.status(404).json({ message: "Store database profile not found" });
  }

  await storeDatabase.invalidateStorePool(store.admin_id, store.store_id);
  return res.json({
    success: true,
    storeId: store.store_id,
    configured: false,
  });
});

module.exports = {
  getIntegrations,
  saveIntegration,
  getStoreDatabaseConfigs,
  getAdminDatabaseConfigs,
  getPlatformIntegrations,
  savePlatformIntegration,
  saveTenantDatabase,
  deleteTenantDatabase,
};
