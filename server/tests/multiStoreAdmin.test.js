"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const jwt = require("jsonwebtoken");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-multi-store-"));
process.env.SMARTSTOCK_APP_DATA = appData;
process.env.JWT_SECRET = "multi-store-admin-test-secret";
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const database = require("../config/db");
const originalQuery = database.query;
const originalGetPool = database.getPool;
const originalDbStatus = database.dbStatus;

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

test("existing administrator can be assigned another store without duplicating accounts", async () => {
  const statements = [];
  let existingRole = "admin";
  let existingDeletedAt = null;
  const client = {
    async query(sql, params = []) {
      const statement = sql.replace(/\s+/g, " ").trim();
      statements.push({ sql: statement, params });
      if (statement.includes("FROM users") && statement.includes("FOR UPDATE")) {
        return existingRole
          ? {
              rows: [{
                id: "admin-1",
                name: "Original Admin",
                email: "owner@example.com",
                role: existingRole,
                deleted_at: existingDeletedAt,
              }],
            }
          : { rows: [] };
      }
      if (statement.includes("INSERT INTO stores")) return { rows: [{ id: "store-2" }] };
      return { rows: [] };
    },
    release() {},
  };
  database.getPool = () => ({ connect: async () => client });

  const controllerPath = require.resolve("../controllers/superAdminController");
  delete require.cache[controllerPath];
  const { createAdmin } = require("../controllers/superAdminController");
  try {
    const reused = await invoke(createAdmin, {
      body: {
        email: "Owner@Example.com",
        storeName: "Second Store",
        storeLocation: "West Market",
      },
    });

    assert.equal(reused.statusCode, 201);
    assert.equal(reused.body.reusedAdmin, true);
    assert.equal(reused.body.admin.id, "admin-1");
    assert.equal(reused.body.admin.storeId, "store-2");
    assert.equal(reused.body.productKey, null);
    assert.ok(statements.some(({ sql }) => sql.includes("INSERT INTO stores")));
    assert.ok(!statements.some(({ sql }) =>
      /INSERT INTO (users|product_keys|licensed_users)/.test(sql)
    ));
    assert.ok(statements.some(({ sql }) => sql === "COMMIT"));

    statements.length = 0;
    existingRole = "user";
    existingDeletedAt = null;
    const conflict = await invoke(createAdmin, {
      body: {
        email: "owner@example.com",
        storeName: "Not A Store",
        storeLocation: "",
      },
    });
    assert.equal(conflict.statusCode, 409);
    assert.ok(statements.some(({ sql }) => sql === "ROLLBACK"));
    assert.ok(!statements.some(({ sql }) => sql.includes("INSERT INTO stores")));

    statements.length = 0;
    existingRole = "admin";
    existingDeletedAt = new Date();
    const recovering = await invoke(createAdmin, {
      body: {
        email: "owner@example.com",
        storeName: "Third Store",
        storeLocation: "",
      },
    });
    assert.equal(recovering.statusCode, 409);
    assert.match(recovering.body.message, /recovery period/i);
    assert.ok(!statements.some(({ sql }) => sql.includes("INSERT INTO stores")));
  } finally {
    database.getPool = originalGetPool;
    delete require.cache[controllerPath];
  }
});

test("admin store selection only issues a token for an owned store", async () => {
  database.dbStatus = () => ({ connected: true });
  database.query = async (sql, params = []) => {
    if (sql.includes("WHERE s.admin_id::text = $1")) {
      return {
        rows: [
          { storeId: "store-1", storeName: "First Store", location: "North" },
          { storeId: "store-2", storeName: "Second Store", location: "West" },
        ],
      };
    }
    if (sql.includes("WHERE s.id::text = $1 AND s.admin_id::text = $2")) {
      if (params[0] !== "store-2" || params[1] !== "admin-1") return { rows: [] };
      return {
        rows: [{ storeId: "store-2", storeName: "Second Store", location: "West" }],
      };
    }
    throw new Error("Unexpected admin store query");
  };

  const controllerPath = require.resolve("../controllers/authController");
  delete require.cache[controllerPath];
  const { listAdminStores, selectAdminStore } = require("../controllers/authController");
  const admin = {
    id: "admin-1",
    adminId: "admin-1",
    email: "owner@example.com",
    name: "Store Owner",
    role: "admin",
  };
  try {
    const listed = await invoke(listAdminStores, { user: admin });
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.body.stores.length, 2);

    const selected = await invoke(selectAdminStore, {
      user: admin,
      body: { storeId: "store-2" },
    });
    assert.equal(selected.statusCode, 200);
    assert.equal(selected.body.user.storeId, "store-2");
    assert.equal(jwt.verify(selected.body.token, process.env.JWT_SECRET).storeId, "store-2");

    const notOwned = await invoke(selectAdminStore, {
      user: admin,
      body: { storeId: "store-foreign" },
    });
    assert.equal(notOwned.statusCode, 404);
  } finally {
    database.query = originalQuery;
    database.dbStatus = originalDbStatus;
    delete require.cache[controllerPath];
  }
});

test.after(() => {
  fs.rmSync(appData, { recursive: true, force: true });
});
