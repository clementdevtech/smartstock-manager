"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const database = require("../config/db");
const storeDatabase = require("../services/storeDatabase");
const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-report-routing-"));
process.env.SMARTSTOCK_APP_DATA = appData;
const sqlite = require("../sqlite");

const controllerPath = require.resolve("../controllers/reportController");

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    header(name, value) {
      this.headers[name] = value;
      return this;
    },
    attachment(name) {
      this.attachmentName = name;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
  };
}

test("sales reports use tenant PostgreSQL and employee CSV uses scoped SQLite", async () => {
  const originalQuery = database.query;
  const originalTenantQuery = storeDatabase.queryForStore;
  const calls = [];
  database.query = async () => {
    throw new Error("Sales report must not query the control database");
  };
  storeDatabase.queryForStore = async (adminId, storeId, sql, params) => {
    calls.push({ adminId, storeId, sql, params });
    if (sql.includes("smartstock_employees")) {
      return {
        rows: [{
          id: "employee-1",
          full_name: "Store employee",
          admin_id: adminId,
          store_id: storeId,
          created_at: new Date().toISOString(),
        }],
      };
    }
    if (sql.includes("payment_status")) {
      return { rows: [{ payment_status: "paid", total: "25" }] };
    }
    return { rows: [{ sale_id: "sale-1", total: "25" }] };
  };
  delete require.cache[controllerPath];
  const controller = require("../controllers/reportController");

  try {
    const req = {
      user: { id: "admin-1", storeId: "store-1" },
      query: {},
      params: {},
    };
    const summary = createResponse();
    await controller.cashVsCredit(req, summary, assert.fail);
    assert.deepEqual(summary.body, { paid: 25, credit: 0, pending: 0 });

    const csv = createResponse();
    await controller.exportCSV({
      ...req,
      params: { table: "sales" },
    }, csv, assert.fail);
    assert.equal(csv.attachmentName, "sales.csv");
    assert.match(csv.body, /sale-1/);
    await controller.exportCSV({
      ...req,
      params: { table: "expenses" },
    }, createResponse(), assert.fail);
    sqlite.run(
      `INSERT INTO local_employees (id, full_name, adminId, storeId)
       VALUES (?, ?, ?, ?)`,
      ["employee-1", "Store employee", "admin-1", "store-1"]
    );
    const employeeCsv = createResponse();
    await controller.exportCSV({
      ...req,
      params: { table: "employees" },
    }, employeeCsv, assert.fail);
    assert.equal(employeeCsv.attachmentName, "employees.csv");
    assert.match(employeeCsv.body, /Store employee/);
    assert.equal(calls.length, 5);
    assert.ok(calls.every(({ adminId, storeId }) =>
      adminId === "admin-1" && storeId === "store-1"
    ));
    assert.ok(calls.some(({ sql }) => sql.includes("smartstock_sales")));
    assert.ok(calls.some(({ sql }) => sql.includes("smartstock_expenses")));
    assert.ok(calls.some(({ sql }) => sql.includes("smartstock_employees")));
  } finally {
    database.query = originalQuery;
    storeDatabase.queryForStore = originalTenantQuery;
    delete require.cache[controllerPath];
    sqlite.raw.close();
    fs.rmSync(appData, { recursive: true, force: true });
  }
});
