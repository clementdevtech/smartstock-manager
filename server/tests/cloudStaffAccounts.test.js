const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcryptjs");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-cloud-staff-"));
process.env.SMARTSTOCK_APP_DATA = appData;
process.env.JWT_SECRET = "cloud-staff-accounts-test-secret";
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const state = { user: null, access: null, statements: [], postgresAvailable: true };
const dbConfig = require("../config/db");

dbConfig.dbStatus = () => ({ connected: state.postgresAvailable });
dbConfig.query = async (text, params = []) => {
  if (!state.postgresAvailable) {
    throw Object.assign(new Error("database unavailable"), { code: "ECONNREFUSED" });
  }
  const sql = text.replace(/\s+/g, " ").trim();
  state.statements.push(sql);

  if (sql.startsWith("SELECT u.id::text AS id")) {
    if (!state.user || !state.access) return { rowCount: 0, rows: [] };
    return {
      rowCount: 1,
      rows: [{
        id: state.user.id,
        name: state.user.name,
        email: state.user.email,
        password: state.user.password,
        storeName: "Example Store",
        adminId: state.access.adminId,
        storeId: state.access.storeId,
        role: state.access.role,
        permissions: state.access.permissions,
        createdAt: new Date().toISOString(),
      }],
    };
  }

  if (sql.startsWith("SELECT u.*")) {
    if (!state.user || state.user.email !== params[0]) return { rowCount: 0, rows: [] };
    return {
      rowCount: 1,
      rows: [{
        ...state.user,
        store_id: null,
        store_name: "Example Store",
        staff_role: state.access.role,
        staff_admin_id: state.access.adminId,
        staff_store_id: state.access.storeId,
        staff_permissions: state.access.permissions,
      }],
    };
  }

  if (sql.startsWith("UPDATE users u")) {
    if (
      state.user?.email === params[1] &&
      state.access?.adminId === params[2] &&
      state.access?.storeId === params[3]
    ) {
      state.user.password = params[0];
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  }

  if (sql.startsWith("UPDATE smartstock_staff_access")) {
    if (
      state.user?.id === params[1] &&
      state.access?.adminId === params[2] &&
      state.access?.storeId === params[3]
    ) {
      state.access.permissions = JSON.parse(params[0]);
      return { rowCount: 1, rows: [{ id: state.user.id }] };
    }
    return { rowCount: 0, rows: [] };
  }

  return { rowCount: 0, rows: [] };
};

dbConfig.getPool = () => ({
  connect: async () => ({
    query: async (text, params = []) => {
      const sql = text.replace(/\s+/g, " ").trim();
      state.statements.push(sql);

      if (sql.startsWith("SELECT u.id::text AS id, sa.admin_id")) {
        if (!state.user || state.user.email !== params[0]) {
          return { rowCount: 0, rows: [] };
        }
        return {
          rowCount: 1,
          rows: [{
            id: state.user.id,
            admin_id: state.access.adminId,
            store_id: state.access.storeId,
          }],
        };
      }

      if (sql === "SELECT 1 FROM users WHERE LOWER(email) = $1 LIMIT 1") {
        return {
          rowCount: state.user?.email === params[0] ? 1 : 0,
          rows: [],
        };
      }

      if (sql.startsWith("INSERT INTO users")) {
        state.user = {
          id: "staff-user-1",
          name: params[0],
          email: params[1],
          password: params[2],
          role: "user",
        };
        return { rowCount: 1, rows: [state.user] };
      }

      if (sql.startsWith("INSERT INTO smartstock_staff_access")) {
        state.access = {
          adminId: params[1],
          storeId: params[2],
          role: params[3],
          permissions: JSON.parse(params[4]),
        };
        return { rowCount: 1, rows: [] };
      }

      if (sql.startsWith("UPDATE users SET name = $1")) {
        state.user.name = params[0];
        state.user.password = params[1];
        return { rowCount: 1, rows: [] };
      }

      if (sql.startsWith("UPDATE smartstock_staff_access")) {
        state.access.role = params[0];
        state.access.permissions = JSON.parse(params[1]);
        return { rowCount: 1, rows: [] };
      }

      return { rowCount: 0, rows: [] };
    },
    release() {},
  }),
});

const sqlite = require("../sqlite");
const storeDatabase = require("../services/storeDatabase");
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

const adminRequest = (body = {}) => ({
  user: { id: "admin-a", adminId: "admin-a", storeId: "store-a", role: "admin" },
  body,
});

test("online staff accounts persist in SQLite, sync to PostgreSQL, and authenticate offline", async () => {
  const originalNodeEnvForCreation = process.env.NODE_ENV;
  const originalConfiguredStatus = storeDatabase.isStoreDatabaseConfigured;
  process.env.NODE_ENV = "production";
  storeDatabase.isStoreDatabaseConfigured = async () => false;
  try {
    const unconfigured = await invoke(createUser, adminRequest({
      name: "Blocked Staff",
      email: "blocked@example.com",
      password: "a-strong-initial-password",
      role: "employee",
    }));
    assert.equal(unconfigured.statusCode, 409);
    assert.match(unconfigured.body.message, /configure and verify the store database/i);
    assert.equal(
      sqlite.get("SELECT id FROM local_users WHERE email = ?", ["blocked@example.com"]),
      undefined,
    );
  } finally {
    storeDatabase.isStoreDatabaseConfigured = originalConfiguredStatus;
    if (originalNodeEnvForCreation === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnvForCreation;
  }

  const created = await invoke(createUser, adminRequest({
    name: "Morgan Staff",
    email: "morgan@example.com",
    password: "a-strong-initial-password",
    role: "store_manager",
    permissions: ["sales", "customers"],
  }));
  assert.equal(created.statusCode, 201);
  assert.equal(state.user.email, "morgan@example.com");
  const localStaff = sqlite.get(
    `SELECT postgresId, syncStatus FROM local_users WHERE email = ?`,
    ["morgan@example.com"]
  );
  assert.equal(localStaff.postgresId, state.user.id);
  assert.equal(localStaff.syncStatus, "synced");
  assert.deepEqual(state.access, {
    adminId: "admin-a",
    storeId: "store-a",
    role: "store_manager",
    permissions: ["sales", "customers"],
  });
  assert.ok(state.statements.includes("COMMIT"));

  const originalNodeEnv = process.env.NODE_ENV;
  const originalGetStorePool = storeDatabase.getStorePool;
  process.env.NODE_ENV = "production";
  storeDatabase.getStorePool = async () => {
    throw Object.assign(new Error("not configured"), {
      code: "STORE_DATABASE_NOT_CONFIGURED",
      statusCode: 409,
    });
  };
  try {
    const blockedLogin = await invoke(loginUser, {
      body: { email: "morgan@example.com", password: "a-strong-initial-password" },
    });
    assert.equal(blockedLogin.statusCode, 409);
    assert.match(blockedLogin.body.message, /administrator must finish store database setup/i);
  } finally {
    storeDatabase.getStorePool = originalGetStorePool;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  }

  const login = await invoke(loginUser, {
    body: { email: "morgan@example.com", password: "a-strong-initial-password" },
  });
  assert.equal(login.statusCode, 200);
  assert.equal(login.body.user.role, "store_manager");
  assert.equal(login.body.user.name, "Morgan Staff");
  assert.equal(login.body.user.storeId, "store-a");
  assert.equal(login.body.user.storeName, "Example Store");
  assert.deepEqual(login.body.user.permissions, ["sales", "customers"]);

  state.postgresAvailable = false;
  const offlineLogin = await invoke(loginUser, {
    body: { email: "morgan@example.com", password: "a-strong-initial-password" },
  });
  assert.equal(offlineLogin.statusCode, 200);
  assert.equal(offlineLogin.body.user.role, "store_manager");
  state.postgresAvailable = true;

  const listed = await invoke(getUsers, adminRequest());
  assert.equal(listed.body.length, 1);
  assert.equal(listed.body[0].email, "morgan@example.com");
  assert.deepEqual(listed.body[0].permissions, ["sales", "customers"]);

  const updated = await invoke(updateUserPermissions, {
    ...adminRequest({ permissions: ["pos", "inventory"] }),
    params: { id: String(created.body.user.id) },
  });
  assert.equal(updated.statusCode, 200);
  assert.deepEqual(updated.body.user.permissions, ["pos", "inventory"]);
  const reauthenticated = await invoke(loginUser, {
    body: { email: "morgan@example.com", password: "a-strong-initial-password" },
  });
  assert.deepEqual(reauthenticated.body.user.permissions, ["pos", "inventory"]);

  const reset = await invoke(resetPassword, adminRequest({
    email: "morgan@example.com",
    password: "another-strong-password",
  }));
  assert.equal(reset.body.success, true);
  assert.equal(await bcrypt.compare("another-strong-password", state.user.password), true);
});

test.after(() => {
  sqlite.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
