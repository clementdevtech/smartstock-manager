"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const syncExpenses = require("../sync/syncExpenses");

function createLocalDatabase() {
  const statements = [];
  return {
    statements,
    all(sql) {
      if (sql.includes("FROM local_expenses")) {
        return [{
          id: "expense-1",
          expenseType: "rent",
          name: "Shop rent",
          amount: 125,
          currency: "KES",
          dueDate: "2026-11-30",
          paidAt: null,
          paymentMethod: null,
          supplierName: null,
          isRecurring: 0,
          recurrenceInterval: null,
          nextDueDate: null,
          parentExpenseId: null,
          periodKey: null,
          notes: null,
          adminId: "admin-1",
          storeId: "store-1",
          createdBy: "admin-1",
          createdAt: "2026-11-30T00:00:00.000Z",
          updatedAt: "2026-11-30T00:00:00.000Z",
          retryCount: 0,
        }];
      }
      if (sql.includes("FROM supplier_payments")) {
        return [{
          id: "payment-1",
          supplierName: "Supplier",
          amount: 50,
          currency: "KES",
          paymentMethod: "mpesa",
          reference: "ref-1",
          notes: null,
          paidAt: "2026-11-30T00:00:00.000Z",
          adminId: "admin-1",
          storeId: "store-1",
          createdBy: "admin-1",
          retryCount: 0,
        }];
      }
      return [];
    },
    run(sql, params) {
      statements.push({ sql, params });
    },
  };
}

test("expense and supplier payment outboxes sync only to their owning store", async () => {
  const database = createLocalDatabase();
  const tenantQueries = [];

  const result = await syncExpenses({
    database,
    tenantQuery: async (adminId, storeId, sql, params) => {
      tenantQueries.push({ adminId, storeId, sql, params });
      if (sql.includes("INSERT INTO smartstock_expenses")) {
        return { rows: [{ id: "expense-1" }] };
      }
      if (sql.includes("INSERT INTO smartstock_supplier_payments")) {
        return { rows: [{ id: "payment-1" }] };
      }
      return { rows: [] };
    },
  });

  assert.equal(result, true);
  assert.equal(tenantQueries.length, 4);
  assert.ok(tenantQueries.every(({ adminId, storeId, params }) =>
    adminId === "admin-1" &&
    storeId === "store-1" &&
    params.includes("admin-1") &&
    params.includes("store-1")
  ));
  assert.ok(database.statements.some(({ sql }) =>
    sql.includes("UPDATE local_expenses") && sql.includes("syncStatus = 'synced'")
  ));
  assert.ok(database.statements.some(({ sql }) =>
    sql.includes("UPDATE supplier_payments") && sql.includes("syncStatus = 'synced'")
  ));
});

test("failed tenant expense sync remains queued and increments its retry count", async () => {
  const database = createLocalDatabase();
  const result = await syncExpenses({
    database,
    tenantQuery: async () => {
      throw new Error("tenant unavailable");
    },
  });

  assert.equal(result, false);
  assert.ok(database.statements.some(({ sql, params }) =>
    sql.includes("UPDATE local_expenses") &&
    params[0] === 1 &&
    params[1] === "pending"
  ));
  assert.ok(database.statements.some(({ sql, params }) =>
    sql.includes("UPDATE supplier_payments") &&
    params[0] === 1 &&
    params[1] === "pending"
  ));
});

test("request-triggered expense sync selects only the authenticated store's outbox", async () => {
  const pendingQueries = [];
  const tenantQueries = [];
  await syncExpenses({
    database: {
      all(sql, params) {
        pendingQueries.push({ sql, params });
        return [];
      },
      run() {},
    },
    tenant: { adminId: "admin-2", storeId: "store-2" },
    tenantQuery: async (adminId, storeId, sql, params) => {
      tenantQueries.push({ adminId, storeId, sql, params });
      return { rows: [] };
    },
  });

  assert.equal(pendingQueries.length, 2);
  assert.ok(pendingQueries.every(({ sql, params }) =>
    sql.includes("AND adminId = ? AND storeId = ?") &&
    params[1] === "admin-2" &&
    params[2] === "store-2"
  ));
  assert.ok(tenantQueries.every(({ adminId, storeId }) =>
    adminId === "admin-2" && storeId === "store-2"
  ));
});
