"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const database = require("../config/db");
const sqlite = require("../sqlite");
const storeDatabase = require("../services/storeDatabase");

const syncPath = require.resolve("../sync/syncPendingItems");
const originalQuery = database.query;
const originalSqliteRun = sqlite.run;
const originalTenantQuery = storeDatabase.queryForStore;

test("pending inventory creates sync through the store-specific database", async () => {
  const tenantQueries = [];
  const sqliteStatements = [];
  database.query = async () => ({ rows: [{ "?column?": 1 }] });
  sqlite.run = (sql, params) => {
    sqliteStatements.push({ sql, params });
    return { changes: 1 };
  };
  storeDatabase.queryForStore = async (adminId, storeId, sql, params) => {
    tenantQueries.push({ adminId, storeId, sql, params });
    return { rows: [{ id: "remote-item-1", version: 1 }] };
  };
  delete require.cache[syncPath];

  try {
    const { syncSingleItem } = require("../sync/syncPendingItems");
    await syncSingleItem({
      id: 12,
      postgres_id: null,
      deleted: 0,
      sku: "SKU-12",
      barcode: "SKU-12",
      name: "Rice",
      category: "food",
      stock_unit: "kg",
      selling_unit: "bag",
      units_per_package: 5,
      package_unit: "bag",
      min_sale_qty: 1,
      sale_step: 1,
      wholesale_price: 10,
      retail_price: 12,
      cost_price: 8,
      quantity: 5,
      low_stock_threshold: 2,
      batch_number: "B-12",
      expiry_date: "2027-01-31",
      storage_location: "A1",
      supplier: "Local Supplier",
      adminId: "admin-1",
      storeId: "store-1",
    });

    assert.equal(tenantQueries.length, 1);
    assert.equal(tenantQueries[0].adminId, "admin-1");
    assert.equal(tenantQueries[0].storeId, "store-1");
    assert.match(tenantQueries[0].sql, /INSERT INTO items/);
    assert.equal((tenantQueries[0].sql.match(/\$\d+/g) || []).length, 24);
    assert.deepEqual(tenantQueries[0].params.slice(0, 11), [
      "SKU-12", "SKU-12", "Rice", "food", "kg", "kg", "bag", 5, "bag", 1, 1,
    ]);
    assert.equal(tenantQueries[0].params[19], JSON.stringify({ name: "Local Supplier" }));
    assert.match(sqliteStatements[0].sql, /adminId = \? AND storeId = \?/);
  } finally {
    database.query = originalQuery;
    sqlite.run = originalSqliteRun;
    storeDatabase.queryForStore = originalTenantQuery;
    delete require.cache[syncPath];
  }
});

test("pending inventory updates sync all configured item fields to its store database", async () => {
  const tenantQueries = [];
  database.query = async () => ({ rows: [{ "?column?": 1 }] });
  sqlite.run = () => ({ changes: 1 });
  storeDatabase.queryForStore = async (adminId, storeId, sql, params) => {
    tenantQueries.push({ adminId, storeId, sql, params });
    if (sql.includes("SELECT version")) return { rows: [{ version: 3 }] };
    return { rowCount: 1, rows: [{ version: 4 }] };
  };
  delete require.cache[syncPath];

  try {
    const { syncSingleItem } = require("../sync/syncPendingItems");
    await syncSingleItem({
      id: 12,
      postgres_id: "remote-item-12",
      version: 3,
      deleted: 0,
      sku: "SKU-12",
      barcode: "BAR-12",
      name: "Rice",
      category: "food",
      stock_unit: "kg",
      selling_unit: "bag",
      units_per_package: 5,
      package_unit: "bag",
      min_sale_qty: 1,
      sale_step: 1,
      wholesale_price: 10,
      retail_price: 12,
      cost_price: 8,
      quantity: 5,
      low_stock_threshold: 2,
      batch_number: "B-12",
      expiry_date: "2027-01-31",
      storage_location: "A1",
      supplier: "Local Supplier",
      adminId: "admin-1",
      storeId: "store-1",
    });

    assert.equal(tenantQueries.length, 2);
    const update = tenantQueries[1];
    assert.match(update.sql, /units_per_package = \$11/);
    assert.match(update.sql, /storage_location = \$18/);
    assert.match(update.sql, /supplier = \$19::jsonb/);
    assert.equal(update.params[5], "BAR-12");
    assert.equal(update.params[17], "A1");
    assert.equal(update.params[18], JSON.stringify({ name: "Local Supplier" }));
    assert.equal(update.params.length, 24);
  } finally {
    database.query = originalQuery;
    sqlite.run = originalSqliteRun;
    storeDatabase.queryForStore = originalTenantQuery;
    delete require.cache[syncPath];
  }
});

test("inventory sync preserves a detected version conflict instead of marking it synced", async () => {
  const statements = [];
  database.query = async () => ({ rows: [{ "?column?": 1 }] });
  sqlite.run = (sql, params) => {
    statements.push({ sql, params });
    return { changes: 1 };
  };
  storeDatabase.queryForStore = async () => ({ rows: [{ version: 5 }] });
  delete require.cache[syncPath];

  try {
    const { syncSingleItem } = require("../sync/syncPendingItems");
    const result = await syncSingleItem({
      id: 12,
      postgres_id: "remote-item-12",
      version: 4,
      deleted: 0,
      adminId: "admin-1",
      storeId: "store-1",
    });

    assert.deepEqual(result, { conflict: true });
    assert.match(statements[0].sql, /SET syncStatus = 'conflict'/);
  } finally {
    database.query = originalQuery;
    sqlite.run = originalSqliteRun;
    storeDatabase.queryForStore = originalTenantQuery;
    delete require.cache[syncPath];
  }
});
