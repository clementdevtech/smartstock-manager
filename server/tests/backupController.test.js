"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const database = require("../config/db");
const storeDatabase = require("../services/storeDatabase");

const controllerPath = require.resolve("../controllers/backupController");

test("JSON restore writes sales and inventory through the store transaction", async () => {
  const originalQuery = database.query;
  const originalTransaction = storeDatabase.withStoreTransaction;
  const statements = [];
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "smartstock-backup-test-"));
  const filePath = path.join(tempDir, "backup.json");
  await fs.writeFile(filePath, JSON.stringify({
    meta: { adminId: "admin-1", storeId: "store-1" },
    items: [{
      id: "c0703a14-5981-4c94-8a4c-a8ac2a263547",
      sku: "SKU-1",
      name: "Test item",
      quantity: 3,
    }],
    sales: [{
      sale_id: "sale-1",
      receipt_no: "receipt-1",
      items: [{ name: "Test item", quantity: 1 }],
      subtotal: 10,
      total: 10,
      gross_profit: 4,
      currency: "KES",
      payment_method: "cash",
      payment_status: "paid",
      amount_paid: 10,
      sale_date: "2025-01-01T00:00:00.000Z",
    }],
  }));

  database.query = async (sql) => {
    if (sql.includes("to_regclass('public.smartstock_payment_intents')")) {
      return { rows: [{ table_name: null }] };
    }
    return { rows: [] };
  };
  storeDatabase.withStoreTransaction = async (_adminId, _storeId, callback) =>
    callback({
      async query(sql) {
        statements.push(sql);
        return { rows: [] };
      },
    });
  delete require.cache[controllerPath];
  const controller = require("../controllers/backupController");

  try {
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
    await controller.importBackup({
      user: { id: "admin-1", adminId: "admin-1", storeId: "store-1" },
      file: { path: filePath },
    }, response, (error) => {
      nextError = error;
    });

    assert.equal(nextError, undefined);
    assert.deepEqual(response.body, { message: "Backup imported successfully" });
    assert.ok(statements.some((sql) => sql.includes("DELETE FROM smartstock_sales")));
    assert.ok(statements.some((sql) => sql.includes("DELETE FROM items")));
    assert.ok(statements.some((sql) => sql.includes("INSERT INTO smartstock_sales")));
    assert.equal(statements.some((sql) => sql.includes("DELETE FROM sales")), false);
    await assert.rejects(fs.access(filePath));
  } finally {
    database.query = originalQuery;
    storeDatabase.withStoreTransaction = originalTransaction;
    delete require.cache[controllerPath];
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
