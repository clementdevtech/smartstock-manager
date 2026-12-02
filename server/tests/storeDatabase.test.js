"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createStoreDatabaseService } = require("../services/storeDatabase");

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
      if (sql.includes("SELECT ciphertext")) {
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
