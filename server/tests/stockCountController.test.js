"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const tenantDatabase = require("../services/storeDatabase");
const sqlite = require("../sqlite");
const originalQueryForStore = tenantDatabase.queryForStore;
const originalWithStoreTransaction = tenantDatabase.withStoreTransaction;
const originalSqliteGet = sqlite.get;
const originalElectronRun = process.env.ELECTRON_RUN;

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const ENTRY_ID = "22222222-2222-4222-8222-222222222222";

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

function session(status = "draft") {
  return {
    id: SESSION_ID,
    count_date: "2026-12-16",
    status,
    item_count: 1,
    created_by: "owner-1",
  };
}

function entry(overrides = {}) {
  return {
    id: ENTRY_ID,
    item_id: "item-1",
    sku: "SKU-1",
    item_name: "Test item",
    stock_unit: "pcs",
    system_quantity: "5.0000",
    counted_quantity: "3.0000",
    notes: "Physical count checked",
    ...overrides,
  };
}

async function withControllerMocks(mocks, run) {
  tenantDatabase.queryForStore = mocks.queryForStore || originalQueryForStore;
  tenantDatabase.withStoreTransaction = mocks.withStoreTransaction || originalWithStoreTransaction;
  const controllerPath = require.resolve("../controllers/stockCountController");
  delete require.cache[controllerPath];
  const controller = require("../controllers/stockCountController");
  try {
    await run(controller);
  } finally {
    tenantDatabase.queryForStore = originalQueryForStore;
    tenantDatabase.withStoreTransaction = originalWithStoreTransaction;
    delete require.cache[controllerPath];
  }
}

function ownerReq(overrides = {}) {
  return {
    user: { id: "owner-1", adminId: "admin-1", storeId: "store-1", role: "admin" },
    params: { sessionId: SESSION_ID },
    ...overrides,
  };
}

test("stock counts reject staff and derive tenant scope only from authenticated identity", async () => {
  const calls = [];
  await withControllerMocks({
    queryForStore: async (adminId, storeId) => {
      calls.push({ adminId, storeId });
      return { rows: [] };
    },
  }, async ({ listStockCounts }) => {
    const denied = await invoke(listStockCounts, ownerReq({
      user: { id: "staff-1", adminId: "admin-1", storeId: "store-1", role: "store_manager" },
    }));
    assert.equal(denied.statusCode, 403);
    assert.equal(calls.length, 0);

    await invoke(listStockCounts, ownerReq({
      query: { adminId: "other-admin", storeId: "other-store" },
    }));
  });
  assert.deepEqual(calls, [{ adminId: "admin-1", storeId: "store-1" }]);
});

test("stock-count creation snapshots active tenant items and rejects an empty inventory", async () => {
  const statements = [];
  await withControllerMocks({
    withStoreTransaction: async (adminId, storeId, callback) => {
      assert.deepEqual({ adminId, storeId }, { adminId: "admin-1", storeId: "store-1" });
      return callback({
        async query(sql, params = []) {
          statements.push({ sql, params });
          if (sql.includes("smartstock_stock_count_sessions") && sql.includes("status IN")) return { rows: [] };
          if (sql.includes("FROM items")) {
            return { rows: [{ id: "item-1", sku: "SKU-1", name: "Test item", stock_unit: "pcs", quantity: "5.0000" }] };
          }
          if (sql.includes("INSERT INTO smartstock_stock_count_sessions")) return { rows: [] };
          if (sql.includes("INSERT INTO smartstock_stock_count_entries")) return { rows: [] };
          if (sql.includes("SELECT id, count_date")) return { rows: [session()] };
          throw new Error(`Unexpected SQL: ${sql}`);
        },
      });
    },
  }, async ({ createStockCount }) => {
    const result = await invoke(createStockCount, ownerReq({
      body: { countDate: "2026-12-16" },
    }));
    assert.equal(result.statusCode, 201);
    assert.equal(result.body.session.itemCount, 1);
    const snapshotQuery = statements.find(({ sql }) => sql.includes("FROM items"));
    assert.match(snapshotQuery.sql, /admin_id = \$1 AND store_id = \$2/);
    assert.match(snapshotQuery.sql, /FOR SHARE/);
    assert.deepEqual(snapshotQuery.params, ["admin-1", "store-1"]);
  });

  await withControllerMocks({
    withStoreTransaction: async (_adminId, _storeId, callback) => callback({
      async query(sql) {
        if (sql.includes("status IN")) return { rows: [] };
        if (sql.includes("FROM items")) return { rows: [] };
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    }),
  }, async ({ createStockCount }) => {
    await assert.rejects(
      invoke(createStockCount, ownerReq({ body: { countDate: "2026-12-16" } })),
      /There are no active inventory items/,
    );
  });
});

test("stock-count submission requires explicit physical values and reasons for variances", async () => {
  let statusChanged = false;
  await withControllerMocks({
    withStoreTransaction: async (_adminId, _storeId, callback) => callback({
      async query(sql) {
        if (sql.includes("FROM smartstock_stock_count_sessions")) return { rows: [session()] };
        if (sql.includes("FROM smartstock_stock_count_entries")) return { rows: [entry()] };
        if (sql.includes("UPDATE smartstock_stock_count_sessions")) {
          statusChanged = true;
          return { rows: [{ ...session("pending_approval") }] };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    }),
  }, async ({ submitStockCount }) => {
    const result = await invoke(submitStockCount, ownerReq());
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.session.status, "pending_approval");
  });
  assert.equal(statusChanged, true);

  statusChanged = false;
  await withControllerMocks({
    withStoreTransaction: async (_adminId, _storeId, callback) => callback({
      async query(sql) {
        if (sql.includes("FROM smartstock_stock_count_sessions")) return { rows: [session()] };
        if (sql.includes("FROM smartstock_stock_count_entries")) return { rows: [entry({ counted_quantity: null })] };
        if (sql.includes("UPDATE smartstock_stock_count_sessions")) statusChanged = true;
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    }),
  }, async ({ submitStockCount }) => {
    await assert.rejects(invoke(submitStockCount, ownerReq()), /Count every item/);
  });
  assert.equal(statusChanged, false);

  await withControllerMocks({
    withStoreTransaction: async (_adminId, _storeId, callback) => callback({
      async query(sql) {
        if (sql.includes("FROM smartstock_stock_count_sessions")) return { rows: [session()] };
        if (sql.includes("FROM smartstock_stock_count_entries")) return { rows: [entry({ notes: "" })] };
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    }),
  }, async ({ submitStockCount }) => {
    await assert.rejects(invoke(submitStockCount, ownerReq()), /Add a reason for every stock variance/);
  });
});

test("stock-count drafts validate quantities and save explicit zero values only to owned entries", async () => {
  let updateParams;
  await withControllerMocks({
    withStoreTransaction: async (adminId, storeId, callback) => {
      assert.deepEqual({ adminId, storeId }, { adminId: "admin-1", storeId: "store-1" });
      return callback({
        async query(sql, params = []) {
          if (sql.includes("FROM smartstock_stock_count_sessions")) return { rows: [session()] };
          if (sql.includes("FROM smartstock_stock_count_entries")) return { rows: [entry()] };
          if (sql.includes("UPDATE smartstock_stock_count_entries")) {
            updateParams = params;
            return { rowCount: 1, rows: [{ id: ENTRY_ID }] };
          }
          if (sql.includes("SELECT id, count_date")) return { rows: [session()] };
          throw new Error(`Unexpected SQL: ${sql}`);
        },
      });
    },
  }, async ({ saveStockCount }) => {
    const result = await invoke(saveStockCount, ownerReq({
      body: { entries: [{ id: ENTRY_ID, countedQuantity: "0", notes: "Counted empty" }] },
    }));
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.session.countedItems, 1);
    assert.equal(JSON.parse(updateParams[0])[0].counted_quantity, "0");
    assert.deepEqual(updateParams.slice(1), [SESSION_ID, "owner-1", "admin-1", "store-1"]);
  });

  await withControllerMocks({
    withStoreTransaction: async () => {
      throw new Error("Invalid precision must be rejected before persistence");
    },
  }, async ({ saveStockCount }) => {
    await assert.rejects(
      invoke(saveStockCount, ownerReq({
        body: { entries: [{ id: ENTRY_ID, countedQuantity: "0.00001", notes: "" }] },
      })),
      /up to four decimal places/,
    );
  });
});

test("stock-count approval refuses stale inventory before applying any quantity changes", async () => {
  let itemUpdateAttempted = false;
  await withControllerMocks({
    withStoreTransaction: async (_adminId, _storeId, callback) => callback({
      async query(sql) {
        if (sql.includes("FROM smartstock_stock_count_sessions")) return { rows: [session("pending_approval")] };
        if (sql.includes("FROM smartstock_stock_count_entries")) return { rows: [entry()] };
        if (sql.includes("LOCK TABLE items")) return { rows: [] };
        if (sql.includes("FROM items")) return { rows: [{ id: "item-1", quantity: "6.0000" }] };
        if (sql.includes("UPDATE items")) {
          itemUpdateAttempted = true;
          return { rowCount: 1, rows: [{ id: "item-1" }] };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    }),
  }, async ({ approveStockCount }) => {
    await assert.rejects(
      invoke(approveStockCount, ownerReq()),
      /Inventory changed after this count began/,
    );
  });
  assert.equal(itemUpdateAttempted, false);
});

test("stock-count approval atomically records approval and only changes items with variance", async () => {
  const updatedItemIds = [];
  let approved = false;
  await withControllerMocks({
    withStoreTransaction: async (adminId, storeId, callback) => {
      assert.deepEqual({ adminId, storeId }, { adminId: "admin-1", storeId: "store-1" });
      return callback({
        async query(sql, params = []) {
          if (sql.includes("FROM smartstock_stock_count_sessions")) {
            return { rows: [{ ...session("pending_approval"), item_count: 2 }] };
          }
          if (sql.includes("FROM smartstock_stock_count_entries")) {
            return { rows: [entry(), entry({
              id: "33333333-3333-4333-8333-333333333333",
              item_id: "item-2",
              sku: "SKU-2",
              system_quantity: "4.0000",
              counted_quantity: "4.0000",
              notes: "",
            })] };
          }
          if (sql.includes("LOCK TABLE items")) return { rows: [] };
          if (sql.includes("FROM items")) {
            return { rows: [
              { id: "item-1", quantity: "5.0000" },
              { id: "item-2", quantity: "4.0000" },
            ] };
          }
          if (sql.includes("UPDATE items")) {
            updatedItemIds.push(...JSON.parse(params[0]).map((item) => item.item_id));
            return { rowCount: 1, rows: [{ id: "item-1" }] };
          }
          if (sql.includes("UPDATE smartstock_stock_count_sessions")) {
            approved = true;
            return { rows: [{ ...session("approved"), item_count: 2, approved_by: "owner-1" }] };
          }
          throw new Error(`Unexpected SQL: ${sql}`);
        },
      });
    },
  }, async ({ approveStockCount }) => {
    const result = await invoke(approveStockCount, ownerReq());
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.session.status, "approved");
  });
  assert.deepEqual(updatedItemIds, ["item-1"]);
  assert.equal(approved, true);
});

test("stock-count rejection requires a reason", async () => {
  let transactionStarted = false;
  await withControllerMocks({
    withStoreTransaction: async () => {
      transactionStarted = true;
      throw new Error("Unexpected transaction");
    },
  }, async ({ rejectStockCount }) => {
    await assert.rejects(
      invoke(rejectStockCount, ownerReq({ body: { decisionNote: " " } })),
      /Provide a rejection reason/,
    );
  });
  assert.equal(transactionStarted, false);
});

test("desktop stock counts refuse to start while local inventory changes are pending", async () => {
  const originalTransaction = tenantDatabase.withStoreTransaction;
  process.env.ELECTRON_RUN = "true";
  sqlite.get = () => ({ count: 1 });
  tenantDatabase.withStoreTransaction = async () => {
    throw new Error("A count snapshot must not be created before pending stock sync");
  };
  const controllerPath = require.resolve("../controllers/stockCountController");
  delete require.cache[controllerPath];
  const { createStockCount } = require("../controllers/stockCountController");
  try {
    await assert.rejects(
      invoke(createStockCount, ownerReq({ body: { countDate: "2026-12-16" } })),
      /Sync or resolve pending inventory changes/,
    );
  } finally {
    tenantDatabase.withStoreTransaction = originalTransaction;
    sqlite.get = originalSqliteGet;
    if (originalElectronRun === undefined) delete process.env.ELECTRON_RUN;
    else process.env.ELECTRON_RUN = originalElectronRun;
    delete require.cache[controllerPath];
  }
});

test.after(() => {
  tenantDatabase.queryForStore = originalQueryForStore;
  tenantDatabase.withStoreTransaction = originalWithStoreTransaction;
  sqlite.get = originalSqliteGet;
  if (originalElectronRun === undefined) delete process.env.ELECTRON_RUN;
  else process.env.ELECTRON_RUN = originalElectronRun;
});
