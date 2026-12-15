"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const database = require("../config/db");
const storeDatabase = require("../services/storeDatabase");

const controllerPath = require.resolve("../controllers/superAdminController");

test("platform sales analytics aggregate each store's tenant database", async () => {
  const originalQuery = database.query;
  const originalTenantQuery = storeDatabase.queryForStore;
  const tenantQueries = [];
  database.query = async (sql) => {
    if (sql.includes("SELECT u.id::text AS")) {
      return {
        rows: [
          { adminId: "admin-1", storeId: "store-1", online: true },
          { adminId: "admin-1", storeId: "store-2", online: false },
        ],
      };
    }
    if (sql.includes("SELECT COUNT(*)::int AS count FROM stores")) {
      return { rows: [{ count: 2 }] };
    }
    return { rows: [] };
  };
  storeDatabase.queryForStore = async (adminId, storeId, sql) => {
    tenantQueries.push({ adminId, storeId, sql });
    if (sql.includes("LOWER(payment_method)")) {
      return {
        rows: [{
          currency: "KES",
          paymentMethod: "cash",
          transactions: 1,
          collected: "10",
        }],
      };
    }
    if (sql.includes("jsonb_array_elements")) {
      return {
        rows: [{
          name: "Test item",
          currency: "KES",
          units_sold: "2",
          sales_total: "20",
        }],
      };
    }
    return {
      rows: [{ currency: "KES", transactions: 1, sales: "20", collected: "10" }],
    };
  };
  delete require.cache[controllerPath];
  const controller = require("../controllers/superAdminController");

  try {
    const response = {
      body: null,
      json(body) {
        this.body = body;
        return this;
      },
    };
    await controller.getPlatformStatus({}, response, assert.fail);

    assert.equal(response.body.salesAnalyticsPartial, false);
    assert.equal(response.body.adminCount, 1);
    assert.equal(response.body.onlineAdmins, 1);
    assert.equal(response.body.adminAccounts.length, 1);
    assert.equal(response.body.adminAccounts[0].stores.length, 2);
    assert.equal(response.body.monthSalesByCurrency[0].transactions, 2);
    assert.equal(response.body.monthSalesByCurrency[0].sales, 40);
    assert.equal(response.body.monthPaymentsByMethod[0].collected, 20);
    assert.equal(response.body.topProducts[0].units_sold, 4);
    assert.equal(tenantQueries.length, 6);
    assert.deepEqual(
      new Set(tenantQueries.map(({ storeId }) => storeId)),
      new Set(["store-1", "store-2"])
    );
  } finally {
    database.query = originalQuery;
    storeDatabase.queryForStore = originalTenantQuery;
    delete require.cache[controllerPath];
  }
});
