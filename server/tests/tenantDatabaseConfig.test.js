"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const database = require("../config/db");
const { Pool } = require("pg");
const { decryptSecret } = require("../utils/secretVault");
const adminRoutes = require("../routes/adminRoutes");
const superAdminRoutes = require("../routes/superAdminRoutes");

const controllerPath = require.resolve("../controllers/integrationController");
const originalQuery = database.query;
const originalPoolQuery = Pool.prototype.query;
const originalPoolEnd = Pool.prototype.end;
const originalPoolConnect = Pool.prototype.connect;
const originalEncryptionKey = process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;

function loadController(queryFn) {
  database.query = queryFn;
  delete require.cache[controllerPath];
  return require("../controllers/integrationController");
}

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

async function invoke(handler, req) {
  const res = createResponse();
  let nextError;
  await handler(req, res, (error) => {
    nextError = error;
  });
  if (nextError) throw nextError;
  return res;
}

test("store database configuration is exposed only under the superadmin router", () => {
  const hasRoute = (router, method, routePath) => router.stack.some((layer) =>
    layer.route &&
    layer.route.path === routePath &&
    layer.route.methods[method]
  );
  const adminDatabaseRouteIndex = adminRoutes.stack.findIndex((layer) =>
    layer.route && layer.route.path === "/stores/:storeId/database"
  );
  const superAdminDatabaseRouteIndex = superAdminRoutes.stack.findIndex((layer) =>
    layer.route && layer.route.path === "/stores/:storeId/database"
  );

  assert.equal(adminDatabaseRouteIndex, -1);
  assert.equal(hasRoute(superAdminRoutes, "get", "/store-databases"), true);
  assert.ok(superAdminDatabaseRouteIndex > 0);
  assert.ok(superAdminRoutes.stack.slice(0, superAdminDatabaseRouteIndex)
    .some((layer) => layer.name === "requireSuperAdmin"));
});

test("superadmin store database listing returns status only, never connection secrets", async () => {
  const statements = [];
  const controller = loadController(async (sql) => {
    statements.push(sql);
    if (sql.includes("FROM stores s")) {
      return {
        rows: [{
          storeId: "store-1",
          storeName: "Nairobi Shop",
          adminId: "admin-1",
          adminEmail: "owner@example.test",
          updatedAt: null,
          configured: false,
          inventoryRoutingEnabled: false,
          salesRoutingEnabled: false,
          salesReportingRoutingEnabled: false,
          salesExportRoutingEnabled: false,
          backupRoutingEnabled: false,
          expenseRoutingEnabled: false,
          employeeRoutingEnabled: false,
          supplierPaymentRoutingEnabled: false,
          targetRoutingEnabled: false,
          operationalRoutingEnabled: false,
        }],
      };
    }
    return { rows: [] };
  });

  try {
    const res = await invoke(controller.getStoreDatabaseConfigs, {});

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.stores, [{
      storeId: "store-1",
      storeName: "Nairobi Shop",
      adminId: "admin-1",
      adminEmail: "owner@example.test",
      updatedAt: null,
      configured: false,
      inventoryRoutingEnabled: false,
      salesRoutingEnabled: false,
      salesReportingRoutingEnabled: false,
      salesExportRoutingEnabled: false,
      backupRoutingEnabled: false,
      expenseRoutingEnabled: false,
      employeeRoutingEnabled: false,
      supplierPaymentRoutingEnabled: false,
      targetRoutingEnabled: false,
      operationalRoutingEnabled: false,
    }]);
    const listingQuery = statements.find((sql) => sql.includes("FROM stores s"));
    assert.ok(listingQuery);
    assert.doesNotMatch(listingQuery, /ciphertext|connection_string/i);
  } finally {
    database.query = originalQuery;
    delete require.cache[controllerPath];
  }
});

test("saving a store database verifies TLS and encrypts the URL against the store record", async () => {
  const statements = [];
  let verifiedPoolOptions;
  const connectionString = "postgresql://store-user:store-password@8.8.8.8:5432/storedb";
  process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
  Pool.prototype.query = async function queryPool() {
    verifiedPoolOptions = this.options;
    return { rows: [{ "?column?": 1 }] };
  };
  Pool.prototype.connect = async function connectPool() {
    return {
      query: async (sql) => {
        if (sql.includes("to_regclass('public.smartstock_schema_migrations')")) {
          return { rows: [{ table_name: null }] };
        }
        if (sql.includes("to_regclass($1)")) {
          return { rows: [{ table_name: "public.items" }] };
        }
        if (sql.includes("information_schema.tables")) return { rows: [] };
        if (sql.includes("SELECT version FROM smartstock_schema_migrations")) {
          return { rows: [] };
        }
        return { rows: [] };
      },
      release() {},
    };
  };
  Pool.prototype.end = async function endPool() {};

  const controller = loadController(async (sql, params = []) => {
    statements.push({ sql, params });
    if (sql.includes("FROM stores")) {
      return { rows: [{ store_id: "store-record", admin_id: "admin-record" }] };
    }
    return { rows: [] };
  });

  try {
    const res = await invoke(controller.saveTenantDatabase, {
      params: { storeId: "store-record" },
      body: { connectionString },
    });

    const insert = statements.find(({ sql }) => sql.includes("INSERT INTO smartstock_tenant_database_configs"));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.storeId, "store-record");
    assert.equal(res.body.inventoryRoutingEnabled, true);
    assert.equal(res.body.salesRoutingEnabled, true);
    assert.equal(res.body.salesReportingRoutingEnabled, true);
    assert.equal(res.body.salesExportRoutingEnabled, true);
    assert.equal(res.body.backupRoutingEnabled, true);
    assert.equal(res.body.expenseRoutingEnabled, true);
    assert.equal(res.body.employeeRoutingEnabled, true);
    assert.equal(res.body.supplierPaymentRoutingEnabled, true);
    assert.equal(res.body.targetRoutingEnabled, true);
    assert.equal(res.body.operationalRoutingEnabled, false);
    assert.equal(verifiedPoolOptions.ssl.rejectUnauthorized, true);
    assert.ok(insert);
    assert.deepEqual(insert.params.slice(0, 2), ["admin-record", "store-record"]);
    assert.equal(decryptSecret({
      ciphertext: insert.params[2],
      iv: insert.params[3],
      authTag: insert.params[4],
    }), connectionString);
    assert.equal(JSON.stringify(res.body).includes(connectionString), false);
  } finally {
    database.query = originalQuery;
    Pool.prototype.query = originalPoolQuery;
    Pool.prototype.end = originalPoolEnd;
    Pool.prototype.connect = originalPoolConnect;
    if (originalEncryptionKey === undefined) delete process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;
    else process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = originalEncryptionKey;
    delete require.cache[controllerPath];
  }
});
