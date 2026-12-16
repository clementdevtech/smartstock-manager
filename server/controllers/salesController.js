const asyncHandler = require("express-async-handler");
const crypto = require("crypto");
const db = require("../sqlite");
const { query } = require("../config/db");
const syncOfflineSales = require("../sync/syncSales");
const { queryForStore } = require("../services/storeDatabase");

const getTenant = (req) => ({
  adminId: req.user.adminId || req.user.id,
  storeId: req.user.storeId || "default-store",
});

const isOnline = async () => {
  try {
    await query("SELECT 1");
    return true;
  } catch {
    return false;
  }
};

const money = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const parseSale = (sale) => ({
  ...sale,
  totalAmount: Number(sale.total),
  totalProfit: Number(sale.grossProfit || 0),
  items: JSON.parse(sale.items || "[]"),
  receiptSnapshot: sale.receiptSnapshot
    ? JSON.parse(sale.receiptSnapshot)
    : null,
});

const parseCustomerReceipt = (receipt) => ({
  ...receipt,
  receiptSnapshot: receipt.receiptSnapshot
    ? JSON.parse(receipt.receiptSnapshot)
    : null,
});

function getLocalReceiptSettings(adminId, storeId) {
  const row = db.get(
    `SELECT settings FROM local_receipt_settings
     WHERE adminId = ? AND storeId = ?`,
    [adminId, storeId],
  );
  if (!row?.settings) return null;
  try {
    return JSON.parse(row.settings);
  } catch (error) {
    throw new Error("The locally saved receipt settings are invalid", { cause: error });
  }
}

function saveLocalReceiptSettings(adminId, storeId, settings) {
  db.run(
    `INSERT INTO local_receipt_settings (adminId, storeId, settings, syncStatus, updatedAt)
     VALUES (?, ?, ?, 'synced', CURRENT_TIMESTAMP)
     ON CONFLICT(adminId, storeId) DO UPDATE SET
       settings = excluded.settings,
       syncStatus = 'synced',
       updatedAt = CURRENT_TIMESTAMP`,
    [adminId, storeId, JSON.stringify(settings)],
  );
}

async function getReceiptBusinessInfo(tenant, user) {
  const cached = getLocalReceiptSettings(tenant.adminId, tenant.storeId);
  try {
    const { rows } = await query(
      `SELECT name, address, phone, email, logo_url, registration_number,
              tax_identification_number, tax_pin, receipt_footer, return_policy,
              thank_you_message, receipt_width
       FROM business_settings
       WHERE admin_id = $1 AND store_id = $2
       ORDER BY created_at ASC
       LIMIT 1`,
      [tenant.adminId, tenant.storeId],
    );
    if (rows[0]) {
      const settings = {
        name: rows[0].name || "",
        address: rows[0].address || "",
        phone: rows[0].phone || "",
        email: rows[0].email || "",
        logoUrl: rows[0].logo_url || "",
        registrationNumber: rows[0].registration_number || "",
        taxIdentificationNumber: rows[0].tax_identification_number || "",
        taxPin: rows[0].tax_pin || "",
        receiptFooter: rows[0].receipt_footer || "",
        returnPolicy: rows[0].return_policy || "",
        thankYouMessage: rows[0].thank_you_message || "",
        receiptWidth: rows[0].receipt_width || "58mm",
      };
      saveLocalReceiptSettings(tenant.adminId, tenant.storeId, settings);
      return settings;
    }
  } catch (error) {
    console.warn("Receipt branding could not be refreshed; using the saved local copy:", error.message);
  }
  return cached || {
    name: user.storeName || "",
    address: "",
    phone: "",
    email: "",
    logoUrl: "",
    registrationNumber: "",
    taxIdentificationNumber: "",
    taxPin: "",
    receiptFooter: "",
    returnPolicy: "",
    thankYouMessage: "",
    receiptWidth: "58mm",
  };
}

async function ensureSaleSyncedForPayment(saleId, tenant) {
  let local = db.get(
    `SELECT syncStatus FROM offline_sales
     WHERE saleId = ? AND adminId = ? AND storeId = ?`,
    [saleId, tenant.adminId, tenant.storeId]
  );
  if (local?.syncStatus !== "synced") {
    await syncOfflineSales();
  }
  let remote = await queryForStore(tenant.adminId, tenant.storeId,
    `SELECT sale_id FROM smartstock_sales
     WHERE sale_id = $1 AND admin_id = $2 AND store_id = $3
     LIMIT 1`,
    [saleId, tenant.adminId, tenant.storeId]
  );
  if (!remote.rows.length && local?.syncStatus === "synced") {
    db.run(
      `UPDATE offline_sales SET syncStatus = 'pending'
       WHERE saleId = ? AND adminId = ? AND storeId = ? AND paymentStatus = 'pending'`,
      [saleId, tenant.adminId, tenant.storeId]
    );
    await syncOfflineSales();
    remote = await queryForStore(tenant.adminId, tenant.storeId,
      `SELECT sale_id FROM smartstock_sales
       WHERE sale_id = $1 AND admin_id = $2 AND store_id = $3
       LIMIT 1`,
      [saleId, tenant.adminId, tenant.storeId]
    );
  }
  if (!remote.rows.length) {
    throw Object.assign(
      new Error("Sale is saved locally, but payment checkout is waiting for sale sync"),
      { statusCode: 503 }
    );
  }
  db.run(
    `UPDATE offline_sales
     SET syncStatus = 'synced', retryCount = 0, syncedAt = CURRENT_TIMESTAMP
     WHERE saleId = ? AND adminId = ? AND storeId = ?`,
    [saleId, tenant.adminId, tenant.storeId]
  );
}

async function resolveItem(itemId, tenant) {
  let item = db.get(
    `SELECT * FROM local_items
     WHERE (CAST(id AS TEXT) = ? OR postgres_id = ? OR sku = ?)
       AND storeId = ? AND adminId = ? AND deleted = 0
     LIMIT 1`,
    [String(itemId), String(itemId), String(itemId), tenant.storeId, tenant.adminId]
  );

  if (item || !(await isOnline())) return item;

  const remote = await queryForStore(tenant.adminId, tenant.storeId,
    `SELECT id, sku, name, retail_price, wholesale_price, quantity,
            low_stock_threshold, unit, deleted
     FROM items
     WHERE id::text = $1 AND admin_id::text = $2 AND store_id::text = $3
       AND COALESCE(deleted, false) = false
     LIMIT 1`,
    [String(itemId), String(tenant.adminId), String(tenant.storeId)]
  );

  if (!remote.rows.length) return null;

  const row = remote.rows[0];
  db.run(
    `INSERT INTO local_items (
       postgres_id, sku, name, category, cost_price, wholesale_price,
       retail_price, quantity, low_stock_threshold, stock_unit,
       adminId, storeId, syncStatus
     ) VALUES (?, ?, ?, 'other', ?, ?, ?, ?, ?, ?, ?, ?, 'synced')`,
    [
      String(row.id), row.sku, row.name, Number(row.wholesale_price || 0),
      Number(row.wholesale_price || 0), Number(row.retail_price || 0),
      Number(row.quantity || 0), Number(row.low_stock_threshold || 5),
      row.unit || "pcs", tenant.adminId, tenant.storeId,
    ]
  );

  return db.get(
    `SELECT * FROM local_items WHERE postgres_id = ? AND storeId = ? AND adminId = ?`,
    [String(row.id), tenant.storeId, tenant.adminId]
  );
}

function saveSale(payload, tenant, cashierId) {
  const existing = db.get(
    `SELECT * FROM offline_sales WHERE saleId = ? AND adminId = ? AND storeId = ?`,
    [payload.saleId, tenant.adminId, tenant.storeId]
  );
  if (existing) return { sale: parseSale(existing), created: false };

  return db.transaction(() => {
    const duplicate = db.get(
      `SELECT * FROM offline_sales WHERE saleId = ? AND adminId = ? AND storeId = ?`,
      [payload.saleId, tenant.adminId, tenant.storeId]
    );
    if (duplicate) return { sale: parseSale(duplicate), created: false };

    const snapshots = [];
    for (const requested of payload.items) {
      const item = db.get(
        `SELECT * FROM local_items WHERE id = ? AND storeId = ? AND adminId = ? AND deleted = 0`,
        [requested.localId, tenant.storeId, tenant.adminId]
      );
      if (!item || Number(item.quantity) < requested.quantity) {
        throw Object.assign(new Error(`Insufficient stock for ${requested.name}`), { statusCode: 409 });
      }

      const unitPrice = money(item.retail_price);
      const costPrice = money(item.cost_price || item.wholesale_price || 0);
      if (unitPrice < 0 || costPrice < 0) {
        throw Object.assign(new Error(`Invalid price for ${item.name}`), { statusCode: 400 });
      }

      snapshots.push({
        itemId: item.postgres_id || String(item.id),
        localItemId: item.id,
        name: item.name,
        sku: item.sku,
        barcode: item.barcode || null,
        quantity: requested.quantity,
        unit: item.selling_unit || item.stock_unit || item.stockUnit || "pcs",
        unitPrice,
        costPrice,
        total: money(unitPrice * requested.quantity),
        totalCost: money(costPrice * requested.quantity),
      });
    }

    const subtotal = money(snapshots.reduce((sum, item) => sum + item.total, 0));
    const discountAmount = money(payload.discountAmount);
    if (discountAmount < 0 || discountAmount > subtotal) {
      throw Object.assign(new Error("Discount must be between zero and subtotal"), { statusCode: 400 });
    }
    const tax = money((subtotal - discountAmount) * payload.taxRate);
    const total = money(subtotal - discountAmount + tax);
    const costOfGoods = money(snapshots.reduce((sum, item) => sum + item.totalCost, 0));
    const grossProfit = money(subtotal - discountAmount - costOfGoods);
    let amountPaid = money(payload.amountPaid ?? (payload.paymentStatus === "credit" ? 0 : total));
    if (amountPaid < 0 || amountPaid > total) {
      throw Object.assign(new Error("Amount paid must be between zero and total"), { statusCode: 400 });
    }
    const cashReceived = payload.cashReceived == null
      ? amountPaid
      : Number(payload.cashReceived);
    if (!Number.isFinite(cashReceived) || cashReceived < 0) {
      throw Object.assign(new Error("Cash received must be a valid non-negative amount"), { statusCode: 400 });
    }
    if (payload.paymentMethod === "cash") {
      amountPaid = money(Math.min(cashReceived, total));
    }
    const pendingPayment = payload.paymentStatus === "pending";
    if (amountPaid < total && !pendingPayment &&
        (!payload.customerName || payload.customerName === "Walk-in Customer")) {
      throw Object.assign(new Error("A customer name is required for unpaid balances"), { statusCode: 400 });
    }
    const paymentStatus = pendingPayment
      ? "pending"
      : amountPaid >= total ? "paid" : amountPaid > 0 ? "partial" : "credit";
    const timestamp = new Date().toISOString();
    const receiptNo = `R-${payload.saleId.replace(/-/g, "").toUpperCase()}`;
    const receiptSnapshot = {
      version: 1,
      business: payload.receiptBusinessInfo,
      receiptNo,
      saleId: payload.saleId,
      createdAt: timestamp,
      currency: payload.currency,
      cashier: payload.cashier,
      customer: {
        id: payload.customerId,
        name: payload.customerName,
        phone: payload.customerPhone || null,
        email: payload.customerEmail || null,
      },
      items: snapshots.map((item) => ({
        description: item.name,
        sku: item.sku,
        barcode: item.barcode,
        quantity: item.quantity,
        unit: item.unit,
        unitPrice: item.unitPrice,
        total: item.total,
      })),
      subtotal,
      discount: discountAmount,
      taxRate: payload.taxRate,
      tax,
      total,
      payment: {
        method: payload.paymentMethod,
        status: paymentStatus,
        amountReceived: payload.paymentMethod === "cash"
          ? money(cashReceived)
          : amountPaid,
        amountApplied: amountPaid,
        changeGiven: payload.paymentMethod === "cash"
          ? money(Math.max(0, cashReceived - total))
          : 0,
        outstandingBalance: money(total - amountPaid),
        breakdown: [{
          method: payload.paymentMethod,
          amount: amountPaid,
        }],
      },
    };

    const result = db.run(
      `INSERT INTO offline_sales (
         saleId, receiptNo, items, subtotal, discountAmount, taxRate, tax,
         total, costOfGoods, grossProfit, currency, paymentType, paymentMethod,
         paymentStatus, amountPaid, customerName, customerId, cashierId, storeId, adminId,
         syncStatus, createdAt, updatedAt, receiptSnapshot
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      [
        payload.saleId, receiptNo, JSON.stringify(snapshots), subtotal,
        discountAmount, payload.taxRate, tax, total, costOfGoods, grossProfit,
        payload.currency, payload.paymentMethod, payload.paymentMethod,
        paymentStatus, amountPaid, payload.customerName, payload.customerId,
        cashierId,
        tenant.storeId, tenant.adminId, timestamp, timestamp,
        JSON.stringify(receiptSnapshot),
      ]
    );

    const saleId = result.lastInsertRowid;
    for (const item of snapshots) {
      db.run(
        `INSERT INTO sale_items (
           saleId, itemId, itemName, sku, quantity, unitPrice,
           costPrice, totalPrice, totalCost
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [saleId, item.localItemId, item.name, item.sku, item.quantity,
          item.unitPrice, item.costPrice, item.total, item.totalCost]
      );

      const changed = db.run(
        `UPDATE local_items
         SET quantity = quantity - ?, updatedAt = ?, syncStatus = 'pending'
         WHERE id = ? AND storeId = ? AND adminId = ? AND quantity >= ?`,
        [item.quantity, timestamp, item.localItemId, tenant.storeId,
          tenant.adminId, item.quantity]
      );
      if (changed.changes !== 1) {
        throw Object.assign(new Error(`Insufficient stock for ${item.name}`), { statusCode: 409 });
      }

      db.run(
        `INSERT INTO stock_movements (
           movementId, itemId, movementType, quantity, referenceId, notes,
           adminId, storeId, createdBy
         ) VALUES (?, ?, 'sale', ?, ?, ?, ?, ?, ?)`,
        [`${payload.saleId}:${item.localItemId}`, item.localItemId,
          -item.quantity, saleId, payload.saleId, tenant.adminId,
          tenant.storeId, cashierId]
      );
    }

    if (amountPaid > 0) {
      db.run(
        `INSERT INTO customer_receipts (id, saleId, amount, paymentMethod, storeId, adminId, createdBy)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), payload.saleId, amountPaid, payload.paymentMethod,
          tenant.storeId, tenant.adminId, cashierId]
      );
    }

    const sale = db.get("SELECT * FROM offline_sales WHERE id = ?", [saleId]);
    return { sale: parseSale(sale), created: true };
  });
}

const createSale = asyncHandler(async (req, res) => {
  const body = req.body || {};
  if (!Array.isArray(body.items) || body.items.length === 0) {
    res.status(400);
    throw new Error("No sale items provided");
  }

  const tenant = getTenant(req);
  if (!tenant.storeId || !tenant.adminId) {
    res.status(400);
    throw new Error("A store is required for checkout");
  }

  const saleId = body.saleId || crypto.randomUUID();
  if (!/^[0-9a-f-]{36}$/i.test(saleId)) {
    res.status(400);
    throw new Error("Sale ID must be a UUID");
  }
  const previousSale = db.get(
    `SELECT * FROM offline_sales WHERE saleId = ? AND adminId = ? AND storeId = ?`,
    [saleId, tenant.adminId, tenant.storeId]
  );
  if (previousSale) {
    if (previousSale.paymentStatus === "pending") {
      await ensureSaleSyncedForPayment(saleId, tenant);
    }
    return res.status(200).json({
      message: "Sale already recorded",
      ...parseSale(previousSale),
    });
  }

  const customerId = body.customerId == null || body.customerId === ""
    ? null
    : String(body.customerId).trim();
  if (customerId && !/^[0-9a-f-]{36}$/i.test(customerId)) {
    res.status(400);
    throw new Error("Customer ID must be a UUID");
  }
  const customer = customerId
    ? db.get(
        `SELECT id, name, phone, email FROM local_customers
         WHERE id = ? AND adminId = ? AND storeId = ? AND deleted = 0`,
        [customerId, tenant.adminId, tenant.storeId]
      )
    : null;
  if (customerId && !customer) {
    res.status(404);
    throw new Error("Customer not found for this store");
  }

  const normalized = new Map();
  for (const row of body.items) {
    const itemId = row.itemId || row.id || row.sku;
    const quantity = Number(row.quantity ?? row.qty);
    if (!itemId || !Number.isFinite(quantity) || quantity <= 0) {
      res.status(400);
      throw new Error("Invalid sale item");
    }
    const key = String(itemId);
    normalized.set(key, (normalized.get(key) || 0) + quantity);
  }

  const resolvedItems = [];
  for (const [itemId, quantity] of normalized) {
    const item = await resolveItem(itemId, tenant);
    if (!item) {
      res.status(404);
      throw new Error(`Item not found: ${itemId}`);
    }
    resolvedItems.push({ localId: item.id, quantity, name: item.name });
  }

  const paymentMethod = String(body.paymentMethod || body.paymentType || "cash").toLowerCase();
  if (!["cash", "mpesa", "card", "bank", "credit", "other", "stripe", "paystack", "pesapal", "terminal"].includes(paymentMethod)) {
    res.status(400);
    throw new Error("Unsupported payment method");
  }
  if (body.paymentStatus === "pending" &&
      ["cash", "credit"].includes(paymentMethod)) {
    res.status(400);
    throw new Error("Cash and credit sales cannot be marked as provider-pending");
  }
  const taxRate = Number(body.taxRate ?? 0);
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 1) {
    res.status(400);
    throw new Error("Tax rate must be between 0 and 1");
  }
  const currency = String(body.currency || "KES").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    res.status(400);
    throw new Error("Currency must be a three-letter code");
  }

  const result = saveSale({
    saleId,
    items: resolvedItems,
    discountAmount: Number(body.discountAmount || 0),
    taxRate,
    amountPaid: body.amountPaid == null ? undefined : Number(body.amountPaid),
    paymentStatus: body.paymentStatus === "pending" ? "pending" : body.paymentStatus,
    paymentMethod,
    currency,
    customerId,
    customerPhone: customer?.phone || null,
    customerEmail: customer?.email || null,
    customerName: customer?.name || String(body.customerName || "Walk-in Customer").trim().slice(0, 160),
    receiptBusinessInfo: await getReceiptBusinessInfo(tenant, req.user),
    cashier: {
      id: req.user.id,
      name: req.user.name || req.user.email || "Cashier",
    },
    cashReceived: body.cashReceived,
  }, tenant, req.user.id);

  if (result.sale.paymentStatus === "pending") {
    await ensureSaleSyncedForPayment(saleId, tenant);
  }

  res.status(result.created ? 201 : 200).json({
    message: result.created ? "Sale recorded" : "Sale already recorded",
    ...result.sale,
  });
});

/* =====================================================
   GET SALES
===================================================== */

const getSales = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  const sales = db.all(
    `SELECT * FROM offline_sales
     WHERE storeId = ? AND adminId = ? AND COALESCE(deleted, 0) = 0
     ORDER BY createdAt DESC`,
    [storeId, adminId]
  );
  res.json(sales.map(parseSale));
});

/* =====================================================
   GET SALE BY ID
===================================================== */

const getSaleById = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  const sale = db.get(
    `
    SELECT *
    FROM offline_sales
    WHERE id = ?
    AND storeId = ?
    AND adminId = ?
    AND deleted = 0
    `,
    [req.params.id, storeId, adminId]
  );

  if (!sale) {
    throw new Error("Sale not found");
  }

  res.json(parseSale(sale));
});

const getSaleReceipt = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const identifier = String(req.params.id || "");
  const sale = db.get(
    `SELECT * FROM offline_sales
     WHERE (saleId = ? OR receiptNo = ? OR CAST(id AS TEXT) = ?)
       AND storeId = ? AND adminId = ?`,
    [identifier, identifier, identifier, storeId, adminId],
  );
  if (!sale) {
    return res.status(404).json({ message: "Receipt not found for this store" });
  }

  const parsed = parseSale(sale);
  if (parsed.receiptSnapshot) {
    return res.json({ receipt: parsed.receiptSnapshot, legacy: false });
  }

  return res.json({
    legacy: true,
    receipt: {
      receiptNo: sale.receiptNo,
      saleId: sale.saleId,
      createdAt: sale.createdAt,
      customer: { id: sale.customerId, name: sale.customerName },
      items: parsed.items.map((item) => ({
        description: item.name,
        sku: item.sku,
        barcode: item.barcode,
        quantity: item.quantity,
        unit: item.unit || "pcs",
        unitPrice: item.unitPrice,
        total: item.total,
      })),
      subtotal: sale.subtotal,
      discount: sale.discountAmount,
      tax: sale.tax,
      total: sale.total,
      payment: {
        method: sale.paymentMethod,
        status: sale.paymentStatus,
        amountApplied: sale.amountPaid,
        amountReceived: sale.amountPaid,
        changeGiven: 0,
        outstandingBalance: money(Number(sale.total) - Number(sale.amountPaid || 0)),
        breakdown: [{ method: sale.paymentMethod, amount: sale.amountPaid }],
      },
      business: {
        name: req.user.storeName || "",
      },
    },
  });
});

/* =====================================================
   DAILY SUMMARY
===================================================== */

const getDailySummary = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  const summary = await db.get(
    `
    SELECT 
      COUNT(*) AS transactions,
      COALESCE(SUM(total), 0) AS totalSales,
      COALESCE(SUM(grossProfit), 0) AS totalProfit,
      COALESCE(SUM(amountPaid), 0) AS amountCollected
    FROM offline_sales
    WHERE DATE(createdAt) = DATE('now')
    AND storeId = ?
    AND adminId = ?
    AND COALESCE(deleted, 0) = 0
    `,
    [storeId, adminId]
  );
  const items = db.get(
    `SELECT COALESCE(SUM(si.quantity), 0) AS itemsSold
     FROM sale_items si
     JOIN offline_sales s ON s.id = si.saleId
     WHERE DATE(s.createdAt) = DATE('now')
       AND s.storeId = ? AND s.adminId = ? AND COALESCE(s.deleted, 0) = 0`,
    [storeId, adminId]
  );

  res.json({
    date: new Date(),
    ...summary,
    ...items,
  });
});

const getReceivables = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const rows = db.all(
    `SELECT saleId, receiptNo, customerName, total, amountPaid,
        total - amountPaid AS balance, currency, createdAt
     FROM offline_sales
     WHERE adminId = ? AND storeId = ? AND COALESCE(deleted, 0) = 0
       AND paymentStatus != 'paid' AND total > amountPaid
     ORDER BY createdAt ASC`,
    [adminId, storeId]
  );
  res.json(rows);
});

const addSaleReceipt = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const receiptId = req.body.receiptId || crypto.randomUUID();
  const amount = money(req.body.amount);
  const paymentMethod = String(req.body.paymentMethod || "cash").toLowerCase();
  if (!/^[0-9a-f-]{36}$/i.test(receiptId) || !Number.isFinite(amount) || amount <= 0) {
    res.status(400);
    throw new Error("Provide a receipt UUID and positive payment amount");
  }
  if (!["cash", "mpesa", "card", "bank", "other"].includes(paymentMethod)) {
    res.status(400);
    throw new Error("Unsupported payment method");
  }

  const duplicate = db.get(
    `SELECT * FROM customer_receipts WHERE id = ? AND adminId = ? AND storeId = ?`,
    [receiptId, adminId, storeId]
  );
  if (duplicate) {
    return res.json({ success: true, receipt: parseCustomerReceipt(duplicate), replayed: true });
  }

  const result = db.transaction(() => {
    const prior = db.get(
      `SELECT * FROM customer_receipts WHERE id = ? AND adminId = ? AND storeId = ?`,
      [receiptId, adminId, storeId]
    );
    if (prior) return { receipt: prior, replayed: true };

    const sale = db.get(
      `SELECT * FROM offline_sales WHERE saleId = ? AND adminId = ? AND storeId = ? AND COALESCE(deleted, 0) = 0`,
      [req.params.saleId, adminId, storeId]
    );
    if (!sale) throw Object.assign(new Error("Receivable sale not found"), { statusCode: 404 });
    const outstanding = money(Number(sale.total) - Number(sale.amountPaid || 0));
    if (amount > outstanding) {
      throw Object.assign(new Error(`Payment exceeds outstanding balance of ${outstanding}`), { statusCode: 400 });
    }

    const previousBalance = outstanding;
    const remainingBalance = money(previousBalance - amount);
    const saleSnapshot = sale.receiptSnapshot ? JSON.parse(sale.receiptSnapshot) : {};
    const receiptNo = `CR-${receiptId.replace(/-/g, "").toUpperCase()}`;
    const timestamp = new Date().toISOString();
    const receiptSnapshot = {
      version: 1,
      type: "credit_collection",
      business: saleSnapshot.business || { name: req.user.storeName || "" },
      receiptNo,
      saleReceiptNo: sale.receiptNo,
      saleId: sale.saleId,
      createdAt: timestamp,
      currency: sale.currency || "KES",
      cashier: {
        id: req.user.id,
        name: req.user.name || req.user.email || "Cashier",
      },
      customer: saleSnapshot.customer || {
        id: sale.customerId,
        name: sale.customerName || "Customer",
      },
      payment: {
        method: paymentMethod,
        reference: req.body.reference || null,
        amountCollected: amount,
        previousBalance,
        outstandingBalance: remainingBalance,
        status: remainingBalance === 0 ? "paid" : "partial",
      },
    };

    db.run(
      `INSERT INTO customer_receipts (
         id, saleId, receiptNo, amount, paymentMethod, reference, storeId, adminId,
         createdBy, receiptSnapshot, syncStatus
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [receiptId, sale.saleId, receiptNo, amount, paymentMethod, req.body.reference || null,
        storeId, adminId, req.user.id, JSON.stringify(receiptSnapshot)]
    );
    const amountPaid = money(Number(sale.amountPaid || 0) + amount);
    db.run(
      `UPDATE offline_sales SET amountPaid = ?, paymentStatus = ?, syncStatus = 'pending',
        updatedAt = CURRENT_TIMESTAMP WHERE id = ?`,
      [amountPaid, amountPaid >= Number(sale.total) ? "paid" : "partial", sale.id]
    );
    return {
      receipt: db.get(
        `SELECT * FROM customer_receipts WHERE id = ? AND adminId = ? AND storeId = ?`,
        [receiptId, adminId, storeId],
      ),
      replayed: false,
    };
  });

  if (!result.replayed) await syncOfflineSales();
  res.status(result.replayed ? 200 : 201).json({
    success: true,
    ...result,
    receipt: parseCustomerReceipt(result.receipt),
  });
});

const getCustomerReceipts = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const rows = db.all(
    `SELECT * FROM customer_receipts
     WHERE adminId = ? AND storeId = ? AND receiptSnapshot IS NOT NULL
     ORDER BY paidAt DESC
     LIMIT 500`,
    [adminId, storeId],
  );
  res.json(rows.map(parseCustomerReceipt));
});

const getCustomerReceipt = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const receipt = db.get(
    `SELECT * FROM customer_receipts
     WHERE id = ? AND adminId = ? AND storeId = ? AND receiptSnapshot IS NOT NULL`,
    [req.params.receiptId, adminId, storeId],
  );
  if (!receipt) return res.status(404).json({ message: "Collection receipt not found" });
  res.json({
    receipt: parseCustomerReceipt(receipt).receiptSnapshot,
    legacy: false,
  });
});

/* =====================================================
   DELETE SALE (SOFT DELETE)
===================================================== */

const deleteSale = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  const sale = db.get(
    `SELECT * FROM offline_sales WHERE id = ? AND storeId = ? AND adminId = ? AND COALESCE(deleted, 0) = 0`,
    [req.params.id, storeId, adminId]
  );
  if (!sale) {
    res.status(404);
    throw new Error("Sale not found");
  }

  db.transaction(() => {
    for (const item of JSON.parse(sale.items || "[]")) {
      db.run(
        `UPDATE local_items SET quantity = quantity + ?, syncStatus = 'pending', updatedAt = CURRENT_TIMESTAMP
         WHERE (postgres_id = ? OR CAST(id AS TEXT) = ?) AND storeId = ? AND adminId = ?`,
        [item.quantity, String(item.itemId), String(item.itemId), storeId, adminId]
      );
    }
    db.run(
      `UPDATE offline_sales SET deleted = 1, syncStatus = 'pending', updatedAt = CURRENT_TIMESTAMP
       WHERE id = ? AND storeId = ? AND adminId = ?`,
      [sale.id, storeId, adminId]
    );
  });

  res.json({
    message: "Sale deleted",
  });
});

/* =====================================================
   EXPORTS
===================================================== */

module.exports = {
  createSale,
  getSales,
  getSaleById,
  getSaleReceipt,
  getDailySummary,
  getReceivables,
  addSaleReceipt,
  getCustomerReceipts,
  getCustomerReceipt,
  deleteSale,
};