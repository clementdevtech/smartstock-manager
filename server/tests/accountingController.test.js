"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const tenantDatabase = require("../services/storeDatabase");
const originalQueryForStore = tenantDatabase.queryForStore;
const originalWithStoreTransaction = tenantDatabase.withStoreTransaction;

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

function accountingSetup(overrides = {}) {
  return {
    financial_year_start: "2025-01-01",
    financial_year_end: "2025-12-31",
    reporting_currency: "KES",
    accounting_method: "accrual",
    has_multiple_cash_accounts: false,
    uses_bank_accounts: false,
    uses_mobile_money_accounts: false,
    ...overrides,
  };
}

function openingLines() {
  const { OPENING_ACCOUNT_TYPES } = require("../controllers/accountingController");
  return Object.keys(OPENING_ACCOUNT_TYPES).map((account_key) => ({
    account_key,
    account_name: account_key,
    response_status: ["bank_account", "mpesa_account", "other_mobile_money"].includes(account_key)
      ? "not_applicable"
      : "provided",
    debit_amount: "0.00",
    credit_amount: "0.00",
  }));
}

function withControllerMocks({ queryForStore, withStoreTransaction }, run) {
  tenantDatabase.queryForStore = queryForStore;
  tenantDatabase.withStoreTransaction = withStoreTransaction;
  const controllerPath = require.resolve("../controllers/accountingController");
  delete require.cache[controllerPath];
  const controller = require("../controllers/accountingController");
  return Promise.resolve()
    .then(() => run(controller))
    .finally(() => {
      tenantDatabase.queryForStore = originalQueryForStore;
      tenantDatabase.withStoreTransaction = originalWithStoreTransaction;
      delete require.cache[controllerPath];
    });
}

test("accounting setup is owner-only and reads only the authenticated tenant store", async () => {
  const calls = [];
  await withControllerMocks({
    queryForStore: async (adminId, storeId, sql) => {
      calls.push({ adminId, storeId, sql });
      if (sql.includes("smartstock_accounting_setup")) return { rows: [] };
      if (sql.includes("smartstock_store_preferences")) return { rows: [{ business_type: "retail" }] };
      if (sql.includes("FROM items")) return { rows: [{ total_items: 0, missing_costs: 0 }] };
      if (sql.includes("FROM smartstock_expenses")) return { rows: [{ total_expenses: 0, unclassified_expenses: 0 }] };
      if (sql.includes("FROM smartstock_sales")) return { rows: [{ open_sales: 0 }] };
      if (sql.includes("smartstock_accounting_opening_balance_batches")) return { rows: [] };
      if (sql.includes("smartstock_stock_count_sessions")) return { rows: [] };
      throw new Error("Unexpected accounting query");
    },
    withStoreTransaction: async () => { throw new Error("Unexpected transaction"); },
  }, async ({ getSetup }) => {
    const denied = await invoke(getSetup, {
      user: { id: "staff-1", adminId: "admin-1", storeId: "store-1", role: "store_manager" },
    });
    assert.equal(denied.statusCode, 403);
    assert.equal(calls.length, 0);

    const result = await invoke(getSetup, {
      user: {
        id: "admin-1",
        adminId: "admin-1",
        storeId: "trusted-store",
        storeName: "Trusted store",
        role: "admin",
      },
      query: { storeId: "attacker-store", adminId: "attacker-admin" },
    });
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.defaultReportingStore.id, "trusted-store");
    assert.equal(result.body.readiness.reports.length, 4);
  });

  assert.ok(calls.length > 0);
  assert.ok(calls.every(({ adminId, storeId }) =>
    adminId === "admin-1" && storeId === "trusted-store"
  ));
});

test("accounting setup surfaces configured tenant database failures without local fallback", async () => {
  await withControllerMocks({
    queryForStore: async () => {
      throw Object.assign(new Error("Tenant accounting database unavailable"), { statusCode: 503 });
    },
    withStoreTransaction: async () => { throw new Error("Unexpected transaction"); },
  }, async ({ getSetup }) => {
    await assert.rejects(
      invoke(getSetup, {
        user: { id: "admin-1", adminId: "admin-1", storeId: "store-1", role: "admin" },
      }),
      /Tenant accounting database unavailable/,
    );
  });
});

test("stock-count readiness requires the latest approved count to match current tenant inventory", async () => {
  for (const [inventoryMatches, expectedStatus] of [
    [true, "ready"],
    [false, "needs_reconciliation"],
  ]) {
    await withControllerMocks({
      queryForStore: async (_adminId, _storeId, sql) => {
        if (sql.includes("smartstock_accounting_setup")) return { rows: [] };
        if (sql.includes("smartstock_store_preferences")) return { rows: [{ business_type: "retail" }] };
        if (sql.includes("smartstock_stock_count_sessions")) {
          return { rows: [{
            count_date: "2026-12-16",
            status: "approved",
            item_count: 1,
            inventory_matches: inventoryMatches,
          }] };
        }
        if (sql.includes("FROM items")) return { rows: [{ total_items: 1, missing_costs: 0 }] };
        if (sql.includes("FROM smartstock_expenses")) return { rows: [{ total_expenses: 0, unclassified_expenses: 0 }] };
        if (sql.includes("FROM smartstock_sales")) return { rows: [{ open_sales: 0 }] };
        if (sql.includes("smartstock_accounting_opening_balance_batches")) return { rows: [] };
        throw new Error(`Unexpected accounting query: ${sql}`);
      },
    }, async ({ getSetup }) => {
      const result = await invoke(getSetup, {
        user: { id: "admin-1", adminId: "admin-1", storeId: "store-1", role: "admin" },
      });
      const stockCount = result.body.readiness.items.find(({ id }) => id === "stock_count");
      assert.equal(stockCount.status, expectedStatus);
    });
  }
});

test("opening balance validation requires explicit categories and exact debit-credit equality", () => {
  const { validateOpeningBalance } = require("../controllers/accountingController");
  const setup = accountingSetup();
  const lines = openingLines();
  const balanced = validateOpeningBalance(lines, setup);
  assert.equal(balanced.errors.length, 0);
  assert.equal(balanced.balanced, true);

  const unbalancedLines = lines.map((line) => line.account_key === "cash_on_hand"
    ? { ...line, debit_amount: "100.00" }
    : line);
  const unbalanced = validateOpeningBalance(unbalancedLines, setup);
  assert.equal(unbalanced.balanced, false);
  assert.equal(unbalanced.debitTotal, "100.00");
  assert.equal(unbalanced.creditTotal, "0.00");

  const incomplete = validateOpeningBalance(
    lines.filter((line) => line.account_key !== "retained_earnings"),
    setup,
  );
  assert.match(incomplete.errors.join(" "), /Retained earnings/);
});

test("opening balance line validation accepts explicit zero and rejects invalid precision", () => {
  const { normalizeOpeningLine } = require("../controllers/accountingController");
  const zero = normalizeOpeningLine({
    accountKey: "cash_on_hand",
    accountName: "Till 1",
    responseStatus: "provided",
    amount: "0",
    balanceSide: "debit",
  });
  assert.equal(zero.debitAmount, "0.00");
  assert.equal(zero.creditAmount, "0.00");

  assert.throws(() => normalizeOpeningLine({
    accountKey: "cash_on_hand",
    accountName: "Till 1",
    responseStatus: "provided",
    amount: "10.001",
    balanceSide: "debit",
  }), /valid non-negative amount/);
});

test("saving setup uses authenticated tenant identity and validates owner-provided configuration", async () => {
  let transactionScope;
  let insertParams;
  await withControllerMocks({
    queryForStore: async () => { throw new Error("Unexpected direct query"); },
    withStoreTransaction: async (adminId, storeId, callback) => {
      transactionScope = { adminId, storeId };
      return callback({
        async query(sql, params = []) {
          if (sql.includes("pg_advisory_xact_lock")) return { rows: [] };
          if (sql.includes("SELECT id") && sql.includes("smartstock_accounting_opening_balance_batches")) {
            return { rows: [] };
          }
          if (sql.includes("INSERT INTO smartstock_accounting_setup")) {
            insertParams = params;
            return {
              rows: [accountingSetup({
                financial_year_start: params[2],
                financial_year_end: params[3],
                reporting_currency: params[4],
                accounting_method: params[5],
                has_multiple_cash_accounts: params[6],
                uses_bank_accounts: params[7],
                uses_mobile_money_accounts: params[8],
              })],
            };
          }
          throw new Error(`Unexpected setup statement: ${sql}`);
        },
      });
    },
  }, async ({ saveSetup }) => {
    const result = await invoke(saveSetup, {
      user: { id: "admin-1", adminId: "admin-1", storeId: "trusted-store", role: "admin" },
      body: {
        adminId: "attacker-admin",
        storeId: "attacker-store",
        financialYearStart: "2025-01-01",
        financialYearEnd: "2025-12-31",
        reportingCurrency: "kes",
        accountingMethod: "cash",
        hasMultipleCashAccounts: false,
        usesBankAccounts: true,
        usesMobileMoneyAccounts: false,
      },
    });
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.setup.reportingCurrency, "KES");
  });

  assert.deepEqual(transactionScope, { adminId: "admin-1", storeId: "trusted-store" });
  assert.equal(insertParams[0], "admin-1");
  assert.equal(insertParams[1], "trusted-store");
});

test("opening balance submission refuses incomplete drafts before changing their status", async () => {
  let updateAttempted = false;
  const tenant = { adminId: "admin-1", storeId: "store-1" };
  await withControllerMocks({
    queryForStore: async () => { throw new Error("Unexpected direct query"); },
    withStoreTransaction: async (_adminId, _storeId, callback) => callback({
      async query(sql) {
        if (sql.includes("pg_advisory_xact_lock")) return { rows: [] };
        if (sql.includes("FOR UPDATE")) {
          return {
            rows: [{
              id: "11111111-1111-4111-8111-111111111111",
              status: "draft",
              effective_date: "2025-01-01",
            }],
          };
        }
        if (sql.includes("FROM smartstock_accounting_setup")) {
          return { rows: [accountingSetup()] };
        }
        if (sql.includes("FROM smartstock_accounting_opening_balance_lines")) {
          return { rows: [] };
        }
        if (sql.includes("UPDATE smartstock_accounting_opening_balance_batches")) {
          updateAttempted = true;
          return { rows: [] };
        }
        throw new Error(`Unexpected opening statement: ${sql}`);
      },
    }),
  }, async ({ submitOpeningBatch }) => {
    const result = await invoke(submitOpeningBatch, {
      user: { id: tenant.adminId, ...tenant, role: "admin" },
      params: { batchId: "11111111-1111-4111-8111-111111111111" },
    });
    assert.equal(result.statusCode, 400);
    assert.match(result.body.message, /Opening balances are incomplete/);
    assert.ok(result.body.issues.length > 0);
  });
  assert.equal(updateAttempted, false);
});

test.after(() => {
  tenantDatabase.queryForStore = originalQueryForStore;
  tenantDatabase.withStoreTransaction = originalWithStoreTransaction;
});
