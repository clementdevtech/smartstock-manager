"use strict";

const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { lookup } = require("node:dns/promises");
const { Pool } = require("pg");
const { query: controlQuery, getPool: getControlPool } = require("../config/db");
const { decryptSecret } = require("../utils/secretVault");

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
  controlPool: controlPoolGetter = getControlPool,
  PoolClass = Pool,
  lookupHost = lookup,
  decrypt = decryptSecret,
} = {}) {
  const pools = new Map();
  const pendingPools = new Map();
  let controlSchemaReady;
  let controlOperationsSchemaReady;
  let controlStorePreferencesSchemaReady;
  let controlInventoryOptionsSchemaReady;

  function getPoolKey(adminId, storeId) {
    return `${String(adminId)}:${String(storeId)}`;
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

  async function ensureControlOperationsSchema() {
    if (!controlOperationsSchemaReady) {
      const migration = STORE_MIGRATIONS.find(
        ({ version }) => version === OPERATIONS_SCHEMA_VERSION
      );
      if (!migration) {
        throw new Error("Store operations schema migration is missing");
      }
      controlOperationsSchemaReady = queryControl(migration.sql).catch((error) => {
        controlOperationsSchemaReady = null;
        throw error;
      });
    }
    await controlOperationsSchemaReady;
  }

  async function ensureControlStorePreferencesSchema() {
    if (!controlStorePreferencesSchemaReady) {
      controlStorePreferencesSchemaReady = queryControl(`
        CREATE TABLE IF NOT EXISTS smartstock_store_preferences (
          admin_id TEXT NOT NULL,
          store_id TEXT NOT NULL,
          business_type TEXT NOT NULL DEFAULT 'retail'
            CHECK (business_type IN ('retail', 'pharmacy', 'restaurant', 'wholesale', 'electronics', 'hardware')),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (admin_id, store_id)
        )
      `).catch((error) => {
        controlStorePreferencesSchemaReady = null;
        throw error;
      });
    }
    await controlStorePreferencesSchemaReady;
  }

  async function ensureControlInventoryOptionsSchema() {
    if (!controlInventoryOptionsSchemaReady) {
      const migration = STORE_MIGRATIONS.find(
        ({ version }) => version === "004_inventory_options_and_preferences"
      );
      if (!migration) {
        throw new Error("Store inventory options migration is missing");
      }
      controlInventoryOptionsSchemaReady = queryControl(migration.sql).catch((error) => {
        controlInventoryOptionsSchemaReady = null;
        throw error;
      });
    }
    await controlInventoryOptionsSchemaReady;
  }

  async function createVerifiedPool(connectionString) {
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
    const ssl = { rejectUnauthorized: true };
    if (!net.isIP(hostname)) ssl.servername = hostname;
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

  async function getStorePool(adminId, storeId) {
    if (!adminId || !storeId) {
      throw Object.assign(new Error("Store identity is required for database routing"), {
        statusCode: 400,
      });
    }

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

      const connectionString = decrypt({
        ciphertext: config.ciphertext,
        iv: config.iv,
        authTag: config.auth_tag,
      });
      const pool = await createVerifiedPool(connectionString);
      try {
        await initializeStoreSchema(pool);
        if (config.schema_version !== CURRENT_STORE_SCHEMA_VERSION) {
          await queryControl(
            `UPDATE smartstock_tenant_database_configs
             SET schema_version = $1, updated_at = NOW()
             WHERE admin_id = $2 AND store_id = $3`,
            [CURRENT_STORE_SCHEMA_VERSION, String(adminId), String(storeId)],
          );
        }
        pool.on("error", (error) => {
          if (pools.get(key) === pool) {
            pools.delete(key);
            pool.end().catch((closeError) => {
              console.warn(`Store database pool cleanup failed for ${storeId}:`, closeError.message);
            });
          }
          console.warn(`Store database connection failed for ${storeId}:`, error.message);
        });
        pools.set(key, pool);
        return pool;
      } catch (error) {
        await pool.end().catch(() => {});
        throw error;
      }
    })();

    pendingPools.set(key, pending);
    try {
      return await pending;
    } finally {
      if (pendingPools.get(key) === pending) pendingPools.delete(key);
    }
  }

  async function queryForStore(adminId, storeId, sql, params = []) {
    const pool = await getStorePool(adminId, storeId);
    if (pool) return pool.query(sql, params);
    await ensureControlOperationsSchema();
    if (/\bitems\b/i.test(sql)) await ensureControlInventoryOptionsSchema();
    return queryControl(sql, params);
  }

  async function withStoreTransaction(adminId, storeId, callback) {
    const storePool = await getStorePool(adminId, storeId);
    if (!storePool) await ensureControlOperationsSchema();
    const client = await (storePool || controlPoolGetter()).connect();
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

  async function closeStorePools() {
    await Promise.allSettled([...pendingPools.values()]);
    const currentPools = [...pools.values()];
    pools.clear();
    await Promise.all(currentPools.map((pool) => pool.end()));
  }

  return {
    createVerifiedPool,
    initializeStoreSchema,
    ensureControlStorePreferencesSchema,
    ensureControlInventoryOptionsSchema,
    getStorePool,
    queryForStore,
    withStoreTransaction,
    invalidateStorePool,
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
