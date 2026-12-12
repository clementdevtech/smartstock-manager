"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const storeDatabase = require("../services/storeDatabase");

function createResponse() {
  return {
    body: null,
    statusCode: 200,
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

test("employee directory sync and sales targets use the authenticated store database", async () => {
  const originalTenantQuery = storeDatabase.queryForStore;
  const calls = [];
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
    return { rows: [{ id: "target-1", target_amount: "100" }] };
  };

  const employeePath = require.resolve("../controllers/employeeController");
  const targetPath = require.resolve("../controllers/targetController");
  delete require.cache[employeePath];
  delete require.cache[targetPath];
  const employees = require("../controllers/employeeController");
  const targets = require("../controllers/targetController");

  try {
    const req = {
      user: { id: "admin-1", storeId: "store-1" },
      params: { period: "monthly" },
    };
    const employeeResponse = createResponse();
    await employees.getEmployees(req, employeeResponse, assert.fail);
    const targetResponse = createResponse();
    await targets.getActiveTarget(req, targetResponse, assert.fail);

    assert.equal(employeeResponse.body[0].full_name, "Store employee");
    assert.equal(targetResponse.body.target_amount, "100");
    assert.equal(calls.length, 2);
    assert.ok(calls.every(({ adminId, storeId }) =>
      adminId === "admin-1" && storeId === "store-1"
    ));
    assert.ok(calls.some(({ sql }) => sql.includes("smartstock_employees")));
    assert.ok(calls.some(({ sql }) => sql.includes("smartstock_sales_targets")));
  } finally {
    storeDatabase.queryForStore = originalTenantQuery;
    delete require.cache[employeePath];
    delete require.cache[targetPath];
  }
});
