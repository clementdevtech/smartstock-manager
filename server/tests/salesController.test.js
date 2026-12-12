"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const database = require("../config/db");
const sqlite = require("../sqlite");
const storeDatabase = require("../services/storeDatabase");

const controllerPath = require.resolve("../controllers/salesController");
const syncPath = require.resolve("../sync/syncSales");
const originalQuery = database.query;
const originalGet = sqlite.get;
const originalRun = sqlite.run;
const originalAll = sqlite.all;
const originalTransaction = sqlite.transaction;
const originalTenantQuery = storeDatabase.queryForStore;

test("provider-pending checkout waits for the sale to sync into its store database", async () => {
  const tenantQueries = [];
  let localSale = null;
  const item = {
    id: 8,
    postgres_id: "remote-item-8",
    name: "Rice",
    sku: "RICE-8",
    quantity: 5,
    retail_price: 10,
    wholesale_price: 5,
    cost_price: 5,
    deleted: 0,
  };
  database.query = async (sql) => {
    if (sql === "SELECT 1") return { rows: [{ ok: 1 }] };
    return { rows: [] };
  };
  sqlite.get = (sql) => {
    if (sql.includes("FROM local_items")) return { ...item };
    if (sql.includes("FROM offline_sales")) return localSale && { ...localSale };
    return null;
  };
  sqlite.all = (sql) => {
    if (sql.includes("WHERE syncStatus = 'pending'")) {
      return localSale?.syncStatus === "pending" ? [{ ...localSale }] : [];
    }
    return [];
  };
  sqlite.run = (sql, params = []) => {
    if (sql.includes("INSERT INTO offline_sales")) {
      localSale = {
        id: 1,
        saleId: params[0],
        receiptNo: params[1],
        items: params[2],
        subtotal: params[3],
        discountAmount: params[4],
        taxRate: params[5],
        tax: params[6],
        total: params[7],
        costOfGoods: params[8],
        grossProfit: params[9],
        currency: params[10],
        paymentMethod: params[11],
        paymentStatus: params[13],
        amountPaid: params[14],
        customerName: params[15],
        cashierId: params[17],
        storeId: params[18],
        adminId: params[19],
        createdAt: params[20],
        syncStatus: "pending",
        retryCount: 0,
        deleted: 0,
      };
      return { lastInsertRowid: 1, changes: 1 };
    }
    if (sql.includes("SET syncStatus = 'synced'")) {
      if (localSale) localSale.syncStatus = "synced";
    }
    if (sql.includes("UPDATE local_items")) return { changes: 1 };
    return { changes: 1 };
  };
  sqlite.transaction = (callback) => callback();
  storeDatabase.queryForStore = async (adminId, storeId, sql, params) => {
    tenantQueries.push({ adminId, storeId, sql, params });
    if (sql.includes("SELECT sale_id")) return { rows: [{ sale_id: params[0] }] };
    return { rows: [] };
  };
  delete require.cache[syncPath];
  delete require.cache[controllerPath];

  try {
    const controller = require("../controllers/salesController");
    const response = {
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
    let nextError;
    await controller.createSale({
      user: { id: "cashier-1", adminId: "admin-1", storeId: "store-1" },
      body: {
        saleId: "f6773c27-5a16-4bda-a91d-67b2bb8179cb",
        items: [{ itemId: "8", quantity: 1 }],
        paymentMethod: "stripe",
        paymentStatus: "pending",
        amountPaid: 0,
      },
    }, response, (error) => {
      nextError = error;
    });

    if (nextError) throw nextError;
    assert.equal(response.statusCode, 201);
    assert.equal(localSale.syncStatus, "synced");
    assert.equal(tenantQueries.some(({ sql }) => sql.includes("INSERT INTO smartstock_sales")), true);
    assert.equal(tenantQueries.some(({ sql }) => sql.includes("SELECT sale_id")), true);
    assert.ok(tenantQueries.every(({ adminId, storeId }) =>
      adminId === "admin-1" && storeId === "store-1"
    ));
  } finally {
    database.query = originalQuery;
    sqlite.get = originalGet;
    sqlite.run = originalRun;
    sqlite.all = originalAll;
    sqlite.transaction = originalTransaction;
    storeDatabase.queryForStore = originalTenantQuery;
    delete require.cache[controllerPath];
    delete require.cache[syncPath];
  }
});
