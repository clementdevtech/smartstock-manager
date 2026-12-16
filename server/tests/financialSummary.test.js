"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-financial-summary-"));
process.env.SMARTSTOCK_APP_DATA = appData;

const sqlite = require("../sqlite");
const originalAll = sqlite.all;
sqlite.all = (sql, params = []) => {
  assert.deepEqual(params.slice(0, 2), ["admin-1", "store-1"]);
  if (sql.includes("FROM local_expenses")) {
    return [{ currency: "USD", expenses: 40 }];
  }
  if (sql.includes("FROM supplier_payments")) {
    return [{ currency: "USD", supplierPayments: 30 }];
  }
  if (sql.includes("paymentStatus != 'paid'")) {
    return [{ currency: "USD", receivables: 75 }];
  }
  if (sql.includes("LOWER(paymentMethod)")) {
    return [{ currency: "USD", paymentMethod: "cash", collected: 250, transactions: 3 }];
  }
  if (sql.includes("DATE(createdAt) AS date")) {
    return [{ date: "2025-01-01", currency: "USD", revenue: 330 }];
  }
  if (sql.includes("GROUP BY currency")) {
    return [{
      currency: "USD",
      revenue: 300,
      taxCollected: 30,
      grossReceipts: 330,
      grossProfit: 200,
      collected: 250,
      transactions: 3,
    }];
  }
  throw new Error("Unexpected financial summary query");
};

const { financialSummary, balanceSheet } = require("../controllers/reportController");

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

test("financial summary computes cash flow for the selected store", async () => {
  const result = await invoke(financialSummary, {
    user: { adminId: "admin-1", storeId: "store-1" },
    query: { from: "2025-01-01", to: "2025-01-31" },
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.byCurrency[0].revenue, 300);
  assert.equal(result.body.byCurrency[0].netProfit, 160);
  assert.equal(result.body.byCurrency[0].cashFlow, 180);
  assert.equal(result.body.byCurrency[0].receivables, 75);
});

test("legacy balance sheet endpoint does not return profit figures as a balance sheet", async () => {
  const result = await invoke(balanceSheet, {
    user: { adminId: "admin-1", storeId: "store-1" },
    query: { from: "2025-01-01", to: "2025-01-31" },
  });

  assert.equal(result.statusCode, 501);
  assert.match(result.body.message, /verified accounting balances and a posted ledger/);
});

test.after(() => {
  sqlite.all = originalAll;
  sqlite.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
