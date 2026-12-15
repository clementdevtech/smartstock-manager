"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-staff-restore-"));
process.env.SMARTSTOCK_APP_DATA = appData;

const database = require("../sqlite");
const storeDatabase = require("../services/storeDatabase");
const originalQueryForStore = storeDatabase.queryForStore;
let employeeDeleted = true;
storeDatabase.queryForStore = async (adminId, storeId, sql, params) => {
  assert.match(sql, /UPDATE smartstock_employees/);
  if (
    String(adminId) !== "admin-1" ||
    String(storeId) !== "store-1" ||
    params[0] !== "employee-1" ||
    !employeeDeleted
  ) {
    return { rowCount: 0, rows: [] };
  }
  employeeDeleted = false;
  return { rowCount: 1, rows: [{ id: "employee-1" }] };
};

const { restoreDeletedStaff } = require("../controllers/staffRecoveryController");

function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        resolve(this);
      },
    };
    Promise.resolve(handler(req, res, reject)).catch(reject);
  });
}

test("Super Admin restoration reactivates the scoped employee record", async () => {
  database.run(
    `INSERT INTO local_employees
       (id, full_name, adminId, storeId, syncStatus, deletedAt, deletedBy)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      "employee-1",
      "Recovered Employee",
      "admin-1",
      "store-1",
      "synced",
      new Date().toISOString(),
      "admin-1",
    ],
  );

  const restored = await invoke(restoreDeletedStaff, {
    body: {
      type: "employee_record",
      recordId: "employee-1",
      adminId: "admin-1",
      storeId: "store-1",
    },
  });

  assert.equal(restored.statusCode, 200);
  assert.equal(restored.body.success, true);
  const employee = database.get(
    "SELECT deletedAt, deletedBy, syncStatus FROM local_employees WHERE id = ?",
    ["employee-1"],
  );
  assert.equal(employee.deletedAt, null);
  assert.equal(employee.deletedBy, null);
  assert.equal(employee.syncStatus, "synced");

  const expiredOrForeign = await invoke(restoreDeletedStaff, {
    body: {
      type: "employee_record",
      recordId: "employee-1",
      adminId: "other-admin",
      storeId: "store-1",
    },
  });
  assert.equal(expiredOrForeign.statusCode, 410);
});

test.after(() => {
  storeDatabase.queryForStore = originalQueryForStore;
  database.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
