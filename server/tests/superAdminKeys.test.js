const test = require("node:test");
const assert = require("node:assert/strict");
const db = require("../config/db");

function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ statusCode: this.statusCode, body });
      },
    };
    handler(req, res, reject);
  });
}

test("product-key listing filters active licenses and paginates safely", async () => {
  const originalQuery = db.query;
  const calls = [];
  db.query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes("COUNT(*)")) return { rows: [{ total: 12 }] };
    return {
      rows: [{
        id: "8",
        key: "SS-TEST-KEY",
        used: true,
        assignedEmail: "owner@example.com",
        active: true,
      }],
    };
  };
  const controllerPath = require.resolve("../controllers/superAdminController");
  delete require.cache[controllerPath];
  const { listProductKeys } = require("../controllers/superAdminController");

  try {
    const result = await invoke(listProductKeys, {
      query: { page: "2", pageSize: "5", status: "active" },
    });

    assert.equal(result.statusCode, 200);
    assert.equal(result.body.page, 2);
    assert.equal(result.body.pageCount, 3);
    assert.equal(result.body.total, 12);
    assert.equal(result.body.keys[0].active, true);
    assert.match(calls[0].sql, /COALESCE\(lu\.activated, false\) = true/);
    assert.match(calls[1].sql, /SELECT pk\.key AS id/);
    assert.match(calls[1].sql, /ORDER BY pk\.key DESC/);
    assert.doesNotMatch(calls[1].sql, /pk\.id/);
    assert.deepEqual(calls[1].params, [5, 5]);
  } finally {
    db.query = originalQuery;
    delete require.cache[controllerPath];
  }
});

test("product-key listing rejects invalid filters before querying", async () => {
  const originalQuery = db.query;
  db.query = async () => {
    throw new Error("Query must not run");
  };
  const controllerPath = require.resolve("../controllers/superAdminController");
  delete require.cache[controllerPath];
  const { listProductKeys } = require("../controllers/superAdminController");

  try {
    const result = await invoke(listProductKeys, {
      query: { page: "0", pageSize: "10", status: "unknown" },
    });
    assert.equal(result.statusCode, 400);
    assert.equal(result.body.message, "Invalid product-key pagination or status");
  } finally {
    db.query = originalQuery;
    delete require.cache[controllerPath];
  }
});

test("creating a store admin transactionally assigns and activates a new product key", async () => {
  const originalGetPool = db.getPool;
  const statements = [];
  const client = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes("INSERT INTO users")) {
        return { rows: [{ id: "admin-42", name: "New Store", email: "owner@example.com", role: "admin" }] };
      }
      if (sql.includes("INSERT INTO stores")) return { rows: [{ id: "store-42" }] };
      return { rows: [] };
    },
    release() {},
  };
  db.getPool = () => ({ connect: async () => client });
  const controllerPath = require.resolve("../controllers/superAdminController");
  delete require.cache[controllerPath];
  const { createAdmin } = require("../controllers/superAdminController");

  try {
    const result = await invoke(createAdmin, {
      body: {
        email: "Owner@Example.com",
        password: "long-enough-password",
        storeName: "New Store",
        phone: "",
      },
    });
    const generatedKey = result.body.productKey;
    const keyInsert = statements.find((entry) => entry.sql.includes("INSERT INTO product_keys"));
    const licenseInsert = statements.find((entry) => entry.sql.includes("INSERT INTO licensed_users"));

    assert.equal(result.statusCode, 201);
    assert.equal(keyInsert.params[0], generatedKey);
    assert.equal(keyInsert.params[1], "owner@example.com");
    assert.equal(licenseInsert.params[0], "owner@example.com");
    assert.equal(licenseInsert.params[1], generatedKey);
    assert.ok(statements.some((entry) => entry.sql === "COMMIT"));
    assert.equal(result.body.admin.storeId, "store-42");
  } finally {
    db.getPool = originalGetPool;
    delete require.cache[controllerPath];
  }
});
