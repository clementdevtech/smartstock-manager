const test = require("node:test");
const assert = require("node:assert/strict");
const syncCustomers = require("../sync/syncCustomers");

test("customer sync uploads pending contacts and downloads only the requested tenant", async () => {
  const pendingCustomer = {
    id: "customer-1",
    name: "Alex Customer",
    phone: "0712345678",
    email: "alex@example.com",
    notes: null,
    adminId: "admin-1",
    storeId: "store-1",
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    retryCount: 0,
  };
  const localWrites = [];
  const database = {
    all() {
      return [pendingCustomer];
    },
    run(sql, params) {
      localWrites.push({ sql, params });
    },
  };
  const queries = [];
  const queryFn = async (sql, params = []) => {
    queries.push({ sql, params });
    if (sql === "SELECT 1") return { rows: [{ ok: 1 }] };
    if (sql.includes("INSERT INTO smartstock_customers")) {
      return { rows: [{ id: pendingCustomer.id }] };
    }
    if (sql.includes("FROM smartstock_customers")) {
      return { rows: [{
        id: pendingCustomer.id,
        name: pendingCustomer.name,
        phone: pendingCustomer.phone,
        email: pendingCustomer.email,
        notes: null,
        admin_id: pendingCustomer.adminId,
        store_id: pendingCustomer.storeId,
        created_at: new Date(pendingCustomer.createdAt),
        updated_at: new Date(pendingCustomer.updatedAt),
      }] };
    }
    return { rows: [] };
  };

  const synced = await syncCustomers({
    database,
    queryFn,
    tenant: { adminId: "admin-1", storeId: "store-1" },
  });

  assert.equal(synced, true);
  assert.ok(queries.some(({ sql }) => sql.includes("INSERT INTO smartstock_customers")));
  const remoteRead = queries.find(({ sql }) => sql.includes("FROM smartstock_customers"));
  assert.deepEqual(remoteRead.params, ["admin-1", "store-1"]);
  assert.equal(localWrites.length, 2);
  assert.ok(localWrites[0].sql.includes("syncStatus = 'synced'"));
});
