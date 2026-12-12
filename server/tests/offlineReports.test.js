"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-offline-report-"));
process.env.SMARTSTOCK_APP_DATA = appData;
process.env.POSTGRES_ONLINE = "true";
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const database = require("../sqlite");
const { generateAutoTarget } = require("../controllers/reportController");

test("auto sales target uses SQLite when the actual PostgreSQL connection is offline", async (t) => {
  t.after(() => {
    database.raw.close();
    fs.rmSync(appData, { recursive: true, force: true });
  });

  database.run(
    `INSERT INTO offline_sales (saleId, receiptNo, items, subtotal, tax, total, adminId, storeId)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ["sale-offline-1", "R-OFFLINE-1", "[]", 100, 0, 100, "admin-1", "store-1"]
  );
  const response = {
    statusCode: 200,
    body: null,
    json(body) {
      this.body = body;
      return this;
    },
  };

  await generateAutoTarget(
    { body: { period: "daily" }, user: { adminId: "admin-1", storeId: "store-1" } },
    response,
    (error) => {
      if (error) throw error;
    }
  );

  assert.equal(response.body.success, true);
  assert.equal(response.body.target.targetAmount, 110);
  assert.equal(
    database.get(
      "SELECT targetAmount FROM local_sales_targets WHERE adminId = ?",
      ["admin-1"]
    ).targetAmount,
    110
  );
});
