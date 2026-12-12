const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcryptjs");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-staff-accounts-"));
process.env.SMARTSTOCK_APP_DATA = appData;
process.env.JWT_SECRET = "staff-accounts-test-secret";
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const db = require("../sqlite");
const {
  createUser,
  getUsers,
  resetPassword,
  updateUserPermissions,
} = require("../controllers/adminController");
const { loginUser } = require("../controllers/authController");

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

const adminRequest = (storeId = "store-a", extra = {}) => ({
  user: {
    id: "admin-a",
    adminId: "admin-a",
    storeId,
    role: "admin",
  },
  body: {},
  ...extra,
});

test("admin creates scoped employee accounts that authenticate from SQLite", async () => {
  const created = await invoke(createUser, adminRequest("store-a", {
    body: {
      name: "Riley Staff",
      email: "riley@example.com",
      password: "a-strong-initial-password",
      role: "employee",
      permissions: ["sales", "customers"],
    },
  }));

  assert.equal(created.statusCode, 201);
  assert.equal(created.body.user.role, "employee");
  assert.deepEqual(created.body.user.permissions, ["sales", "customers"]);
  assert.equal(Object.prototype.hasOwnProperty.call(created.body.user, "password"), false);

  const stored = db.get(
    `SELECT role, staffRole, permissions, storeId, adminId
     FROM local_users WHERE email = ?`,
    ["riley@example.com"]
  );
  assert.equal(stored.role, "user");
  assert.equal(stored.staffRole, "employee");
  assert.deepEqual(JSON.parse(stored.permissions), ["sales", "customers"]);
  assert.equal(stored.storeId, "store-a");
  assert.equal(stored.adminId, "admin-a");

  const listed = await invoke(getUsers, adminRequest("store-a"));
  const wrongStore = await invoke(getUsers, adminRequest("store-b"));
  assert.equal(listed.body.length, 1);
  assert.equal(listed.body[0].email, "riley@example.com");
  assert.equal(wrongStore.body.length, 0);

  const loginResponse = await invoke(loginUser, {
    body: { email: "riley@example.com", password: "a-strong-initial-password" },
  });
  assert.equal(loginResponse.statusCode, 200);
  assert.equal(loginResponse.body.user.role, "employee");
  assert.deepEqual(loginResponse.body.user.permissions, ["sales", "customers"]);
});

test("staff permissions reject unknown pages and password reset stays store-scoped", async () => {
  const invalid = await invoke(createUser, adminRequest("store-a", {
    body: {
      name: "Invalid Staff",
      email: "invalid@example.com",
      password: "a-strong-initial-password",
      role: "employee",
      permissions: ["super-admin"],
    },
  }));
  assert.equal(invalid.statusCode, 400);

  const permissionsResponse = await invoke(updateUserPermissions, adminRequest("store-a", {
    params: { id: "1" },
    body: { permissions: ["pos", "inventory"] },
  }));
  assert.equal(permissionsResponse.statusCode, 200);
  assert.deepEqual(permissionsResponse.body.user.permissions, ["pos", "inventory"]);
  const storedPermissions = db.get(
    `SELECT permissions FROM local_users WHERE email = ?`,
    ["riley@example.com"]
  );
  assert.deepEqual(JSON.parse(storedPermissions.permissions), ["pos", "inventory"]);

  const invalidPermissions = await invoke(updateUserPermissions, adminRequest("store-a", {
    params: { id: "1" },
    body: { permissions: ["super-admin"] },
  }));
  assert.equal(invalidPermissions.statusCode, 400);

  const forbiddenPermissionUpdate = await invoke(updateUserPermissions, adminRequest("store-b", {
    params: { id: "1" },
    body: { permissions: ["sales"] },
  }));
  assert.equal(forbiddenPermissionUpdate.statusCode, 404);

  const forbiddenReset = await invoke(resetPassword, adminRequest("store-b", {
    body: { email: "riley@example.com", password: "another-strong-password" },
  }));
  assert.equal(forbiddenReset.statusCode, 404);

  const reset = await invoke(resetPassword, adminRequest("store-a", {
    body: { email: "riley@example.com", password: "another-strong-password" },
  }));
  assert.equal(reset.body.success, true);
  const updated = db.get("SELECT password FROM local_users WHERE email = ?", ["riley@example.com"]);
  assert.equal(await bcrypt.compare("another-strong-password", updated.password), true);
});

test.after(() => {
  db.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
