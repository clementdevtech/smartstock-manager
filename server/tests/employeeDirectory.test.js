"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-employee-directory-"));
process.env.SMARTSTOCK_APP_DATA = appData;

const database = require("../sqlite");
const storeDatabase = require("../services/storeDatabase");
const csvController = require("../controllers/csvController");
const originalTenantQuery = storeDatabase.queryForStore;
const cloudEmployees = new Map();
let cloudAvailable = true;

storeDatabase.queryForStore = async (adminId, storeId, sql, params = []) => {
  if (!cloudAvailable) {
    throw Object.assign(new Error("database unavailable"), { code: "ECONNREFUSED" });
  }
  if (sql.includes("INSERT INTO smartstock_employees")) {
    const [
      id,
      fullName,
      phone,
      email,
      position,
      scopedAdminId,
      scopedStoreId,
      createdAt,
      deletedAt,
      deletedBy,
    ] = params;
    if (String(adminId) !== String(scopedAdminId) || String(storeId) !== String(scopedStoreId)) {
      throw new Error("tenant mismatch");
    }
    cloudEmployees.set(id, {
      id,
      full_name: fullName,
      phone,
      email,
      position,
      admin_id: String(adminId),
      store_id: String(storeId),
      created_at: createdAt,
      deleted_at: deletedAt,
      deleted_by: deletedBy,
    });
    return { rows: [{ id }] };
  }
  if (sql.includes("FROM smartstock_employees")) {
    return {
      rows: [...cloudEmployees.values()].filter((employee) =>
        employee.admin_id === String(adminId) &&
        employee.store_id === String(storeId)
      ),
    };
  }
  throw new Error("Unexpected employee sync query");
};

const employees = require("../controllers/employeeController");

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

test("employee directory stores locally, syncs remotely, and isolates stores", async () => {
  const created = await invoke(employees.createEmployee, {
    user: { id: "admin-a", adminId: "admin-a", storeId: "store-a" },
    body: { full_name: "Store A employee", email: "worker@example.test" },
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.syncStatus, "synced");
  assert.equal(cloudEmployees.size, 1);

  const otherStore = await invoke(employees.getEmployees, {
    user: { id: "admin-a", adminId: "admin-a", storeId: "store-b" },
  });
  assert.deepEqual(otherStore.body, []);

  const ownStore = await invoke(employees.getEmployees, {
    user: { id: "admin-a", adminId: "admin-a", storeId: "store-a" },
  });
  assert.equal(ownStore.body.length, 1);
  assert.equal(ownStore.body[0].full_name, "Store A employee");

  const csv = {
    body: null,
    header() {},
    attachment(name) {
      this.attachmentName = name;
    },
    send(body) {
      this.body = body;
    },
  };
  await csvController.exportCSV(
    {
      user: { id: "admin-a", adminId: "admin-a", storeId: "store-a" },
      params: { type: "employees" },
    },
    csv,
    assert.fail
  );
  assert.equal(csv.attachmentName, "employees.csv");
  assert.match(csv.body, /Store A employee/);
  assert.doesNotMatch(csv.body, /Offline employee/);

  const deleted = await invoke(employees.deleteEmployee, {
    user: {
      id: "admin-a",
      adminId: "admin-a",
      storeId: "store-a",
      role: "admin",
    },
    params: { id: ownStore.body[0].id },
  });
  assert.equal(deleted.statusCode, 200);
  assert.equal(deleted.body.syncStatus, "synced");
  assert.ok(cloudEmployees.get(ownStore.body[0].id).deleted_at);

  const hidden = await invoke(employees.getEmployees, {
    user: { id: "admin-a", adminId: "admin-a", storeId: "store-a" },
  });
  assert.deepEqual(hidden.body, []);

  const duplicateDelete = await invoke(employees.deleteEmployee, {
    user: {
      id: "admin-a",
      adminId: "admin-a",
      storeId: "store-a",
      role: "admin",
    },
    params: { id: ownStore.body[0].id },
  });
  assert.equal(duplicateDelete.statusCode, 409);

  const crossStoreDelete = await invoke(employees.deleteEmployee, {
    user: {
      id: "admin-a",
      adminId: "admin-a",
      storeId: "store-b",
      role: "admin",
    },
    params: { id: ownStore.body[0].id },
  });
  assert.equal(crossStoreDelete.statusCode, 404);
});

test("employee records remain available in SQLite when PostgreSQL is unavailable", async () => {
  cloudAvailable = false;
  const created = await invoke(employees.createEmployee, {
    user: { id: "admin-b", adminId: "admin-b", storeId: "store-b" },
    body: { full_name: "Offline employee" },
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.syncStatus, "pending");

  const listed = await invoke(employees.getEmployees, {
    user: { id: "admin-b", adminId: "admin-b", storeId: "store-b" },
  });
  assert.equal(listed.body.length, 1);
  assert.equal(listed.body[0].full_name, "Offline employee");
});

test.after(() => {
  storeDatabase.queryForStore = originalTenantQuery;
  database.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
