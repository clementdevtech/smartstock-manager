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

const state = {
  user: null,
  access: null,
  admin: null,
  tenantManager: null,
  statements: [],
  tenantStatements: [],
  postgresAvailable: true,
};
const dbConfig = require("../config/db");

dbConfig.dbStatus = () => ({ connected: state.postgresAvailable });
dbConfig.query = async (text, params = []) => {
  if (!state.postgresAvailable) {
    throw Object.assign(new Error("database unavailable"), { code: "ECONNREFUSED" });
  }
  const sql = text.replace(/\s+/g, " ").trim();
  state.statements.push(sql);

  if (
    sql.includes("JOIN smartstock_staff_access sa") &&
    sql.includes("WHERE LOWER(u.email)")
  ) {
    if (
      !state.user ||
      !state.access ||
      state.access.role !== "store_manager" ||
      state.access.deletedAt ||
      state.user.email !== params[0]
    ) {
      return { rowCount: 0, rows: [] };
    }
    return {
      rowCount: 1,
      rows: [{
        id: state.user.id,
        name: state.user.name,
        email: state.user.email,
        password: state.user.password,
        store_name: "Example Store",
        admin_id: state.access.adminId,
        store_id: state.access.storeId,
        permissions: state.access.permissions,
      }],
    };
  }

  if (sql.includes("u.role IN ('admin', 'superadmin')")) {
    if (!state.admin || state.admin.email !== params[0]) return { rowCount: 0, rows: [] };
    return {
      rowCount: 1,
      rows: [state.admin],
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
    if (sql.includes("deleted_at = COALESCE")) {
      if (
        state.user?.id === params[0] &&
        state.access?.adminId === params[1] &&
        state.access?.storeId === params[2]
      ) {
        state.access.deletedAt = new Date();
        state.access.deletedBy = params[3];
        return {
          rowCount: 1,
          rows: [{ role: state.access.role, deleted_at: state.access.deletedAt }],
        };
      }
      return { rowCount: 0, rows: [] };
    }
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
const originalGetStorePool = storeDatabase.getStorePool;
const originalIsStoreDatabaseConfigured = storeDatabase.isStoreDatabaseConfigured;
storeDatabase.isStoreDatabaseConfigured = async () => true;
const tenantPool = {
  query: async (text, params = []) => {
    const sql = text.replace(/\s+/g, " ").trim();
    state.tenantStatements.push(sql);

    if (sql.startsWith("SELECT name, email, password_hash, permissions")) {
      if (
        !state.tenantManager?.deletedAt &&
        state.tenantManager?.adminId === params[0] &&
        state.tenantManager?.storeId === params[1] &&
        state.tenantManager?.email === params[2]
      ) {
        return { rowCount: 1, rows: [{
          name: state.tenantManager.name,
          email: state.tenantManager.email,
          password_hash: state.tenantManager.password,
          permissions: state.tenantManager.permissions,
        }] };
      }
      return { rowCount: 0, rows: [] };
    }

    if (sql.startsWith("INSERT INTO smartstock_staff_accounts")) {
      state.tenantManager = {
        adminId: params[0],
        storeId: params[1],
        email: params[2],
        name: params[3],
        password: params[4],
        permissions: JSON.parse(params[5]),
      };
      return { rowCount: 1, rows: [] };
    }

    if (sql.startsWith("UPDATE smartstock_staff_accounts")) {
      if (sql.includes("deleted_at")) {
        if (
          state.tenantManager?.adminId === params[2] &&
          state.tenantManager?.storeId === params[3] &&
          state.tenantManager?.email === params[4]
        ) {
          state.tenantManager.deletedAt = params[0];
          state.tenantManager.deletedBy = params[1];
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }
      if (
        state.tenantManager?.adminId === params[1] &&
        state.tenantManager?.storeId === params[2] &&
        state.tenantManager?.email === params[3]
      ) {
        state.tenantManager.permissions = JSON.parse(params[0]);
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    }

    return { rowCount: 0, rows: [] };
  },
};
storeDatabase.getStorePool = async () => tenantPool;
const {
  createUser,
  getUsers,
  resetPassword,
  updateUserPermissions,
  deleteUser,
} = require("../controllers/adminController");
const { loginUser, register } = require("../controllers/authController");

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

test("public registration rejects employee and manager self-registration", async () => {
  const statementsBefore = state.statements.length;
  const response = await invoke(register, {
    body: {
      email: "self-service@example.com",
      password: "a-strong-password",
      storeName: "Example Store",
      Admin: false,
    },
  });

  assert.equal(response.statusCode, 403);
  assert.match(response.body.message, /employees and managers must be created by their administrator/i);
  assert.equal(state.statements.length, statementsBefore);
});

test("admin login uses the default PostgreSQL account", async () => {
  state.admin = {
    id: "admin-user-1",
    name: "Example Admin",
    email: "admin@example.com",
    password: await bcrypt.hash("admin-password", 4),
    role: "admin",
    store_id: "store-a",
    store_name: "Example Store",
  };

  const login = await invoke(loginUser, {
    body: { email: state.admin.email, password: "admin-password" },
  });

  assert.equal(login.statusCode, 200);
  assert.equal(login.body.user.role, "admin");
  assert.equal(login.body.user.id, state.admin.id);
  assert.ok(state.statements.some((sql) => sql.includes("u.role IN ('admin', 'superadmin')")));
  state.admin = null;
});

test("employee login uses its SQLite password instead of a synced control account", async () => {
  state.user = {
    id: "employee-control-id",
    name: "Example Employee",
    email: "employee@example.com",
    password: await bcrypt.hash("control-only-password", 4),
    role: "user",
  };
  state.access = {
    adminId: "admin-a",
    storeId: "store-a",
    role: "employee",
    permissions: ["pos"],
  };
  sqlite.run(
    `INSERT INTO local_users (email, password, role, name, staffRole, storeId, adminId)
     VALUES (?, ?, 'user', ?, 'employee', ?, ?)`,
    [
      state.user.email,
      await bcrypt.hash("sqlite-password", 4),
      state.user.name,
      "store-a",
      "admin-a",
    ],
  );

  const valid = await invoke(loginUser, {
    body: { email: state.user.email, password: "sqlite-password" },
  });
  const controlPassword = await invoke(loginUser, {
    body: { email: state.user.email, password: "control-only-password" },
  });

  assert.equal(valid.statusCode, 200);
  assert.equal(valid.body.user.role, "employee");
  assert.equal(controlPassword.statusCode, 401);
  sqlite.run("DELETE FROM local_users WHERE email = ?", [state.user.email]);
  state.user = null;
  state.access = null;
});

test("managers authenticate against their admin PostgreSQL and migrate legacy accounts", async () => {
  const configuredCheck = storeDatabase.isStoreDatabaseConfigured;
  storeDatabase.isStoreDatabaseConfigured = async () => false;
  try {
    const managerWithoutDatabase = await invoke(createUser, adminRequest({
      name: "Unconfigured Manager",
      email: "unconfigured-manager@example.com",
      password: "a-strong-initial-password",
      role: "store_manager",
    }));
    assert.equal(managerWithoutDatabase.statusCode, 409);
    assert.equal(
      sqlite.get("SELECT id FROM local_users WHERE email = ?", ["unconfigured-manager@example.com"]),
      undefined,
    );
  } finally {
    storeDatabase.isStoreDatabaseConfigured = configuredCheck;
  }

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
  assert.deepEqual(state.tenantManager, {
    adminId: "admin-a",
    storeId: "store-a",
    email: "morgan@example.com",
    name: "Morgan Staff",
    password: state.user.password,
    permissions: ["sales", "customers"],
  });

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

  state.tenantManager = null;
  const originalPasswordHash = state.user.password;
  const login = await invoke(loginUser, {
    body: { email: "morgan@example.com", password: "a-strong-initial-password" },
  });
  assert.equal(login.statusCode, 200);
  assert.equal(login.body.user.role, "store_manager");
  assert.equal(login.body.user.name, "Morgan Staff");
  assert.equal(login.body.user.storeId, "store-a");
  assert.equal(login.body.user.storeName, "Example Store");
  assert.deepEqual(login.body.user.permissions, ["sales", "customers"]);
  assert.equal(state.tenantManager.password, originalPasswordHash);
  assert.ok(state.tenantStatements.some((sql) => sql.startsWith("INSERT INTO smartstock_staff_accounts")));

  state.postgresAvailable = false;
  const offlineLogin = await invoke(loginUser, {
    body: { email: "morgan@example.com", password: "a-strong-initial-password" },
  });
  assert.equal(offlineLogin.statusCode, 503);
  assert.match(offlineLogin.body.message, /administrator's PostgreSQL database/i);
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
  assert.equal(
    await bcrypt.compare("another-strong-password", state.tenantManager.password),
    true,
  );

  const originalQueryForStore = storeDatabase.queryForStore;
  storeDatabase.queryForStore = async (adminId, storeId, sql, params) => {
    assert.equal(adminId, "admin-a");
    assert.equal(storeId, "store-a");
    assert.match(sql, /UPDATE smartstock_staff_accounts/);
    assert.equal(params[4], "morgan@example.com");
    state.tenantManager.deletedAt = params[0];
    state.tenantManager.deletedBy = params[1];
    return { rowCount: 1, rows: [] };
  };
  let deleted;
  try {
    deleted = await invoke(deleteUser, {
      ...adminRequest(),
      params: { id: String(created.body.user.id) },
    });
  } finally {
    storeDatabase.queryForStore = originalQueryForStore;
  }
  assert.equal(deleted.statusCode, 200);
  assert.ok(deleted.body.purgeAt);
  assert.ok(state.access.deletedAt);
  assert.ok(state.tenantManager.deletedAt);
  assert.ok(sqlite.get(
    "SELECT deletedAt FROM local_users WHERE id = ?",
    [created.body.user.id],
  ).deletedAt);

  const hidden = await invoke(getUsers, adminRequest());
  assert.deepEqual(hidden.body, []);
  const blockedLogin = await invoke(loginUser, {
    body: { email: "morgan@example.com", password: "another-strong-password" },
  });
  assert.equal(blockedLogin.statusCode, 401);

  const duplicateDelete = await invoke(deleteUser, {
    ...adminRequest(),
    params: { id: String(created.body.user.id) },
  });
  assert.equal(duplicateDelete.statusCode, 409);
});

test.after(() => {
  storeDatabase.getStorePool = originalGetStorePool;
  storeDatabase.isStoreDatabaseConfigured = originalIsStoreDatabaseConfigured;
  sqlite.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
