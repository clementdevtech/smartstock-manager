"use strict";

const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { lookup } = require("node:dns/promises");
const { Pool } = require("pg");
const { query: controlQuery } = require("../config/db");
const { decryptSecret } = require("../utils/secretVault");
const { createPostgresTlsOptions } = require("../utils/postgresCa");

const INVENTORY_SCHEMA_VERSION = "001_inventory";
const SALES_SCHEMA_VERSION = "002_sales";
const OPERATIONS_SCHEMA_VERSION = "003_operations";
const MIGRATIONS_TABLE = "smartstock_schema_migrations";
const STORE_MIGRATIONS_DIR = path.join(__dirname, "..", "migrations", "store");
const STORE_MIGRATIONS = fs.readdirSync(STORE_MIGRATIONS_DIR)
  .filter((name) => /^\d{3}_[a-z0-9_-]+\.sql$/i.test(name))
  .sort()
  .map((name) => ({
    version: name.replace(/\.sql$/i, ""),
    sql: fs.readFileSync(path.join(STORE_MIGRATIONS_DIR, name), "utf8"),
  }));
const CURRENT_STORE_SCHEMA_VERSION = STORE_MIGRATIONS[STORE_MIGRATIONS.length - 1]?.version;

function isPublicAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0)
    );
  }
  if (version === 6) {
    const first = parseInt(address.split(":")[0] || "0", 16);
    return first >= 0x2000 && first <= 0x3fff &&
      !address.toLowerCase().startsWith("2001:db8:");
  }
  return false;
}

function createStoreDatabaseService({
  controlQuery: queryControl = controlQuery,
  PoolClass = Pool,
  lookupHost = lookup,
  decrypt = decryptSecret,
} = {}) {
  const pools = new Map();
  const pendingPools = new Map();
  let controlSchemaReady;
  let adminConfigSchemaReady;
  let controlStorePreferencesSchemaReady;
  let controlInventoryOptionsSchemaReady;
  const adminDatabaseChecks = new Map();
  const adminsRequiringDatabase = new Set();

  function getPoolKey(adminId, storeId) {
    return `store:${String(adminId)}:${String(storeId)}`;
  }

  function getAdminPoolKey(adminId) {
    return `admin:${String(adminId)}`;
  }

  async function ensureControlConfigTable() {
    if (!controlSchemaReady) {
      controlSchemaReady = (async () => {
        await queryControl(`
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
        await queryControl(`
          ALTER TABLE smartstock_tenant_database_configs
          ADD COLUMN IF NOT EXISTS schema_version TEXT
        `);
      })().catch((error) => {
        controlSchemaReady = null;
        throw error;
      });
    }
    await controlSchemaReady;
  }

  async function ensureAdminDatabaseConfigTable() {
    if (!adminConfigSchemaReady) {
      adminConfigSchemaReady = queryControl(`
        CREATE TABLE IF NOT EXISTS smartstock_admin_database_configs (
          admin_id TEXT PRIMARY KEY,
          ciphertext TEXT NOT NULL,
          iv TEXT NOT NULL,
          auth_tag TEXT NOT NULL,
          schema_version TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `).catch((error) => {
        adminConfigSchemaReady = null;
        throw error;
      });
    }
    await adminConfigSchemaReady;
  }

  async function isStoreDatabaseConfigured(adminId, storeId) {
    if (!adminId || !storeId) return false;
    await ensureAdminDatabaseConfigTable();
    const adminConfig = await queryControl(
      `SELECT 1 FROM smartstock_admin_database_configs WHERE admin_id = $1`,
      [String(adminId)],
    );
    if (adminConfig.rows.length) return true;

    await ensureControlConfigTable();
    const storeConfig = await queryControl(
      `SELECT 1 FROM smartstock_tenant_database_configs
       WHERE admin_id = $1 AND store_id = $2`,
      [String(adminId), String(storeId)],
    );
    return storeConfig.rows.length > 0;
  }

  async function ensureControlStorePreferencesSchema() {
    if (!controlStorePreferencesSchemaReady) {
      controlStorePreferencesSchemaReady = queryControl(`
        CREATE TABLE IF NOT EXISTS smartstock_store_preferences (
          admin_id TEXT NOT NULL,
          store_id TEXT NOT NULL,
          business_type TEXT NOT NULL DEFAULT 'retail'
            CHECK (business_type IN ('retail', 'pharmacy', 'restaurant', 'hotel', 'wholesale', 'electronics', 'hardware')),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (admin_id, store_id)
        )
      `).then(async () => {
        const migration = STORE_MIGRATIONS.find(
          ({ version }) => version === "011_hotel_business_profile"
        );
        if (!migration) throw new Error("Hotel business profile migration is missing");
        await queryControl(migration.sql);
      }).catch((error) => {
        controlStorePreferencesSchemaReady = null;
        throw error;
      });
    }
    await controlStorePreferencesSchemaReady;
  }

  async function ensureControlInventoryOptionsSchema() {
    if (!controlInventoryOptionsSchemaReady) {
      const migrations = STORE_MIGRATIONS.filter(
        ({ version }) => [
          "004_inventory_options_and_preferences",
          "011_hotel_business_profile",
        ].includes(version)
      );
      if (migrations.length !== 2) {
        throw new Error("Store inventory options migrations are missing");
      }
      controlInventoryOptionsSchemaReady = migrations.reduce(
        (pending, migration) => pending.then(() => queryControl(migration.sql)),
        Promise.resolve(),
      ).catch((error) => {
        controlInventoryOptionsSchemaReady = null;
        throw error;
      });
    }
    await controlInventoryOptionsSchemaReady;
  }

  async function createVerifiedPool(connectionString, caCertificate = null) {
    let parsed;
    try {
      parsed = new URL(connectionString);
    } catch {
      throw Object.assign(new Error("Invalid PostgreSQL connection string"), {
        statusCode: 400,
      });
    }

    if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname) {
      throw Object.assign(new Error("Only PostgreSQL connection strings are supported"), {
        statusCode: 400,
      });
    }

    const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
    let addresses;
    try {
      addresses = net.isIP(hostname)
        ? [{ address: hostname }]
        : await lookupHost(hostname, { all: true, verbatim: true });
    } catch {
      throw Object.assign(new Error("Could not resolve the database host"), {
        statusCode: 400,
      });
    }
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      throw Object.assign(new Error("Database host must resolve only to public IP addresses"), {
        statusCode: 400,
      });
    }

    let user;
    let password;
    let database;
    try {
      user = decodeURIComponent(parsed.username);
      password = decodeURIComponent(parsed.password);
      database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    } catch {
      throw Object.assign(new Error("Invalid PostgreSQL connection string"), {
        statusCode: 400,
      });
    }
    if (!user || !database) {
      throw Object.assign(new Error("PostgreSQL username and database are required"), {
        statusCode: 400,
      });
    }

    const address = addresses[0].address;
    const ssl = createPostgresTlsOptions(
      caCertificate,
      net.isIP(hostname) ? undefined : hostname,
    );
    return new PoolClass({
      host: address,
      port: Number(parsed.port) || 5432,
      user,
      password,
      database,
      ssl,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      max: 5,
      application_name: "SmartStock store database",
    });
  }

  async function initializeStoreSchema(pool) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(713490122, 1)");
      const migrationTable = await client.query(
        "SELECT to_regclass('public.smartstock_schema_migrations') AS table_name",
      );
      if (!migrationTable.rows[0]?.table_name) {
        const existingTables = await client.query(`
          SELECT table_name
          FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE'
          LIMIT 1
        `);
        if (existingTables.rows.length) {
          throw Object.assign(
            new Error("Store database must be empty before first-time provisioning"),
            { statusCode: 409 },
          );
        }
        await client.query(`
          CREATE TABLE ${MIGRATIONS_TABLE} (
            version TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
      }

      const applied = await client.query(
        `SELECT version FROM ${MIGRATIONS_TABLE} ORDER BY version`,
      );
      const versions = applied.rows.map(({ version }) => version);
      const expectedVersions = STORE_MIGRATIONS
        .slice(0, versions.length)
        .map((migration) => migration.version);
      if (versions.some((version, index) => version !== expectedVersions[index])) {
        throw Object.assign(
          new Error("Store database has an unsupported schema version"),
          { statusCode: 409 },
        );
      }

      if (!versions.length) {
        const existingTables = await client.query(`
          SELECT table_name
          FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE'
            AND table_name <> $1
          LIMIT 1
        `, [MIGRATIONS_TABLE]);
        if (existingTables.rows.length) {
          throw Object.assign(
            new Error("Store database has data or an unsupported schema; no changes were made"),
            { statusCode: 409 },
          );
        }
      }

      for (const migration of STORE_MIGRATIONS.slice(versions.length)) {
        await client.query(migration.sql);
        await client.query(
          `INSERT INTO ${MIGRATIONS_TABLE} (version) VALUES ($1)`,
          [migration.version],
        );
      }

      for (const requiredTable of [
        "items",
        "smartstock_sales",
        "smartstock_employees",
        "smartstock_expenses",
        "smartstock_supplier_payments",
        "smartstock_sales_targets",
        "smartstock_scanner_history",
      ]) {
        const table = await client.query(
          "SELECT to_regclass($1) AS table_name",
          [`public.${requiredTable}`],
        );
        if (!table.rows[0]?.table_name) {
          throw Object.assign(new Error("Store database schema is incomplete"), {
            statusCode: 409,
          });
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function createAndCachePool({
    key,
    adminId,
    storeId,
    connectionString,
    caCertificate,
    schemaVersion,
    updateSchemaVersion,
  }) {
    const pool = await createVerifiedPool(connectionString, caCertificate);
    try {
      await initializeStoreSchema(pool);
      if (schemaVersion !== CURRENT_STORE_SCHEMA_VERSION) {
        await updateSchemaVersion();
      }
      pool.on("error", (error) => {
        if (pools.get(key) === pool) {
          pools.delete(key);
          pool.end().catch((closeError) => {
            console.warn(
              `Store database pool cleanup failed for ${storeId || adminId}:`,
              closeError.message,
            );
          });
        }
        console.warn(
          `Store database connection failed for ${storeId || adminId}:`,
          error.code || "connection error",
        );
      });
      pools.set(key, pool);
      return pool;
    } catch (error) {
      await pool.end().catch(() => {});
      throw error;
    }
  }

  async function loadAdminDatabasePool(adminId) {
    const id = String(adminId);
    const key = getAdminPoolKey(adminId);
    if (pendingPools.has(key)) return pendingPools.get(key);
    const checked = adminDatabaseChecks.get(id);

    const pending = (async () => {
      await ensureAdminDatabaseConfigTable();
      const result = await queryControl(
        `SELECT ciphertext, iv, auth_tag, schema_version, updated_at
         FROM smartstock_admin_database_configs
         WHERE admin_id = $1`,
        [id],
      );
      const config = result.rows[0];
      if (!config) {
        if (adminsRequiringDatabase.has(id)) {
          throw Object.assign(
            new Error("Configured administrator database is unavailable; refusing to switch databases."),
            {
              statusCode: 503,
              code: "ADMIN_DATABASE_UNAVAILABLE",
              publicMessage: "This store's configured administrator database is unavailable. Ask a Super Admin to restore or verify its database profile.",
            },
          );
        }
        adminDatabaseChecks.delete(id);
        return null;
      }

      const updatedAt = String(config.updated_at || "");
      const existingPool = pools.get(key);
      if (existingPool && checked?.updatedAt === updatedAt) {
        adminDatabaseChecks.set(id, { updatedAt });
        return existingPool;
      }
      if (existingPool) {
        pools.delete(key);
        await existingPool.end();
      }

      let storedConfig;
      try {
        storedConfig = JSON.parse(decrypt({
          ciphertext: config.ciphertext,
          iv: config.iv,
          authTag: config.auth_tag,
        }));
      } catch {
        throw new Error("Stored administrator database configuration is invalid.");
      }
      if (
        !storedConfig ||
        typeof storedConfig.connectionString !== "string" ||
        (storedConfig.caCertificate !== null &&
          typeof storedConfig.caCertificate !== "string")
      ) {
        throw new Error("Stored administrator database configuration is invalid.");
      }

      const pool = await createAndCachePool({
        key,
        adminId,
        connectionString: storedConfig.connectionString,
        caCertificate: storedConfig.caCertificate,
        schemaVersion: config.schema_version,
        updateSchemaVersion: () => queryControl(
          `UPDATE smartstock_admin_database_configs
           SET schema_version = $1
           WHERE admin_id = $2`,
          [CURRENT_STORE_SCHEMA_VERSION, id],
        ),
      });
      adminsRequiringDatabase.add(id);
      adminDatabaseChecks.set(id, { updatedAt });
      return pool;
    })();

    pendingPools.set(key, pending);
    try {
      return await pending;
    } finally {
      if (pendingPools.get(key) === pending) pendingPools.delete(key);
    }
  }

  async function loadLegacyStorePool(adminId, storeId) {
    const key = getPoolKey(adminId, storeId);
    if (pools.has(key)) return pools.get(key);
    if (pendingPools.has(key)) return pendingPools.get(key);

    const pending = (async () => {
      await ensureControlConfigTable();
      const result = await queryControl(
        `SELECT ciphertext, iv, auth_tag, schema_version
         FROM smartstock_tenant_database_configs
         WHERE admin_id = $1 AND store_id = $2`,
        [String(adminId), String(storeId)],
      );
      const config = result.rows[0];
      if (!config) return null;

      const decryptedConfig = decrypt({
        ciphertext: config.ciphertext,
        iv: config.iv,
        authTag: config.auth_tag,
      });
      let connectionString = decryptedConfig;
      let caCertificate = null;
      try {
        const parsedConfig = JSON.parse(decryptedConfig);
        if (typeof parsedConfig?.connectionString === "string") {
          connectionString = parsedConfig.connectionString;
          caCertificate = parsedConfig.caCertificate || null;
        }
      } catch {
        // Existing per-store profiles contain only the encrypted URL.
      }
      return createAndCachePool({
        key,
        adminId,
        storeId,
        connectionString,
        caCertificate,
        schemaVersion: config.schema_version,
        updateSchemaVersion: () => queryControl(
          `UPDATE smartstock_tenant_database_configs
           SET schema_version = $1, updated_at = NOW()
           WHERE admin_id = $2 AND store_id = $3`,
          [CURRENT_STORE_SCHEMA_VERSION, String(adminId), String(storeId)],
        ),
      });
    })();

    pendingPools.set(key, pending);
    try {
      return await pending;
    } finally {
      if (pendingPools.get(key) === pending) pendingPools.delete(key);
    }
  }

  async function getStorePool(adminId, storeId) {
    if (!adminId || !storeId) {
      throw Object.assign(new Error("Store identity is required for database routing"), {
        statusCode: 400,
      });
    }

    const adminPool = await loadAdminDatabasePool(adminId);
    if (adminPool) return adminPool;
    const legacyPool = await loadLegacyStorePool(adminId, storeId);
    if (legacyPool) return legacyPool;
    throw Object.assign(
      new Error("Store setup is incomplete. The administrator must configure the store database first."),
      { statusCode: 409, code: "STORE_DATABASE_NOT_CONFIGURED" },
    );
  }

  async function queryForStore(adminId, storeId, sql, params = []) {
    const pool = await getStorePool(adminId, storeId);
    return pool.query(sql, params);
  }

  async function withStoreTransaction(adminId, storeId, callback) {
    const storePool = await getStorePool(adminId, storeId);
    const client = await storePool.connect();
    let transactionStarted = false;
    try {
      await client.query("BEGIN");
      transactionStarted = true;
      const result = await callback(client);
      await client.query("COMMIT");
      transactionStarted = false;
      return result;
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          console.error("Store database transaction rollback failed:", rollbackError.message);
        }
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async function invalidateStorePool(adminId, storeId) {
    const key = getPoolKey(adminId, storeId);
    const pending = pendingPools.get(key);
    if (pending) await pending.catch(() => null);
    const pool = pools.get(key);
    if (!pool) return;
    pools.delete(key);
    await pool.end();
  }

  async function invalidateAdminPools(adminId) {
    const id = String(adminId);
    const keyPrefixes = [getAdminPoolKey(id), `store:${id}:`];
    const pending = [...pendingPools.entries()]
      .filter(([key]) => keyPrefixes.some((prefix) =>
        prefix.endsWith(":") ? key.startsWith(prefix) : key === prefix
      ))
      .map(([, promise]) => promise.catch(() => null));
    await Promise.all(pending);

    const poolsToClose = [];
    for (const [key, pool] of pools) {
      if (keyPrefixes.some((prefix) =>
        prefix.endsWith(":") ? key.startsWith(prefix) : key === prefix
      )) {
        pools.delete(key);
        poolsToClose.push(pool);
      }
    }
    adminDatabaseChecks.delete(id);
    await Promise.all(poolsToClose.map((pool) => pool.end()));
  }

  async function closeStorePools() {
    await Promise.allSettled([...pendingPools.values()]);
    const currentPools = [...pools.values()];
    pools.clear();
    adminDatabaseChecks.clear();
    adminsRequiringDatabase.clear();
    await Promise.all(currentPools.map((pool) => pool.end()));
  }

  return {
    createVerifiedPool,
    initializeStoreSchema,
    ensureControlStorePreferencesSchema,
    ensureControlInventoryOptionsSchema,
    getStorePool,
    isStoreDatabaseConfigured,
    queryForStore,
    withStoreTransaction,
    invalidateStorePool,
    invalidateAdminPools,
    closeStorePools,
  };
}

module.exports = {
  ...createStoreDatabaseService(),
  createStoreDatabaseService,
  INVENTORY_SCHEMA_VERSION,
  SALES_SCHEMA_VERSION,
  OPERATIONS_SCHEMA_VERSION,
  CURRENT_STORE_SCHEMA_VERSION,
};
