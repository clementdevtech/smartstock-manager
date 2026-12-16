const defaultQuery = (...args) => require("../config/db").query(...args);
const defaultTenantQuery = (...args) => require("../services/storeDatabase").queryForStore(...args);

const MAX_RETRIES = 5;

async function ensureCloudTable(queryFn) {
  await queryFn(`
    CREATE TABLE IF NOT EXISTS smartstock_sales (
      sale_id TEXT PRIMARY KEY,
      receipt_no TEXT NOT NULL,
      items JSONB NOT NULL,
      subtotal NUMERIC NOT NULL,
      discount_amount NUMERIC NOT NULL,
      tax_rate NUMERIC NOT NULL,
      tax NUMERIC NOT NULL,
      total NUMERIC NOT NULL,
      cost_of_goods NUMERIC NOT NULL,
      gross_profit NUMERIC NOT NULL,
      currency CHAR(3) NOT NULL,
      payment_method TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      amount_paid NUMERIC NOT NULL,
      customer_name TEXT NOT NULL,
      customer_id TEXT,
      cashier_id TEXT,
      admin_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      sale_date TIMESTAMPTZ NOT NULL,
      voided BOOLEAN NOT NULL DEFAULT FALSE,
      receipt_snapshot JSONB,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await queryFn(`
    ALTER TABLE smartstock_sales
    ADD COLUMN IF NOT EXISTS customer_id TEXT
  `);
  await queryFn(`
    ALTER TABLE smartstock_sales
    ADD COLUMN IF NOT EXISTS payment_intent_id TEXT
  `);
  await queryFn(`
    ALTER TABLE smartstock_sales
    ADD COLUMN IF NOT EXISTS receipt_snapshot JSONB
  `);
  await queryFn(`
    CREATE TABLE IF NOT EXISTS smartstock_customer_receipts (
      id TEXT PRIMARY KEY,
      receipt_no TEXT NOT NULL,
      sale_id TEXT NOT NULL,
      amount NUMERIC NOT NULL CHECK (amount > 0),
      payment_method TEXT NOT NULL,
      reference TEXT,
      paid_at TIMESTAMPTZ NOT NULL,
      created_by TEXT,
      receipt_snapshot JSONB NOT NULL,
      admin_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (admin_id, store_id, receipt_no)
    )
  `);
}

async function syncOfflineSales({
  database,
  queryFn = defaultQuery,
  tenantQueryFn,
} = {}) {
  const queryTenant = tenantQueryFn || (queryFn === defaultQuery
    ? defaultTenantQuery
    : (_adminId, _storeId, sql, params) => queryFn(sql, params));
  try {
    await queryFn("SELECT 1");
    await ensureCloudTable(queryFn);
  } catch (error) {
    console.warn("Sales sync deferred:", error.message);
    return;
  }

  const localDb = database || require("../sqlite");
  const pending = localDb.all(`
    SELECT * FROM offline_sales
    WHERE syncStatus = 'pending'
      AND COALESCE(retryCount, 0) < ?
    ORDER BY createdAt ASC
    LIMIT 100
  `, [MAX_RETRIES]);

  for (const sale of pending) {
    try {
      const items = JSON.parse(sale.items || "[]");
      if (!Array.isArray(items) || items.length === 0) {
        throw new Error("Sale has no valid item snapshots");
      }

      await queryTenant(sale.adminId, sale.storeId, `
        INSERT INTO smartstock_sales (
          sale_id, receipt_no, items, subtotal, discount_amount, tax_rate, tax,
          total, cost_of_goods, gross_profit, currency, payment_method,
          payment_status, amount_paid, customer_name, customer_id, cashier_id,
          admin_id, store_id, sale_date, voided, receipt_snapshot
        ) VALUES (
          $1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb
        )
        ON CONFLICT (sale_id) DO UPDATE SET
          customer_id = COALESCE(EXCLUDED.customer_id, smartstock_sales.customer_id),
          payment_status = EXCLUDED.payment_status,
          amount_paid = EXCLUDED.amount_paid,
          voided = EXCLUDED.voided
      `, [
        sale.saleId, sale.receiptNo, JSON.stringify(items), sale.subtotal,
        sale.discountAmount, sale.taxRate, sale.tax, sale.total,
        sale.costOfGoods, sale.grossProfit, sale.currency, sale.paymentMethod,
        sale.paymentStatus, sale.amountPaid, sale.customerName, sale.customerId || null,
        sale.cashierId, sale.adminId, sale.storeId, sale.createdAt, Boolean(sale.deleted),
        sale.receiptSnapshot || null,
      ]);

      localDb.run(`
        UPDATE offline_sales
        SET syncStatus = 'synced', syncedAt = CURRENT_TIMESTAMP,
            postgresId = saleId, retryCount = 0
        WHERE id = ? AND saleId = ? AND adminId = ? AND storeId = ?
      `, [sale.id, sale.saleId, sale.adminId, sale.storeId]);
    } catch (err) {
      const retries = Number(sale.retryCount || 0) + 1;
      localDb.run(`
        UPDATE offline_sales
        SET retryCount = ?, syncStatus = ?
        WHERE id = ? AND saleId = ? AND adminId = ? AND storeId = ?
      `, [retries, retries >= MAX_RETRIES ? "failed" : "pending",
        sale.id, sale.saleId, sale.adminId, sale.storeId]);
      console.error(`Sale sync failed for ${sale.saleId}:`, err.message);
    }
  }

  const pendingReceipts = localDb.all(`
    SELECT * FROM customer_receipts
    WHERE receiptSnapshot IS NOT NULL
      AND syncStatus = 'pending'
      AND COALESCE(retryCount, 0) < ?
    ORDER BY paidAt ASC
    LIMIT 100
  `, [MAX_RETRIES]);

  for (const receipt of pendingReceipts) {
    try {
      await queryTenant(receipt.adminId, receipt.storeId, `
        INSERT INTO smartstock_customer_receipts (
          id, receipt_no, sale_id, amount, payment_method, reference,
          paid_at, created_by, receipt_snapshot, admin_id, store_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)
        ON CONFLICT (id) DO NOTHING
      `, [
        receipt.id,
        receipt.receiptNo,
        receipt.saleId,
        receipt.amount,
        receipt.paymentMethod,
        receipt.reference || null,
        receipt.paidAt,
        receipt.createdBy || null,
        receipt.receiptSnapshot,
        receipt.adminId,
        receipt.storeId,
      ]);

      const { rows } = await queryTenant(receipt.adminId, receipt.storeId, `
        SELECT id FROM smartstock_customer_receipts
        WHERE id = $1 AND admin_id = $2 AND store_id = $3
          AND receipt_no = $4
        LIMIT 1
      `, [receipt.id, receipt.adminId, receipt.storeId, receipt.receiptNo]);
      if (!rows.length) {
        throw new Error("The customer receipt was not confirmed in its store database");
      }

      localDb.run(`
        UPDATE customer_receipts
        SET syncStatus = 'synced', syncedAt = CURRENT_TIMESTAMP, retryCount = 0
        WHERE id = ? AND adminId = ? AND storeId = ?
      `, [receipt.id, receipt.adminId, receipt.storeId]);
    } catch (error) {
      const retries = Number(receipt.retryCount || 0) + 1;
      localDb.run(`
        UPDATE customer_receipts
        SET retryCount = ?, syncStatus = ?
        WHERE id = ? AND adminId = ? AND storeId = ?
      `, [retries, retries >= MAX_RETRIES ? "failed" : "pending",
        receipt.id, receipt.adminId, receipt.storeId]);
      console.error(`Customer receipt sync failed for ${receipt.id}:`, error.message);
    }
  }

  const unsettled = localDb.all(`
    SELECT id, saleId, adminId, storeId
    FROM offline_sales
    WHERE paymentStatus = 'pending'
      AND COALESCE(deleted, 0) = 0
    LIMIT 500
  `);
  if (unsettled.length) {
    const groups = new Map();
    for (const sale of unsettled) {
      const key = JSON.stringify([String(sale.adminId), String(sale.storeId)]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(sale);
    }

    for (const sales of groups.values()) {
      const { adminId, storeId } = sales[0];
      try {
        const { rows } = await queryTenant(adminId, storeId, `
          SELECT sale_id, payment_status, amount_paid, admin_id, store_id
          FROM smartstock_sales
          WHERE sale_id = ANY($1) AND admin_id = $2 AND store_id = $3
            AND payment_status IN ('paid', 'partial')
            AND voided = false
        `, [sales.map((sale) => sale.saleId), adminId, storeId]);
        const localBySale = new Map(sales.map((sale) => [sale.saleId, sale]));
        for (const remote of rows) {
          const local = localBySale.get(remote.sale_id);
          if (!local ||
              String(local.adminId) !== String(remote.admin_id) ||
              String(local.storeId) !== String(remote.store_id)) {
            continue;
          }
          localDb.run(`
            UPDATE offline_sales
            SET paymentStatus = ?, amountPaid = ?, updatedAt = CURRENT_TIMESTAMP
            WHERE id = ? AND saleId = ? AND adminId = ? AND storeId = ?
              AND paymentStatus = 'pending'
          `, [
            remote.payment_status,
            Number(remote.amount_paid || 0),
            local.id,
            local.saleId,
            local.adminId,
            local.storeId,
          ]);
        }
      } catch (error) {
        console.warn(`Payment status sync deferred for store ${storeId}:`, error.message);
      }
    }
  }
}

module.exports = syncOfflineSales;