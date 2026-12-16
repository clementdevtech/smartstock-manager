"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

function withControllerMocks({ connected, sqliteAll, queryForStore }, run) {
  const dbConfig = require("../config/db");
  const sqlite = require("../sqlite");
  const storeDatabase = require("../services/storeDatabase");
  const originalDbStatus = dbConfig.dbStatus;
  const originalSqliteAll = sqlite.all;
  const originalQueryForStore = storeDatabase.queryForStore;
  const controllerPath = require.resolve("../controllers/resourceController");

  dbConfig.dbStatus = () => ({ connected });
  sqlite.all = sqliteAll;
  storeDatabase.queryForStore = queryForStore;
  delete require.cache[controllerPath];
  const controller = require("../controllers/resourceController");

  return Promise.resolve()
    .then(() => run(controller))
    .finally(() => {
      dbConfig.dbStatus = originalDbStatus;
      sqlite.all = originalSqliteAll;
      storeDatabase.queryForStore = originalQueryForStore;
      delete require.cache[controllerPath];
    });
}

const sampleItem = {
  id: "product-1",
  sku: "SKU-1",
  name: "Sample product",
  quantity: "5",
  low_stock_threshold: "2",
  cost_price: "3.25",
  retail_price: "5.00",
  stock_unit: "pcs",
  selling_unit: "pcs",
  units_per_package: "1",
};

test("online inventory reports query only the authenticated tenant and store", async () => {
  let observedQuery;
  let sqliteRead = false;
  await withControllerMocks({
    connected: true,
    sqliteAll: () => {
      sqliteRead = true;
      return [];
    },
    queryForStore: async (adminId, storeId, sql, params) => {
      observedQuery = { adminId, storeId, sql, params };
      return { rows: [sampleItem] };
    },
  }, async ({ loadInventoryRows }) => {
    const result = await loadInventoryRows(
      { adminId: "trusted-admin", storeId: "trusted-store" },
      {},
    );
    assert.equal(result.source, "tenant_postgresql");
    assert.equal(result.rows[0].name, "Sample product");
  });

  assert.equal(sqliteRead, false);
  assert.equal(observedQuery.adminId, "trusted-admin");
  assert.equal(observedQuery.storeId, "trusted-store");
  assert.match(observedQuery.sql, /admin_id::text = \$1/);
  assert.match(observedQuery.sql, /store_id::text = \$2/);
  assert.deepEqual(observedQuery.params.slice(0, 2), ["trusted-admin", "trusted-store"]);
});

test("offline inventory reports use tenant-filtered application SQLite", async () => {
  let observedQuery;
  await withControllerMocks({
    connected: false,
    sqliteAll: (sql, params) => {
      observedQuery = { sql, params };
      return [sampleItem];
    },
    queryForStore: async () => {
      throw new Error("Hosted tenant routing should not be used offline");
    },
  }, async ({ loadInventoryRows }) => {
    const result = await loadInventoryRows(
      { adminId: "offline-admin", storeId: "offline-store" },
      {},
    );
    assert.equal(result.source, "application_sqlite");
    assert.equal(result.rows[0].sku, "SKU-1");
  });

  assert.match(observedQuery.sql, /FROM local_items/);
  assert.match(observedQuery.sql, /adminId = \?/);
  assert.match(observedQuery.sql, /storeId = \?/);
  assert.deepEqual(observedQuery.params.slice(0, 2), ["offline-admin", "offline-store"]);
});

test("configured tenant database failures do not fall back to local inventory", async () => {
  let sqliteRead = false;
  await withControllerMocks({
    connected: true,
    sqliteAll: () => {
      sqliteRead = true;
      return [sampleItem];
    },
    queryForStore: async () => {
      throw Object.assign(new Error("Tenant database unavailable"), { statusCode: 503 });
    },
  }, async ({ loadInventoryRows }) => {
    await assert.rejects(
      loadInventoryRows({ adminId: "admin-1", storeId: "store-1" }, {}),
      /Tenant database unavailable/,
    );
  });
  assert.equal(sqliteRead, false);
});

test("resource catalogue uses the stored profile and hides exports without generation permission", async () => {
  let responseBody;
  await withControllerMocks({
    connected: true,
    sqliteAll: () => {
      throw new Error("Online profile lookup must not use local preferences");
    },
    queryForStore: async () => ({ rows: [{ business_type: "retail" }] }),
  }, async ({ getCatalog }) => {
    await getCatalog({
      user: {
        role: "employee",
        adminId: "admin-1",
        storeId: "store-1",
        permissions: [
          "resources",
          "resource.templates.view",
          "resource.inventory_reports.view",
          "resource.inventory_reports.download",
          "resource.expiry_batches.view",
        ],
      },
      query: { businessType: "pharmacy" },
    }, {
      json(body) {
        responseBody = body;
      },
    });
  });

  assert.equal(responseBody.businessType, "retail");
  assert.equal(responseBody.reports.some(({ id }) => id === "expiry-batches"), false);
  const stockReport = responseBody.reports.find(({ id }) => id === "current-stock");
  assert.equal(stockReport.permissions.view, true);
  assert.equal(stockReport.permissions.generate, false);
  assert.equal(stockReport.permissions.download, false);
});
