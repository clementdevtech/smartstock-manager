"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { rootCertificates } = require("node:tls");
const { createStoreDatabaseService } = require("../services/storeDatabase");

test("production store routing refuses to fall back to the control database before setup", async () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalElectronRun = process.env.ELECTRON_RUN;
  const statements = [];
  process.env.NODE_ENV = "production";
  delete process.env.ELECTRON_RUN;
  const service = createStoreDatabaseService({
    controlQuery: async (sql) => {
      statements.push(sql);
      return { rows: [] };
    },
  });

  try {
    await assert.rejects(
      service.queryForStore("admin-1", "store-1", "SELECT store data"),
      (error) => error.statusCode === 409 &&
        error.code === "STORE_DATABASE_NOT_CONFIGURED",
    );
    assert.equal(statements.some((sql) => sql === "SELECT store data"), false);
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalElectronRun === undefined) delete process.env.ELECTRON_RUN;
    else process.env.ELECTRON_RUN = originalElectronRun;
    await service.closeStorePools();
  }
});

test("store setup status recognizes admin-wide and legacy store profiles without selecting secrets", async () => {
  const statements = [];
  const service = createStoreDatabaseService({
    controlQuery: async (sql, params = []) => {
      statements.push({ sql, params });
      if (sql.includes("SELECT 1 FROM smartstock_admin_database_configs")) {
        return { rows: params[0] === "admin-ready" ? [{ "?column?": 1 }] : [] };
      }
      if (sql.includes("SELECT 1 FROM smartstock_tenant_database_configs")) {
        return { rows: params[1] === "legacy-store" ? [{ "?column?": 1 }] : [] };
      }
      return { rows: [] };
    },
  });

  assert.equal(await service.isStoreDatabaseConfigured("admin-ready", "store-1"), true);
  assert.equal(await service.isStoreDatabaseConfigured("admin-empty", "legacy-store"), true);
  assert.equal(await service.isStoreDatabaseConfigured("admin-empty", "store-empty"), false);
  assert.ok(
    statements
      .filter(({ sql }) => /^\s*SELECT\b/i.test(sql))
      .every(({ sql }) => !/ciphertext|connectionString|auth_tag/i.test(sql)),
  );
});

test("store provisioning refuses to modify a non-empty unmarked database", async () => {
  const statements = [];
  const service = createStoreDatabaseService();
  const pool = {
    async connect() {
      return {
        async query(sql) {
          statements.push(sql);
          if (sql.includes("to_regclass('public.smartstock_schema_migrations')")) {
            return { rows: [{ table_name: null }] };
          }
          if (sql.includes("information_schema.tables")) {
            return { rows: [{ table_name: "legacy_items" }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };

  await assert.rejects(
    service.initializeStoreSchema(pool),
    (error) => error.statusCode === 409
  );
  assert.equal(statements.some((sql) => sql.includes("CREATE TABLE smartstock_sales")), false);
  assert.ok(statements.includes("ROLLBACK"));
});

test("inventory queries use isolated tenant pools and never run against the control pool", async () => {
  const controlStatements = [];
  const pools = [];
  const service = createStoreDatabaseService({
    controlQuery: async (sql, params = []) => {
      controlStatements.push({ sql, params });
      if (sql.includes("FROM smartstock_admin_database_configs")) {
        return { rows: [] };
      }
      if (sql.includes("FROM smartstock_tenant_database_configs")) {
        return {
          rows: [{
            ciphertext: `postgresql://store-user:store-password@8.8.8.8:5432/${params[1]}`,
            iv: "",
            auth_tag: "",
            schema_version: null,
          }],
        };
      }
      return { rows: [] };
    },
    decrypt: ({ ciphertext }) => ciphertext,
    lookupHost: async () => [{ address: "8.8.8.8" }],
    PoolClass: class FakePool {
      constructor(options) {
        this.options = options;
        this.initialized = false;
        this.queries = [];
        pools.push(this);
      }

      on() {}

      async connect() {
        const pool = this;
        return {
          async query(sql) {
            if (sql.includes("to_regclass('public.smartstock_schema_migrations')")) {
              return { rows: [{ table_name: pool.initialized ? "smartstock_schema_migrations" : null }] };
            }
            if (sql.includes("to_regclass($1)")) {
              return { rows: [{ table_name: "public.items" }] };
            }
            if (sql.includes("information_schema.tables")) return { rows: [] };
            if (sql.includes("SELECT version FROM smartstock_schema_migrations")) {
              return { rows: pool.initialized ? [{ version: "001_inventory" }] : [] };
            }
            if (sql.includes("CREATE TABLE items")) pool.initialized = true;
            return { rows: [] };
          },
          release() {},
        };
      }

      async query(sql) {
        this.queries.push(sql);
        if (sql === "SELECT failure") throw new Error("Tenant database unavailable");
        return { rows: [{ tenant: this.options.database }] };
      }

      async end() {}
    },
  });

  const first = await service.queryForStore("admin-1", "store-1", "SELECT tenant");
  const second = await service.queryForStore("admin-1", "store-2", "SELECT tenant");

  assert.equal(first.rows[0].tenant, "store-1");
  assert.equal(second.rows[0].tenant, "store-2");
  assert.equal(pools.length, 2);
  assert.notEqual(pools[0], pools[1]);
  assert.deepEqual(pools.map((pool) => pool.queries), [["SELECT tenant"], ["SELECT tenant"]]);
  assert.equal(controlStatements.some(({ sql }) => sql === "SELECT tenant"), false);
  await assert.rejects(
    service.queryForStore("admin-1", "store-1", "SELECT failure"),
    /Tenant database unavailable/
  );
  assert.equal(controlStatements.some(({ sql }) => sql === "SELECT failure"), false);
});

test("known store databases are upgraded through the current operations schema", async () => {
  const statements = [];
  const service = createStoreDatabaseService();
  const pool = {
    async connect() {
      return {
        async query(sql) {
          statements.push(sql);
          if (sql.includes("to_regclass('public.smartstock_schema_migrations')")) {
            return { rows: [{ table_name: "smartstock_schema_migrations" }] };
          }
          if (sql.includes("SELECT version FROM smartstock_schema_migrations")) {
            return { rows: [{ version: "001_inventory" }] };
          }
          if (sql.includes("to_regclass($1)")) {
            return { rows: [{ table_name: "public.items" }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };

  await service.initializeStoreSchema(pool);

  assert.ok(statements.some((sql) => sql.includes("CREATE TABLE smartstock_sales")));
  assert.ok(statements.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS smartstock_expenses")));
  assert.ok(statements.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS smartstock_employees")));
  assert.equal(statements.some((sql) => sql.includes("CREATE TABLE items")), false);
  assert.ok(statements.some((sql) => sql.includes("INSERT INTO smartstock_schema_migrations")));
  assert.ok(statements.includes("COMMIT"));
});

test("store transactions commit on success and roll back callback failures", async () => {
  const statements = [];
  const controlQueries = [];
  const service = createStoreDatabaseService({
    controlQuery: async (sql) => {
      controlQueries.push(sql);
      if (sql.includes("SELECT ciphertext")) return { rows: [] };
      return { rows: [] };
    },
    controlPool: () => ({
      async connect() {
        return {
          async query(sql) {
            statements.push(sql);
            return { rows: [] };
          },
          release() {},
        };
      },
    }),
  });

  await service.withStoreTransaction("admin-1", "store-1", async (client) => {
    await client.query("INSERT INTO items");
  });
  await assert.rejects(
    service.withStoreTransaction("admin-1", "store-1", async () => {
      throw new Error("restore failed");
    }),
    /restore failed/
  );

  assert.deepEqual(statements, [
    "BEGIN",
    "INSERT INTO items",
    "COMMIT",
    "BEGIN",
    "ROLLBACK",
  ]);
  assert.equal(
    controlQueries.filter((sql) => sql.includes("CREATE TABLE IF NOT EXISTS smartstock_expenses")).length,
    1
  );
});

test("one administrator database pool serves every store owned by that admin", async () => {
  const controlStatements = [];
  const pools = [];
  const endedPools = [];
  const configs = new Map([
    ["admin-1", JSON.stringify({
      connectionString: "postgresql://store-user:store-password@8.8.8.8:5432/admin-1",
      caCertificate: null,
    })],
    ["admin-2", JSON.stringify({
      connectionString: "postgresql://store-user:store-password@8.8.8.8:5432/admin-2",
      caCertificate: null,
    })],
  ]);
  const service = createStoreDatabaseService({
    controlQuery: async (sql, params = []) => {
      controlStatements.push({ sql, params });
      if (sql.includes("FROM smartstock_admin_database_configs")) {
        const config = configs.get(params[0]);
        return {
          rows: config ? [{
            ciphertext: config,
            iv: "",
            auth_tag: "",
            schema_version: null,
          }] : [],
        };
      }
      return { rows: [] };
    },
    decrypt: ({ ciphertext }) => ciphertext,
    lookupHost: async () => [{ address: "8.8.8.8" }],
    PoolClass: class FakePool {
      constructor(options) {
        this.options = options;
        this.queries = [];
        pools.push(this);
      }

      on() {}

      async connect() {
        return {
          async query(sql) {
            if (sql.includes("to_regclass('public.smartstock_schema_migrations')")) {
              return { rows: [{ table_name: null }] };
            }
            if (sql.includes("information_schema.tables")) return { rows: [] };
            if (sql.includes("SELECT version FROM smartstock_schema_migrations")) {
              return { rows: [] };
            }
            if (sql.includes("to_regclass($1)")) {
              return { rows: [{ table_name: "public.items" }] };
            }
            return { rows: [] };
          },
          release() {},
        };
      }

      async query() {
        this.queries.push("tenant query");
        return { rows: [{ database: this.options.database }] };
      }

      async end() {
        endedPools.push(this);
      }
    },
  });

  const firstStore = await service.queryForStore("admin-1", "store-1", "SELECT database");
  const secondStore = await service.queryForStore("admin-1", "store-2", "SELECT database");
  const otherAdmin = await service.queryForStore("admin-2", "store-3", "SELECT database");

  assert.equal(firstStore.rows[0].database, "admin-1");
  assert.equal(secondStore.rows[0].database, "admin-1");
  assert.equal(otherAdmin.rows[0].database, "admin-2");
  assert.equal(pools.length, 2);
  assert.deepEqual(pools.map((pool) => pool.queries), [
    ["tenant query", "tenant query"],
    ["tenant query"],
  ]);
  assert.equal(
    controlStatements.filter(({ sql }) => sql.includes("FROM smartstock_admin_database_configs")).length,
    3,
  );
  assert.equal(
    controlStatements.some(({ sql }) => sql.includes("FROM smartstock_tenant_database_configs")),
    false,
  );

  configs.set("admin-1", JSON.stringify({
    connectionString: "postgresql://store-user:store-password@8.8.8.8:5432/admin-1-updated",
    caCertificate: null,
  }));
  await service.invalidateAdminPools("admin-1");
  const updatedStore = await service.queryForStore("admin-1", "store-1", "SELECT database");

  assert.equal(updatedStore.rows[0].database, "admin-1-updated");
  assert.equal(pools.length, 3);
  assert.equal(endedPools.length, 1);
  assert.equal(endedPools[0], pools[0]);
  assert.equal(endedPools.includes(pools[2]), false);
});

test("custom administrator CA retains TLS certificate verification", async () => {
  let createdOptions;
  const service = createStoreDatabaseService({
    lookupHost: async () => [{ address: "8.8.8.8" }],
    PoolClass: class FakePool {
      constructor(options) {
        createdOptions = options;
      }
    },
  });

  const pool = await service.createVerifiedPool(
    "postgresql://store-user:store-password@db.example.test:5432/storedb",
    rootCertificates[0],
  );

  assert.equal(createdOptions.ssl.rejectUnauthorized, true);
  assert.equal(createdOptions.ssl.servername, "db.example.test");
  assert.ok(createdOptions.ssl.ca.includes(rootCertificates[0].trim()));
  assert.ok(pool);
});

test("configured administrator database failures do not fall through to another database", async () => {
  const controlStatements = [];
  const service = createStoreDatabaseService({
    controlQuery: async (sql, params = []) => {
      controlStatements.push({ sql, params });
      if (sql.includes("FROM smartstock_admin_database_configs")) {
        return {
          rows: [{
            ciphertext: JSON.stringify({
              connectionString: "postgresql://store-user:store-password@8.8.8.8:5432/admin-1",
              caCertificate: null,
            }),
            iv: "",
            auth_tag: "",
            schema_version: null,
          }],
        };
      }
      return { rows: [] };
    },
    decrypt: ({ ciphertext }) => ciphertext,
    lookupHost: async () => [{ address: "8.8.8.8" }],
    PoolClass: class UnavailablePool {
      async connect() {
        return {
          async query() {
            throw new Error("database unavailable");
          },
          release() {},
        };
      }

      async end() {}
    },
  });

  await assert.rejects(
    service.queryForStore("admin-1", "store-1", "SELECT tenant"),
    /database unavailable/,
  );
  assert.equal(
    controlStatements.some(({ sql }) => sql.includes("FROM smartstock_tenant_database_configs")),
    false,
  );
  assert.equal(
    controlStatements.some(({ sql }) => sql === "SELECT tenant"),
    false,
  );
});
