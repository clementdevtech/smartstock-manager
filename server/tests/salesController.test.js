"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const database = require("../config/db");
const sqlite = require("../sqlite");
const storeDatabase = require("../services/storeDatabase");

const controllerPath = require.resolve("../controllers/salesController");
const syncPath = require.resolve("../sync/syncSales");
const originalQuery = database.query;
const originalGet = sqlite.get;
const originalRun = sqlite.run;
const originalAll = sqlite.all;
const originalTransaction = sqlite.transaction;
const originalTenantQuery = storeDatabase.queryForStore;
const originalSyncModule = require(syncPath);
const originalSync = originalSyncModule;

test("provider-pending checkout waits for the sale to sync into its store database", async () => {
  const tenantQueries = [];
  let localSale = null;
  const item = {
    id: 8,
    postgres_id: "remote-item-8",
    name: "Rice",
    sku: "RICE-8",
    quantity: 5,
    retail_price: 10,
    wholesale_price: 5,
    cost_price: 5,
    deleted: 0,
  };
  database.query = async (sql) => {
    if (sql === "SELECT 1") return { rows: [{ ok: 1 }] };
    return { rows: [] };
  };
  sqlite.get = (sql) => {
    if (sql.includes("FROM local_items")) return { ...item };
    if (sql.includes("FROM offline_sales")) return localSale && { ...localSale };
    return null;
  };
  sqlite.all = (sql) => {
    if (sql.includes("WHERE syncStatus = 'pending'")) {
      return localSale?.syncStatus === "pending" ? [{ ...localSale }] : [];
    }
    return [];
  };
  sqlite.run = (sql, params = []) => {
    if (sql.includes("INSERT INTO offline_sales")) {
      localSale = {
        id: 1,
        saleId: params[0],
        receiptNo: params[1],
        items: params[2],
        subtotal: params[3],
        discountAmount: params[4],
        taxRate: params[5],
        tax: params[6],
        total: params[7],
        costOfGoods: params[8],
        grossProfit: params[9],
        currency: params[10],
        paymentMethod: params[11],
        paymentStatus: params[13],
        amountPaid: params[14],
        customerName: params[15],
        cashierId: params[17],
        storeId: params[18],
        adminId: params[19],
        createdAt: params[20],
        syncStatus: "pending",
        retryCount: 0,
        deleted: 0,
        receiptSnapshot: params[22],
      };
      return { lastInsertRowid: 1, changes: 1 };
    }
    if (sql.includes("SET syncStatus = 'synced'")) {
      if (localSale) localSale.syncStatus = "synced";
    }
    if (sql.includes("UPDATE local_items")) return { changes: 1 };
    return { changes: 1 };
  };
  sqlite.transaction = (callback) => callback();
  storeDatabase.queryForStore = async (adminId, storeId, sql, params) => {
    tenantQueries.push({ adminId, storeId, sql, params });
    if (sql.includes("SELECT sale_id")) return { rows: [{ sale_id: params[0] }] };
    return { rows: [] };
  };
  delete require.cache[syncPath];
  delete require.cache[controllerPath];

  try {
    const controller = require("../controllers/salesController");
    const response = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    let nextError;
    await controller.createSale({
      user: { id: "cashier-1", adminId: "admin-1", storeId: "store-1" },
      body: {
        saleId: "f6773c27-5a16-4bda-a91d-67b2bb8179cb",
        items: [{ itemId: "8", quantity: 1 }],
        paymentMethod: "stripe",
        paymentStatus: "pending",
        amountPaid: 0,
      },
    }, response, (error) => {
      nextError = error;
    });

    if (nextError) throw nextError;
    assert.equal(response.statusCode, 201);
    assert.equal(localSale.syncStatus, "synced");
    const savedReceipt = JSON.parse(localSale.receiptSnapshot);
    assert.equal(savedReceipt.receiptNo, "R-F6773C275A164BDAA91D67B2BB8179CB");
    assert.equal(savedReceipt.saleId, "f6773c27-5a16-4bda-a91d-67b2bb8179cb");
    assert.equal(savedReceipt.payment.status, "pending");
    assert.equal(savedReceipt.items[0].description, "Rice");
    assert.equal(tenantQueries.some(({ sql }) => sql.includes("INSERT INTO smartstock_sales")), true);
    assert.equal(tenantQueries.some(({ sql }) => sql.includes("SELECT sale_id")), true);
    assert.ok(tenantQueries.every(({ adminId, storeId }) =>
      adminId === "admin-1" && storeId === "store-1"
    ));
  } finally {
    database.query = originalQuery;
    sqlite.get = originalGet;
    sqlite.run = originalRun;
    sqlite.all = originalAll;
    sqlite.transaction = originalTransaction;
    storeDatabase.queryForStore = originalTenantQuery;
    delete require.cache[controllerPath];
    delete require.cache[syncPath];
  }
});

test("receipt retrieval returns the persisted snapshot only within the authenticated store", async () => {
  const snapshot = {
    receiptNo: "R-123",
    saleId: "sale-123",
    business: { name: "Original Shop" },
    items: [{ description: "Original product name", quantity: 1 }],
  };
  let lookupParams;
  sqlite.get = (_sql, params) => {
    lookupParams = params;
    if (params[3] !== "store-1" || params[4] !== "admin-1") return null;
    return {
      saleId: snapshot.saleId,
      receiptNo: snapshot.receiptNo,
      receiptSnapshot: JSON.stringify(snapshot),
    };
  };
  delete require.cache[controllerPath];

  try {
    const controller = require("../controllers/salesController");
    const response = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    let nextError;
    await controller.getSaleReceipt({
      user: { id: "cashier-1", adminId: "admin-1", storeId: "store-1" },
      params: { id: "R-123" },
    }, response, (error) => {
      nextError = error;
    });
    if (nextError) throw nextError;
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, { receipt: snapshot, legacy: false });
    assert.deepEqual(lookupParams, ["R-123", "R-123", "R-123", "store-1", "admin-1"]);
  } finally {
    database.query = originalQuery;
    sqlite.get = originalGet;
    delete require.cache[controllerPath];
  }
});

test("credit collection creates an immutable, uniquely numbered payment receipt with the updated balance", async () => {
      const saleSnapshot = {
        business: { name: "Original Shop", phone: "555-0100" },
        customer: { id: "customer-1", name: "A Customer", phone: "555-0111" },
      };
      const sale = {
        id: 8,
        saleId: "sale-credit-1",
        receiptNo: "R-SALE-CREDIT",
        total: 1000,
        amountPaid: 250,
        currency: "KES",
        customerName: "A Customer",
        customerId: "customer-1",
        receiptSnapshot: JSON.stringify(saleSnapshot),
      };
      let inserted;
      let saleUpdate;
      sqlite.get = (sql, params = []) => {
        if (sql.includes("FROM offline_sales")) return sale;
        if (sql.includes("FROM customer_receipts") && inserted && params[0] === inserted.id) return inserted;
        return null;
      };
      sqlite.run = (sql, params = []) => {
        if (sql.includes("INSERT INTO customer_receipts")) {
          inserted = {
            id: params[0],
            saleId: params[1],
            receiptNo: params[2],
            amount: params[3],
            paymentMethod: params[4],
            reference: params[5],
            storeId: params[6],
            adminId: params[7],
            createdBy: params[8],
            receiptSnapshot: params[9],
            syncStatus: "pending",
          };
        } else if (sql.includes("UPDATE offline_sales SET amountPaid")) {
          saleUpdate = params;
        }
        return { changes: 1 };
      };
      sqlite.transaction = (callback) => callback();
      const syncModule = originalSyncModule;
      syncModule.exports = async () => {};
      require.cache[syncPath] = syncModule;
      delete require.cache[controllerPath];

      try {
        const controller = require("../controllers/salesController");
        const response = {
          statusCode: 200,
          body: null,
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(body) {
            this.body = body;
            return this;
          },
        };
        let nextError;
        await controller.addSaleReceipt({
          user: {
            id: "cashier-1",
            name: "Till Cashier",
            adminId: "admin-1",
            storeId: "store-1",
          },
          params: { saleId: sale.saleId },
          body: {
            receiptId: "11111111-1111-4111-8111-111111111111",
            amount: 200,
            paymentMethod: "mpesa",
            reference: "MP-REF-1",
          },
        }, response, (error) => {
          nextError = error;
        });

        if (nextError) throw nextError;
        assert.equal(response.statusCode, 201);
        assert.equal(inserted.receiptNo, "CR-11111111111141118111111111111111");
        assert.equal(saleUpdate[0], 450);
        const snapshot = response.body.receipt.receiptSnapshot;
        assert.deepEqual(snapshot.business, saleSnapshot.business);
        assert.deepEqual(snapshot.customer, saleSnapshot.customer);
        assert.equal(snapshot.saleReceiptNo, sale.receiptNo);
        assert.equal(snapshot.cashier.name, "Till Cashier");
        assert.deepEqual(snapshot.payment, {
          method: "mpesa",
          reference: "MP-REF-1",
          amountCollected: 200,
          previousBalance: 750,
          outstandingBalance: 550,
          status: "partial",
        });

        sqlite.all = (_sql, params) => {
          assert.deepEqual(params, ["admin-1", "store-1"]);
          return [inserted];
        };
        const historyResponse = {
          json(body) {
            this.body = body;
            return this;
          },
        };
        await controller.getCustomerReceipts({
          user: { id: "cashier-1", adminId: "admin-1", storeId: "store-1" },
        }, historyResponse, (error) => {
          nextError = error;
        });
        if (nextError) throw nextError;
        assert.equal(historyResponse.body[0].receiptSnapshot.receiptNo, inserted.receiptNo);

        const detailResponse = {
          statusCode: 200,
          body: null,
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(body) {
            this.body = body;
            return this;
          },
        };
        await controller.getCustomerReceipt({
          user: { id: "cashier-1", adminId: "admin-1", storeId: "store-1" },
          params: { receiptId: inserted.id },
        }, detailResponse, (error) => {
          nextError = error;
        });
        if (nextError) throw nextError;
        assert.equal(detailResponse.body.receipt.payment.previousBalance, 750);
        assert.equal(detailResponse.statusCode, 200);
      } finally {
        sqlite.get = originalGet;
        sqlite.run = originalRun;
        sqlite.all = originalAll;
        sqlite.transaction = originalTransaction;
        syncModule.exports = originalSync;
        require.cache[syncPath] = syncModule;
        delete require.cache[controllerPath];
      }
});

        test("cash settlement records tender, applied amount, change, and partial balance correctly", async () => {
          const sales = new Map();
          let nextLocalId = 1;
          const item = {
            id: 8,
            postgres_id: "remote-item-8",
            name: "Rice",
            sku: "RICE-8",
            quantity: 100,
            retail_price: 750,
            wholesale_price: 400,
            cost_price: 400,
            deleted: 0,
          };
          database.query = async () => ({ rows: [] });
          sqlite.get = (sql, params = []) => {
            if (sql.includes("FROM local_items")) return { ...item };
            if (sql.includes("FROM local_receipt_settings")) return null;
            if (sql.includes("FROM offline_sales")) {
              if (sql.includes("saleId = ?")) return sales.get(params[0]) || null;
              return [...sales.values()].find((sale) => sale.id === params[0]) || null;
            }
            return null;
          };
          sqlite.all = () => [];
          sqlite.run = (sql, params = []) => {
            if (sql.includes("INSERT INTO offline_sales")) {
              const sale = {
                id: nextLocalId++,
                saleId: params[0],
                receiptNo: params[1],
                items: params[2],
                subtotal: params[3],
                discountAmount: params[4],
                taxRate: params[5],
                tax: params[6],
                total: params[7],
                costOfGoods: params[8],
                grossProfit: params[9],
                currency: params[10],
                paymentMethod: params[12],
                paymentStatus: params[13],
                amountPaid: params[14],
                customerName: params[15],
                customerId: params[16],
                cashierId: params[17],
                storeId: params[18],
                adminId: params[19],
                createdAt: params[21],
                receiptSnapshot: params[22],
              };
              sales.set(sale.saleId, sale);
              return { changes: 1, lastInsertRowid: sale.id };
            }
            if (sql.includes("UPDATE local_items")) return { changes: 1 };
            return { changes: 1 };
          };
          sqlite.transaction = (callback) => callback();
          delete require.cache[controllerPath];

          try {
            const controller = require("../controllers/salesController");
            const scenarios = [
              { saleId: "11111111-1111-4111-8111-111111111111", tendered: 750, customerName: "Walk-in Customer", status: "paid", change: 0, balance: 0 },
              { saleId: "22222222-2222-4222-8222-222222222222", tendered: 1000, customerName: "Walk-in Customer", status: "paid", change: 250, balance: 0 },
              { saleId: "33333333-3333-4333-8333-333333333333", tendered: 300, customerName: "Credit Customer", status: "partial", change: 0, balance: 450 },
            ];

            for (const scenario of scenarios) {
              const response = {
                statusCode: 200,
                body: null,
                status(code) {
                  this.statusCode = code;
                  return this;
                },
                json(body) {
                  this.body = body;
                  return this;
                },
              };
              let nextError;
              await controller.createSale({
                user: { id: "cashier-1", adminId: "admin-1", storeId: "store-1", name: "Till Cashier" },
                body: {
                  saleId: scenario.saleId,
                  items: [{ itemId: "8", quantity: 1 }],
                  paymentMethod: "cash",
                  cashReceived: scenario.tendered,
                  amountPaid: Math.min(scenario.tendered, 750),
                  customerName: scenario.customerName,
                },
              }, response, (error) => {
                nextError = error;
              });
              if (nextError) throw nextError;

              const payment = response.body.receiptSnapshot.payment;
              assert.equal(response.body.paymentStatus, scenario.status);
              assert.equal(payment.amountReceived, scenario.tendered);
              assert.equal(payment.amountApplied, Math.min(scenario.tendered, 750));
              assert.equal(payment.changeGiven, scenario.change);
              assert.equal(payment.outstandingBalance, scenario.balance);
            }
          } finally {
            database.query = originalQuery;
            sqlite.get = originalGet;
            sqlite.run = originalRun;
            sqlite.all = originalAll;
            sqlite.transaction = originalTransaction;
            delete require.cache[controllerPath];
          }
        });

