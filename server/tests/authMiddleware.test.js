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

test("authenticated admin without a store is assigned one before request handlers run", async () => {
  const originalQuery = db.query;
  const calls = [];
  db.query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes("CREATE TABLE IF NOT EXISTS smartstock_staff_access") ||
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

test.after(() => {
  require("../sqlite").raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
