const test = require("node:test");
const assert = require("node:assert/strict");
const syncCustomerCredit = require("../sync/syncCustomerCredit");
const tenant = { adminId: "admin-1", storeId: "store-1" };

test("manual customer credit accounts and immutable events sync to their owning store", async () => {
  const account = {
    id: "credit-account-1",
    name: "Alex Customer",
    phone: "0712345678",
    idNumber: "AB123",
    balance: 450,
    dueDate: "2026-12-20",
    lateIncidentCount: 1,
    overdueEpisodeOpen: 1,
    permanentRed: 0,
    createdBy: "cashier-1",
    createdAt: "2026-12-15T10:00:00.000Z",
    updatedAt: "2026-12-15T10:00:00.000Z",
    adminId: "admin-1",
    storeId: "store-1",
    retryCount: 0,
  };
  const event = {
    id: "credit-event-1",
    accountId: account.id,
    eventType: "payment",
    amount: 25,
    balanceBefore: 475,
    balanceAfter: 450,
    paymentMethod: "cash",
    reference: null,
    reason: null,
    changes: null,
    createdBy: "cashier-1",
    createdAt: "2026-12-15T10:00:00.000Z",
    adminId: account.adminId,
    storeId: account.storeId,
    retryCount: 0,
  };
  const localWrites = [];
  const database = {
    all(sql) {
      if (sql.includes("FROM customer_credit_accounts")) return [account];
      if (sql.includes("FROM customer_credit_events")) return [event];
      return [];
    },
    run(sql, params) {
      localWrites.push({ sql, params });
    },
  };
  const tenantQueries = [];
  const result = await syncCustomerCredit({
    database,
    tenant,
    tenantQueryFn: async (adminId, storeId, sql, params) => {
      tenantQueries.push({ adminId, storeId, sql, params });
      if (sql.includes("INSERT INTO smartstock_customer_credit_accounts")) {
        return { rows: [{ id: account.id }] };
      }
      if (sql.includes("INSERT INTO smartstock_customer_credit_events")) {
        return { rows: [] };
      }
      if (sql.includes("SELECT id FROM smartstock_customer_credit_events")) {
        return { rows: [{ id: event.id }] };
      }
      if (sql.includes("FROM smartstock_customer_credit_accounts")) {
        return { rows: [{
          id: account.id,
          name: account.name,
          phone: account.phone,
          id_number: account.idNumber,
          balance: account.balance,
          due_date: account.dueDate,
          late_incident_count: account.lateIncidentCount,
          overdue_episode_open: true,
          permanent_red: false,
          created_by: account.createdBy,
          created_at: new Date(account.createdAt),
          updated_at: new Date(account.updatedAt),
          admin_id: account.adminId,
          store_id: account.storeId,
        }] };
      }
      if (sql.includes("FROM smartstock_customer_credit_events")) {
        return { rows: [{
          id: event.id,
          account_id: event.accountId,
          event_type: event.eventType,
          amount: event.amount,
          balance_before: event.balanceBefore,
          balance_after: event.balanceAfter,
          payment_method: event.paymentMethod,
          reference: null,
          reason: null,
          changes: null,
          created_by: event.createdBy,
          created_at: new Date(event.createdAt),
          admin_id: event.adminId,
          store_id: event.storeId,
        }] };
      }
      return { rows: [] };
    },
  });

  assert.equal(result, true);
  assert.equal(tenantQueries.length, 5);
  assert.ok(tenantQueries.every(({ adminId, storeId }) =>
    adminId === account.adminId && storeId === account.storeId
  ));
  assert.ok(tenantQueries.some(({ sql }) => sql.includes("INSERT INTO smartstock_customer_credit_accounts")));
  assert.ok(tenantQueries.some(({ sql }) => sql.includes("INSERT INTO smartstock_customer_credit_events")));
  assert.ok(localWrites.some(({ sql }) => sql.includes("UPDATE customer_credit_accounts") && sql.includes("syncStatus = 'synced'")));
  assert.ok(localWrites.some(({ sql }) => sql.includes("UPDATE customer_credit_events") && sql.includes("syncStatus = 'synced'")));
  assert.ok(localWrites.some(({ sql }) => sql.includes("INSERT OR IGNORE INTO customer_credit_events")));
});

