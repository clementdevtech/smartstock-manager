"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { X509Certificate } = require("node:crypto");
const { rootCertificates } = require("node:tls");
const { createStoreDatabaseService } = require("../services/storeDatabase");
const testCaCertificate = rootCertificates.find((certificate) => {
  const parsed = new X509Certificate(certificate);
  const now = Date.now();
  return parsed.ca &&
    Date.parse(parsed.validFrom) <= now &&
    Date.parse(parsed.validTo) >= now;
});

test("store routing never falls back to the control database before setup", async () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalElectronRun = process.env.ELECTRON_RUN;
  const environments = [
    { nodeEnv: "production", electronRun: null },
    { nodeEnv: "development", electronRun: "true" },
    { nodeEnv: "development", electronRun: null },
  ];

  try {
    for (const environment of environments) {
      process.env.NODE_ENV = environment.nodeEnv;
      if (environment.electronRun) process.env.ELECTRON_RUN = environment.electronRun;
      else delete process.env.ELECTRON_RUN;

      const statements = [];
      let transactionCallbackCalled = false;
      const service = createStoreDatabaseService({
        controlQuery: async (sql) => {
          statements.push(sql);
          return { rows: [] };
        },
      });

      try {
        const isUnconfiguredStore = (error) => error.statusCode === 409 &&
          error.code === "STORE_DATABASE_NOT_CONFIGURED";
        await assert.rejects(
          service.queryForStore("admin-1", "store-1", "SELECT store data"),
          isUnconfiguredStore,
        );
        await assert.rejects(
          service.withStoreTransaction("admin-1", "store-1", async () => {
            transactionCallbackCalled = true;
          }),
          isUnconfiguredStore,
        );

        assert.equal(statements.includes("SELECT store data"), false);
        assert.equal(transactionCallbackCalled, false);
      } finally {
        await service.closeStorePools();
      }
    }
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalElectronRun === undefined) delete process.env.ELECTRON_RUN;
    else process.env.ELECTRON_RUN = originalElectronRun;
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
  assert.ok(statements.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS smartstock_staff_accounts")));
  assert.equal(statements.some((sql) => sql.includes("CREATE TABLE items")), false);
  assert.ok(statements.some((sql) => sql.includes("INSERT INTO smartstock_schema_migrations")));
  assert.ok(statements.includes("COMMIT"));
});

test("configured store transactions commit on success and roll back callback failures", async () => {
  const statements = [];
  const controlQueries = [];
  const service = createStoreDatabaseService({
    controlQuery: async (sql) => {
      controlQueries.push(sql);
      if (sql.includes("FROM smartstock_admin_database_configs")) return { rows: [] };
      if (sql.includes("FROM smartstock_tenant_database_configs")) {
        return {
          rows: [{
            ciphertext: "postgresql://store-user:store-password@8.8.8.8:5432/store-1",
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
      on() {}

      async connect() {
        return {
          async query(sql, params = []) {
            statements.push(sql);
            if (sql.includes("to_regclass('public.smartstock_schema_migrations')")) {
              return { rows: [{ table_name: "smartstock_schema_migrations" }] };
            }
            if (sql.includes("SELECT version FROM smartstock_schema_migrations")) {
              return { rows: [] };
            }
            if (sql.includes("to_regclass($1)")) {
              return { rows: [{ table_name: params[0] }] };
            }
            if (sql.includes("information_schema.tables")) return { rows: [] };
            return { rows: [] };
          },
          release() {},
        };
      }

      async end() {}
    },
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

  assert.deepEqual(statements.slice(-5), [
    "BEGIN",
    "INSERT INTO items",
    "COMMIT",
    "BEGIN",
    "ROLLBACK",
  ]);
  assert.equal(controlQueries.includes("INSERT INTO items"), false);
});

test("one administrator database pool serves every store owned by that admin", async () => {
  const controlStatements = [];
  const pools = [];
  const endedPools = [];
  const configs = new Map([
    ["admin-1", {
      ciphertext: JSON.stringify({
        connectionString: "postgresql://store-user:store-password@8.8.8.8:5432/admin-1",
        caCertificate: null,
      }),
      updatedAt: "2026-12-10T00:00:00.000Z",
    }],
    ["admin-2", {
      ciphertext: JSON.stringify({
        connectionString: "postgresql://store-user:store-password@8.8.8.8:5432/admin-2",
        caCertificate: null,
      }),
      updatedAt: "2026-12-10T00:00:00.000Z",
    }],
  ]);
  const service = createStoreDatabaseService({
    controlQuery: async (sql, params = []) => {
      controlStatements.push({ sql, params });
      if (sql.includes("FROM smartstock_admin_database_configs")) {
        const config = configs.get(params[0]);
        return {
          rows: config ? [{
            ciphertext: config.ciphertext,
            iv: "",
            auth_tag: "",
            schema_version: null,
            updated_at: config.updatedAt,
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

  configs.set("admin-1", {
    ciphertext: JSON.stringify({
      connectionString: "postgresql://store-user:store-password@8.8.8.8:5432/admin-1-updated",
      caCertificate: null,
    }),
    updatedAt: "2026-12-10T00:01:00.000Z",
  });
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
    testCaCertificate,
  );

  assert.equal(createdOptions.ssl.rejectUnauthorized, true);
  assert.equal(createdOptions.ssl.servername, "db.example.test");
  assert.ok(createdOptions.ssl.ca.includes(testCaCertificate.trim()));
  assert.ok(pool);
});

test("legacy per-store profiles load their encrypted CA for TLS connections", async () => {
  let createdOptions;
  const service = createStoreDatabaseService({
    controlQuery: async (sql) => {
      if (sql.includes("FROM smartstock_admin_database_configs")) {
        return { rows: [] };
      }
      if (sql.includes("FROM smartstock_tenant_database_configs")) {
        return {
          rows: [{
            ciphertext: JSON.stringify({
              connectionString: "postgresql://store-user:store-password@db.example.test:5432/storedb",
              caCertificate: testCaCertificate,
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
    PoolClass: class FakePool {
      constructor(options) {
        createdOptions = options;
      }

      on() {}

      async connect() {
        return {
          async query(sql) {
            if (sql.includes("to_regclass($1)")) {
              return { rows: [{ table_name: "public.items" }] };
            }
            if (sql.includes("to_regclass('public.smartstock_schema_migrations')")) {
              return { rows: [{ table_name: null }] };
            }
            if (sql.includes("information_schema.tables")) return { rows: [] };
            return { rows: [] };
          },
          release() {},
        };
      }

      async query() {
        return { rows: [{ connected: true }] };
      }

      async end() {}
    },
  });

  const result = await service.queryForStore("admin-1", "store-1", "SELECT tenant");

  assert.equal(result.rows[0].connected, true);
  assert.equal(createdOptions.ssl.rejectUnauthorized, true);
  assert.ok(createdOptions.ssl.ca.includes(testCaCertificate.trim()));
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

test("a missing previously configured admin profile reports 503 without switching to a store profile", async () => {
  const controlStatements = [];
  let adminProfileAvailable = true;
  const service = createStoreDatabaseService({
    controlQuery: async (sql, params = []) => {
      controlStatements.push({ sql, params });
      if (sql.includes("FROM smartstock_admin_database_configs")) {
        return {
          rows: adminProfileAvailable
            ? [{
              ciphertext: JSON.stringify({
                connectionString: "postgresql://store-user:store-password@8.8.8.8:5432/admin-1",
                caCertificate: null,
              }),
                iv: "",
                auth_tag: "",
                schema_version: null,
                updated_at: "2026-12-10T00:00:00.000Z",
              }]
            : [],
        };
      }
      if (sql.includes("FROM smartstock_tenant_database_configs")) {
        return {
          rows: [{
            ciphertext: "postgresql://other-user:other-password@8.8.8.8:5432/legacy-store",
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
      on() {}

      async connect() {
        return {
          async query(sql) {
            if (sql.includes("to_regclass('public.smartstock_schema_migrations')")) {
              return { rows: [{ table_name: null }] };
            }
            if (sql.includes("information_schema.tables")) return { rows: [] };
            if (sql.includes("to_regclass($1)")) {
              return { rows: [{ table_name: "public.items" }] };
            }
            return { rows: [] };
          },
          release() {},
        };
      }

      async query() {
        return { rows: [{ database: "admin-1" }] };
      }

      async end() {}
    },
  });

  try {
    const active = await service.queryForStore("admin-1", "store-1", "SELECT tenant");
    assert.equal(active.rows[0].database, "admin-1");

    adminProfileAvailable = false;
    await assert.rejects(
      service.queryForStore("admin-1", "store-1", "SELECT tenant"),
      (error) => error.statusCode === 503 &&
        error.code === "ADMIN_DATABASE_UNAVAILABLE" &&
        error.publicMessage.includes("Super Admin"),
    );
    assert.equal(
      controlStatements.some(({ sql }) => sql.includes("FROM smartstock_tenant_database_configs")),
      false,
    );
    assert.equal(
      controlStatements.some(({ sql }) => sql === "SELECT tenant"),
      false,
    );
  } finally {
    await service.closeStorePools();
  }
});
