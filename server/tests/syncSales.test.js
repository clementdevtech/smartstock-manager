const test = require("node:test");
const assert = require("node:assert/strict");
const syncOfflineSales = require("../sync/syncSales");

function makeStore(overrides = {}) {
  const { customerReceipt, ...saleOverrides } = overrides;
  const sale = {
    id: 1,
    saleId: "f6773c27-5a16-4bda-a91d-67b2bb8179cb",
    receiptNo: "R-F6773C275A164BDAA91D67B2BB8179CB",
    receiptSnapshot: JSON.stringify({ receiptNo: "R-F6773C275A164BDAA91D67B2BB8179CB", business: { name: "Shop One" } }),
    items: JSON.stringify([{ itemId: "item-1", quantity: 2, unitPrice: 15, costPrice: 9 }]),
    subtotal: 30,
    discountAmount: 0,
    taxRate: 0,
    tax: 0,
    total: 30,
    costOfGoods: 18,
    grossProfit: 12,
    currency: "KES",
    paymentMethod: "mpesa",
    paymentStatus: "paid",
    amountPaid: 30,
    customerName: "Walk-in Customer",
    customerId: "customer-1",
    cashierId: "cashier-1",
    adminId: "admin-1",
    storeId: "store-1",
    createdAt: "2026-10-15T10:00:00.000Z",
    deleted: 0,
    retryCount: 0,
    syncStatus: "pending",
    ...saleOverrides,
  };

  return {
    sale,
    database: {
      all(sql) {
        if (sql?.includes("FROM customer_receipts")) {
          return customerReceipt?.syncStatus === "pending" && customerReceipt.retryCount < 5
            ? [{ ...customerReceipt }]
            : [];
        }
        if (sql?.includes("paymentStatus = 'pending'")) {
          return sale.paymentStatus === "pending"
            ? [{ id: sale.id, saleId: sale.saleId, adminId: sale.adminId, storeId: sale.storeId }]
            : [];
        }
        return sale.syncStatus === "pending" && sale.retryCount < 5 ? [{ ...sale }] : [];
      },
      run(sql, params) {
        if (sql.includes("UPDATE customer_receipts") && sql.includes("syncStatus = 'synced'")) {
          customerReceipt.syncStatus = "synced";
          customerReceipt.retryCount = 0;
        } else if (sql.includes("UPDATE customer_receipts")) {
          customerReceipt.retryCount = params[0];
          customerReceipt.syncStatus = params[1];
        } else if (sql.includes("SET syncStatus = 'synced'")) {
          sale.syncStatus = "synced";
          sale.retryCount = 0;
          sale.postgresId = sale.saleId;
        } else if (sql.includes("SET paymentStatus = ?")) {
          sale.paymentStatus = params[0];
          sale.amountPaid = params[1];
        } else {
          sale.retryCount = params[0];
          sale.syncStatus = params[1];
        }
      },
    },
    customerReceipt,
  };
}

test("offline sales sync once after reconnect, including a lost cloud response", async () => {
  const { sale, database } = makeStore();
  const cloudSales = new Map();
  let online = false;
  let loseNextResponse = false;

  const queryFn = async (sql, params = []) => {
    if (sql === "SELECT 1") {
      if (!online) throw new Error("offline");
      return { rows: [{ ok: 1 }] };
    }
    if (sql.includes("CREATE TABLE IF NOT EXISTS smartstock_sales")) return { rows: [] };
    if (sql.includes("CREATE TABLE IF NOT EXISTS smartstock_customer_receipts")) return { rows: [] };
    if (sql.includes("ALTER TABLE smartstock_sales")) return { rows: [] };
    if (sql.includes("WHERE sale_id = ANY($1)")) return { rows: [] };
    if (sql.includes("INSERT INTO smartstock_sales")) {
      if (!cloudSales.has(params[0])) cloudSales.set(params[0], params);
      if (loseNextResponse) {
        loseNextResponse = false;
        throw new Error("connection lost after commit");
      }
      return { rows: [] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  };

  await syncOfflineSales({ database, queryFn });
  assert.equal(sale.syncStatus, "pending");
  assert.equal(cloudSales.size, 0);

  online = true;
  loseNextResponse = true;
  await syncOfflineSales({ database, queryFn });
  assert.equal(sale.syncStatus, "pending");
  assert.equal(sale.retryCount, 1);
  assert.equal(cloudSales.size, 1);

  await syncOfflineSales({ database, queryFn });
  assert.equal(sale.syncStatus, "synced");
  assert.equal(sale.postgresId, sale.saleId);
  assert.equal(cloudSales.size, 1);
  assert.equal(cloudSales.get(sale.saleId)[0], sale.saleId);
  assert.equal(cloudSales.get(sale.saleId)[15], sale.customerId);
  assert.deepEqual(JSON.parse(cloudSales.get(sale.saleId)[21]), {
    receiptNo: "R-F6773C275A164BDAA91D67B2BB8179CB",
    business: { name: "Shop One" },
  });
});

test("settled online payment status syncs back to the local sale", async () => {
  const { sale, database } = makeStore({
    paymentStatus: "pending",
    amountPaid: 0,
    syncStatus: "synced",
  });
  let online = false;
  const queryFn = async (sql) => {
    if (sql === "SELECT 1") {
      if (!online) throw new Error("offline");
      return { rows: [{ ok: 1 }] };
    }
    if (sql.includes("CREATE TABLE IF NOT EXISTS smartstock_sales")) return { rows: [] };
    if (sql.includes("CREATE TABLE IF NOT EXISTS smartstock_customer_receipts")) return { rows: [] };
    if (sql.includes("ALTER TABLE smartstock_sales")) return { rows: [] };
    if (sql.includes("WHERE sale_id = ANY($1)")) {
      return {
        rows: [{
          sale_id: sale.saleId,
          payment_status: "paid",
          amount_paid: "30",
          admin_id: sale.adminId,
          store_id: sale.storeId,
        }],
      };
    }
    throw new Error(`Unexpected query: ${sql}`);
  };

  await syncOfflineSales({ database, queryFn });
  assert.equal(sale.paymentStatus, "pending");
  online = true;
  await syncOfflineSales({ database, queryFn });
  assert.equal(sale.paymentStatus, "paid");
  assert.equal(sale.amountPaid, 30);
});

test("offline sale uploads use the owning store database", async () => {
  const { sale, database } = makeStore();
  const controlStatements = [];
  const tenantStatements = [];
  const queryFn = async (sql) => {
    controlStatements.push(sql);
    if (sql === "SELECT 1") return { rows: [{ ok: 1 }] };
    if (/^\s*(CREATE|ALTER)\s/i.test(sql)) return { rows: [] };
    throw new Error(`Unexpected control-plane query: ${sql}`);
  };
  const tenantQueryFn = async (adminId, storeId, sql) => {
    tenantStatements.push({ adminId, storeId, sql });
    return { rows: [] };
  };

  await syncOfflineSales({ database, queryFn, tenantQueryFn });

  assert.equal(sale.syncStatus, "synced");
  assert.equal(tenantStatements.length, 1);
  assert.equal(tenantStatements[0].adminId, "admin-1");
  assert.equal(tenantStatements[0].storeId, "store-1");
  assert.match(tenantStatements[0].sql, /INSERT INTO smartstock_sales/);
  assert.equal(controlStatements.some((sql) => sql.includes("INSERT INTO smartstock_sales")), false);
});

test("credit collection receipts sync only into their owning store and confirm remote persistence", async () => {
  const customerReceipt = {
    id: "11111111-1111-4111-8111-111111111111",
    receiptNo: "CR-11111111111141118111111111111111",
    saleId: "sale-credit-1",
    amount: 200,
    paymentMethod: "mpesa",
    reference: "MP-REF-1",
    paidAt: "2026-12-16T08:00:00.000Z",
    createdBy: "cashier-1",
    receiptSnapshot: JSON.stringify({ receiptNo: "CR-11111111111141118111111111111111" }),
    adminId: "admin-1",
    storeId: "store-1",
    retryCount: 0,
    syncStatus: "pending",
  };
  const { database, sale } = makeStore({ syncStatus: "synced", customerReceipt });
  const tenantStatements = [];
  const queryFn = async (sql) => {
    if (sql === "SELECT 1") return { rows: [{ ok: 1 }] };
    if (/^\s*(CREATE|ALTER)/i.test(sql)) return { rows: [] };
    throw new Error(`Unexpected control-plane query: ${sql}`);
  };
  const tenantQueryFn = async (adminId, storeId, sql, params) => {
    tenantStatements.push({ adminId, storeId, sql, params });
    if (sql.includes("SELECT id FROM smartstock_customer_receipts")) {
      return { rows: [{ id: params[0] }] };
    }
    return { rows: [] };
  };

  await syncOfflineSales({ database, queryFn, tenantQueryFn });

  assert.equal(sale.syncStatus, "synced");
  assert.equal(customerReceipt.syncStatus, "synced");
  assert.equal(tenantStatements[0].adminId, "admin-1");
  assert.equal(tenantStatements[0].storeId, "store-1");
  assert.match(tenantStatements[0].sql, /INSERT INTO smartstock_customer_receipts/);
  assert.deepEqual(tenantStatements[0].params.slice(-2), ["admin-1", "store-1"]);
  assert.match(tenantStatements[1].sql, /admin_id = \$2 AND store_id = \$3/);
});