const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const jwt = require("jsonwebtoken");
const os = require("node:os");
const path = require("node:path");
const db = require("../config/db");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-auth-middleware-"));
process.env.SMARTSTOCK_APP_DATA = appData;
process.env.JWT_SECRET = "auth-middleware-test-secret";
const sqlite = require("../sqlite");

function cacheEmployee(email) {
  sqlite.run(
    `INSERT INTO local_users
       (email, password, role, name, staffRole, storeId, adminId)
     VALUES (?, 'unused-hash', 'user', 'Cached Employee', 'employee', 'store-1', 'admin-1')`,
    [email],
  );
}

async function authenticateCachedEmployee(email) {
  const middlewarePath = require.resolve("../middleware/authMiddleware");
  delete require.cache[middlewarePath];
  const { protect } = require("../middleware/authMiddleware");
  const req = {
    baseUrl: "/api/auth",
    path: "/me",
    method: "GET",
    headers: {
      authorization: `Bearer ${jwt.sign({
        id: "employee-1",
        email,
        role: "employee",
        adminId: "admin-1",
        storeId: "store-1",
      }, process.env.JWT_SECRET)}`,
    },
  };
  let responseStatus = null;
  let nextCalled = false;
  const res = {
    status(code) {
      responseStatus = code;
      return this;
    },
    json() {},
  };

  try {
    await protect(req, res, () => {
      nextCalled = true;
    });
    return { req, responseStatus, nextCalled };
  } finally {
    delete require.cache[middlewarePath];
  }
}

test("authenticated admin without a store is assigned one before request handlers run", async () => {
  const originalQuery = db.query;
  const calls = [];
  db.query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes("ALTER TABLE users") ||
        sql.includes("idx_users_deleted_admins") ||
        sql.includes("CREATE TABLE IF NOT EXISTS smartstock_staff_access") ||
        sql.includes("ALTER TABLE smartstock_staff_access") ||
        sql.includes("idx_smartstock_staff_access_deleted_at") ||
        sql.includes("CREATE INDEX IF NOT EXISTS idx_smartstock_staff_access_tenant")) {
      return { rows: [] };
    }
    if (sql.includes("FROM users u") && sql.includes("smartstock_staff_access")) {
      return {
        rows: [{
          id: "admin-1",
          name: "Store Admin",
          email: "admin@example.com",
          role: "admin",
          storeId: null,
          adminId: null,
          permissions: [],
        }],
      };
    }
    if (sql.includes("INSERT INTO stores")) return { rows: [{ id: "store-1" }] };
    throw new Error(`Unexpected query: ${sql}`);
  };

  const middlewarePath = require.resolve("../middleware/authMiddleware");
  delete require.cache[middlewarePath];
  const { protect } = require("../middleware/authMiddleware");
  const req = {
    headers: {
      authorization: `Bearer ${jwt.sign({ id: "admin-1", role: "admin" }, process.env.JWT_SECRET)}`,
    },
  };
  let responseStatus = null;
  const res = {
    status(code) {
      responseStatus = code;
      return this;
    },
    json() {},
  };
  let nextCalled = false;

  try {
    await protect(req, res, () => {
      nextCalled = true;
    });

    assert.equal(responseStatus, null);
    assert.equal(nextCalled, true);
    assert.equal(req.user.storeId, "store-1");
    assert.ok(calls.some(({ sql, params }) =>
      sql.includes("INSERT INTO stores") &&
      params[0] === "Store Admin" &&
      params[1] === "admin-1"
    ));
  } finally {
    db.query = originalQuery;
    delete require.cache[middlewarePath];
  }
});

test("employee authentication resolves the local identity before colliding PostgreSQL ids", async () => {
  const originalQuery = db.query;
  const calls = [];
  db.query = async (sql) => {
    calls.push(sql);
    if (sql.includes("ALTER TABLE users") ||
        sql.includes("idx_users_deleted_admins") ||
        sql.includes("CREATE TABLE IF NOT EXISTS smartstock_staff_access") ||
        sql.includes("ALTER TABLE smartstock_staff_access") ||
        sql.includes("idx_smartstock_staff_access_deleted_at") ||
        sql.includes("CREATE INDEX IF NOT EXISTS idx_smartstock_staff_access_tenant")) {
      return { rows: [] };
    }
    if (sql.includes("FROM users u") && sql.includes("smartstock_staff_access")) {
      return {
        rows: [{
          id: "1",
          name: "QA Administrator",
          email: "qa-admin@example.test",
          role: "admin",
          storeId: "1",
          adminId: null,
          permissions: [],
        }],
      };
    }
    throw new Error(`Unexpected query: ${sql}`);
  };
  sqlite.run(
    `INSERT INTO local_users
       (id, email, password, name, staffRole, permissions, storeId, adminId)
     VALUES (1, ?, 'unused-hash', 'QA Employee', 'employee', ?, 'store-1', 'admin-1')`,
    ["qa-employee@example.test", JSON.stringify(["dashboard"])],
  );

  const middlewarePath = require.resolve("../middleware/authMiddleware");
  delete require.cache[middlewarePath];
  const { protect } = require("../middleware/authMiddleware");
  const req = {
    baseUrl: "/api/auth",
    path: "/me",
    method: "GET",
    headers: {
      authorization: `Bearer ${jwt.sign({
        id: 1,
        email: "qa-employee@example.test",
        role: "employee",
        adminId: "admin-1",
        storeId: "store-1",
      }, process.env.JWT_SECRET)}`,
    },
  };
  let responseStatus = null;
  const res = {
    status(code) {
      responseStatus = code;
      return this;
    },
    json() {},
  };
  let nextCalled = false;

  try {
    await protect(req, res, () => {
      nextCalled = true;
    });

    assert.equal(responseStatus, null);
    assert.equal(nextCalled, true);
    assert.equal(req.user.role, "employee");
    assert.equal(req.user.authSource, "sqlite");
    assert.equal(req.user.email, "qa-employee@example.test");
    assert.equal(calls.some((sql) => sql.includes("FROM users u")), false);
  } finally {
    sqlite.run("DELETE FROM local_users WHERE email = ?", ["qa-employee@example.test"]);
    db.query = originalQuery;
    delete require.cache[middlewarePath];
  }
});

test("a deleted admin's online token is rejected rather than trusted from its claims", async () => {
  const originalQuery = db.query;
  const originalDbStatus = db.dbStatus;
  db.dbStatus = () => ({ connected: true });
  db.query = async (sql) => {
    if (
      sql.includes("ALTER TABLE users") ||
      sql.includes("idx_users_deleted_admins") ||
      sql.includes("CREATE TABLE IF NOT EXISTS smartstock_staff_access") ||
      sql.includes("ALTER TABLE smartstock_staff_access") ||
      sql.includes("idx_smartstock_staff_access_deleted_at") ||
      sql.includes("CREATE INDEX IF NOT EXISTS idx_smartstock_staff_access_tenant")
    ) {
      return { rows: [] };
    }
    if (sql.includes("FROM users u")) return { rows: [] };
    throw new Error(`Unexpected query: ${sql}`);
  };

  const middlewarePath = require.resolve("../middleware/authMiddleware");
  delete require.cache[middlewarePath];
  const { protect } = require("../middleware/authMiddleware");
  const req = {
    headers: {
      authorization: `Bearer ${jwt.sign({
        id: "deleted-admin",
        email: "deleted@example.test",
        role: "admin",
        storeId: "store-1",
      }, process.env.JWT_SECRET)}`,
    },
  };
  let responseStatus = null;
  let responseBody;
  const res = {
    status(code) {
      responseStatus = code;
      return this;
    },
    json(body) {
      responseBody = body;
    },
  };

  try {
    await protect(req, res, () => assert.fail("Deleted administrator token was accepted"));
    assert.equal(responseStatus, 401);
    assert.match(responseBody.message, /no longer active/i);
  } finally {
    db.query = originalQuery;
    db.dbStatus = originalDbStatus;
    delete require.cache[middlewarePath];
  }
});

test("revoked employee access is rejected even when its local cache is still active", async () => {
  const originalQuery = db.query;
  const originalDbStatus = db.dbStatus;
  const email = "revoked-employee@example.test";
  db.dbStatus = () => ({ connected: true });
  db.query = async (sql) => {
    if (sql.includes("SELECT sa.deleted_at")) return { rows: [] };
    return { rows: [] };
  };
  cacheEmployee(email);

  try {
    const result = await authenticateCachedEmployee(email);
    assert.equal(result.responseStatus, 401);
    assert.equal(result.nextCalled, false);
  } finally {
    sqlite.run("DELETE FROM local_users WHERE email = ?", [email]);
    db.query = originalQuery;
    db.dbStatus = originalDbStatus;
  }
});

test("staff authentication fails closed when the control revocation lookup errors", async () => {
  const originalQuery = db.query;
  const originalDbStatus = db.dbStatus;
  const email = "lookup-error-employee@example.test";
  db.dbStatus = () => ({ connected: true });
  db.query = async (sql) => {
    if (sql.includes("SELECT sa.deleted_at")) {
      throw Object.assign(new Error("Control database unavailable"), { code: "ETIMEDOUT" });
    }
    return { rows: [] };
  };
  cacheEmployee(email);

  try {
    const result = await authenticateCachedEmployee(email);
    assert.equal(result.responseStatus, 503);
    assert.equal(result.nextCalled, false);
  } finally {
    sqlite.run("DELETE FROM local_users WHERE email = ?", [email]);
    db.query = originalQuery;
    db.dbStatus = originalDbStatus;
  }
});

test("cached employee remains authorized while PostgreSQL is offline", async () => {
  const originalQuery = db.query;
  const originalDbStatus = db.dbStatus;
  const email = "offline-employee@example.test";
  db.dbStatus = () => ({ connected: false });
  db.query = async () => {
    assert.fail("Control PostgreSQL should not be queried while disconnected");
  };
  cacheEmployee(email);

  try {
    const result = await authenticateCachedEmployee(email);
    assert.equal(result.responseStatus, null);
    assert.equal(result.nextCalled, true);
    assert.equal(result.req.user.authSource, "sqlite");
  } finally {
    sqlite.run("DELETE FROM local_users WHERE email = ?", [email]);
    db.query = originalQuery;
    db.dbStatus = originalDbStatus;
  }
});

test("offline staff token claims are rejected without a cached employee record", async () => {
  const originalQuery = db.query;
  const originalDbStatus = db.dbStatus;
  db.dbStatus = () => ({ connected: false });
  db.query = async () => {
    assert.fail("Control PostgreSQL should not be queried while disconnected");
  };

  try {
    const result = await authenticateCachedEmployee("uncached-employee@example.test");
    assert.equal(result.responseStatus, 401);
    assert.equal(result.nextCalled, false);
  } finally {
    db.query = originalQuery;
    db.dbStatus = originalDbStatus;
  }
});

test.after(() => {
  sqlite.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
