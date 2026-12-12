const asyncHandler = require("express-async-handler");
const fs = require("fs-extra");
const path = require("path");
const os = require("os");
const crypto = require("node:crypto");
const { query } = require("../config/db");
const storeDatabase = require("../services/storeDatabase");
const sqlite = require("../sqlite");

/* =====================================================
   APP DATA DIR (SAME AS SQLITE)
===================================================== */
function getAppDataDir() {
  if (process.env.SMARTSTOCK_APP_DATA) return process.env.SMARTSTOCK_APP_DATA;
  if (process.env.APP_DATA && process.env.ELECTRON_RUN !== "true") {
    return process.env.APP_DATA;
  }

  const appName = "SmartStockPOS";

  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || os.homedir(), appName);
  }

  if (process.platform === "darwin") {
    return path.join(
      os.homedir(),
      "Library",
      "Application Support",
      appName
    );
  }

  return path.join(os.homedir(), ".config", appName);
}

const DATA_DIR = getAppDataDir();
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const DB_PATH = path.join(DATA_DIR, "data.db");
const BACKUP_DB_PATH = path.join(DATA_DIR, "backup.db");

/* =====================================================
   EXPORT BACKUP (POSTGRES → JSON)
===================================================== */
const exportBackup = asyncHandler(async (req, res) => {
  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId;

  const [itemsRes, salesRes] = await Promise.all([
    storeDatabase.queryForStore(
      adminId,
      storeId,
      `SELECT * FROM items WHERE admin_id = $1 AND store_id = $2`,
      [adminId, storeId]
    ),
    storeDatabase.queryForStore(
      adminId,
      storeId,
      `SELECT * FROM smartstock_sales WHERE admin_id = $1 AND store_id = $2`,
      [adminId, storeId]
    ),
  ]);

  const backupData = {
    meta: {
      app: "SmartStockPOS",
      adminId,
      storeId,
      exportedAt: new Date().toISOString(),
      schemaVersion: storeDatabase.CURRENT_STORE_SCHEMA_VERSION,
    },
    items: itemsRes.rows,
    sales: salesRes.rows,
  };

  await fs.ensureDir(UPLOADS_DIR);

  const fileName = `backup-${storeId}-${Date.now()}.json`;
  const filePath = path.join(UPLOADS_DIR, fileName);

  await fs.writeJson(filePath, backupData, { spaces: 2 });

  res.download(filePath, fileName, async () => {
    setTimeout(() => fs.remove(filePath), 5000);
  });
});

function invalidBackup(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function readJsonValue(value, fallback) {
  if (typeof value !== "string") return value ?? fallback;
  try {
    return JSON.parse(value);
  } catch {
    throw invalidBackup("Backup contains invalid JSON data");
  }
}

function readBoolean(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

function normalizeSale(sale) {
  const items = readJsonValue(sale.items, []);
  if (!Array.isArray(items)) throw invalidBackup("Backup contains an invalid sale");

  const total = Number(sale.total ?? sale.total_amount ?? sale.totalAmount ?? 0);
  const grossProfit = Number(
    sale.gross_profit ?? sale.total_profit ?? sale.totalProfit ?? 0
  );
  const subtotal = Number(sale.subtotal ?? total);
  const discountAmount = Number(sale.discount_amount ?? sale.discountAmount ?? 0);
  const taxRate = Number(sale.tax_rate ?? sale.taxRate ?? 0);
  const tax = Number(sale.tax ?? 0);
  const costOfGoods = Number(sale.cost_of_goods ?? sale.costOfGoods ?? total - grossProfit);
  const saleId = String(sale.sale_id || sale.saleId || crypto.randomUUID());
  const paymentStatus = String(sale.payment_status || sale.paymentStatus || "paid");
  const currency = String(sale.currency || "KES").toUpperCase();
  const saleDate = sale.sale_date || sale.saleDate || sale.created_at || new Date();
  const amountPaid = Number(
    sale.amount_paid ?? sale.amountPaid ?? (paymentStatus === "paid" ? total : 0)
  );

  if (
    ![subtotal, discountAmount, taxRate, tax, total, costOfGoods, grossProfit, amountPaid]
      .every(Number.isFinite) ||
    !/^[A-Z]{3}$/.test(currency) ||
    Number.isNaN(new Date(saleDate).getTime())
  ) {
    throw invalidBackup("Backup contains invalid sale totals");
  }

  return {
    saleId,
    receiptNo: String(sale.receipt_no || sale.receiptNo || saleId),
    items: JSON.stringify(items),
    subtotal,
    discountAmount,
    taxRate,
    tax,
    total,
    costOfGoods,
    grossProfit,
    currency,
    paymentMethod: String(sale.payment_method || sale.paymentMethod || "cash"),
    paymentStatus,
    amountPaid,
    customerName: String(sale.customer_name || sale.customerName || "Walk-in Customer"),
    customerId: sale.customer_id || sale.customerId || null,
    cashierId: sale.cashier_id || sale.cashierId || null,
    saleDate,
    voided: readBoolean(sale.voided),
  };
}

function normalizeItem(item) {
  if (typeof item.name !== "string" || !item.name.trim() ||
      typeof item.sku !== "string" || !item.sku.trim()) {
    throw invalidBackup("Backup contains an item without a name or SKU");
  }
  const supplier = readJsonValue(item.supplier, {});
  if (!supplier || typeof supplier !== "object" || Array.isArray(supplier)) {
    throw invalidBackup("Backup contains invalid supplier data");
  }

  const isUuid = typeof item.id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.id);
  const values = {
    costPrice: Number(item.cost_price ?? item.costPrice ?? 0),
    wholesalePrice: Number(item.wholesale_price ?? item.wholesalePrice ?? 0),
    retailPrice: Number(item.retail_price ?? item.retailPrice ?? 0),
    quantity: Number(item.quantity ?? 0),
    lowStockThreshold: Number(item.low_stock_threshold ?? item.lowStockThreshold ?? 5),
    version: Number(item.version || 1),
  };
  if (!Object.values(values).every(Number.isFinite)) {
    throw invalidBackup("Backup contains invalid item values");
  }

  return {
    id: isUuid ? item.id : null,
    sku: item.sku,
    barcode: item.barcode || null,
    name: item.name.trim(),
    category: item.category || null,
    unit: item.unit || "pcs",
    ...values,
    stockUnit: item.stock_unit || item.stockUnit || item.unit || "pcs",
    sellingUnit: item.selling_unit || item.sellingUnit || item.unit || "pcs",
    batchNumber: item.batch_number || item.batchNumber || null,
    expiryDate: item.expiry_date || item.expiryDate || null,
    supplier,
    imageUrl: item.image_url || item.imageUrl || "",
    createdBy: item.created_by || item.createdBy || null,
    lastDeviceId: item.last_device_id || item.lastDeviceId || null,
    deleted: readBoolean(item.deleted),
    createdAt: item.created_at || item.createdAt || new Date(),
    updatedAt: item.updated_at || item.updatedAt || new Date(),
  };
}

/* =====================================================
   IMPORT BACKUP (JSON → STORE DATABASE)
===================================================== */
const importBackup = asyncHandler(async (req, res) => {
  if (!req.file) {
    res.status(400);
    throw new Error("No backup file uploaded");
  }

  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId;

  try {
    let data;
    try {
      data = await fs.readJson(req.file.path);
    } catch {
      throw invalidBackup("Invalid JSON backup file");
    }

    if (
      !data ||
      !Array.isArray(data.items) ||
      !Array.isArray(data.sales) ||
      data.items.some((item) => !item || typeof item !== "object" || Array.isArray(item)) ||
      data.sales.some((sale) => !sale || typeof sale !== "object" || Array.isArray(sale))
    ) {
      throw invalidBackup("Invalid backup format");
    }

    if (
      (data.meta?.storeId && String(data.meta.storeId) !== String(storeId)) ||
      (data.meta?.adminId && String(data.meta.adminId) !== String(adminId))
    ) {
      throw invalidBackup("Backup belongs to a different store");
    }

    const items = data.items.map(normalizeItem);
    const sales = data.sales.map(normalizeSale);
    const intentsTable = await query(
      "SELECT to_regclass('public.smartstock_payment_intents') AS table_name"
    );
    if (intentsTable.rows[0]?.table_name) {
      const pendingIntents = await query(
        `SELECT EXISTS (
           SELECT 1 FROM smartstock_payment_intents
           WHERE admin_id = $1 AND store_id = $2 AND status = 'pending'
         ) AS exists`,
        [adminId, storeId]
      );
      if (pendingIntents.rows[0]?.exists) {
        throw Object.assign(
          new Error("Resolve pending payments before restoring a backup"),
          { statusCode: 409 }
        );
      }
    }

    await storeDatabase.withStoreTransaction(adminId, storeId, async (client) => {
      await client.query(
        `DELETE FROM smartstock_sales WHERE admin_id = $1 AND store_id = $2`,
        [adminId, storeId]
      );
      await client.query(
        `DELETE FROM items WHERE admin_id = $1 AND store_id = $2`,
        [adminId, storeId]
      );

      for (const item of items) {
        await client.query(
          `INSERT INTO items (
             id, sku, barcode, name, category, unit, cost_price,
             wholesale_price, retail_price, stock_unit, selling_unit,
             quantity, low_stock_threshold, batch_number, expiry_date,
             supplier, image_url, admin_id, store_id, created_by, version,
             last_device_id, deleted, created_at, updated_at
           ) VALUES (
             COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7,
             $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17,
             $18, $19, $20, $21, $22, $23, $24, $25
           )`,
          [
            item.id, item.sku, item.barcode, item.name, item.category, item.unit,
            item.costPrice, item.wholesalePrice, item.retailPrice,
            item.stockUnit, item.sellingUnit, item.quantity,
            item.lowStockThreshold, item.batchNumber, item.expiryDate,
            JSON.stringify(item.supplier), item.imageUrl, adminId, storeId,
            item.createdBy || req.user.id, item.version, item.lastDeviceId,
            item.deleted, item.createdAt, item.updatedAt,
          ]
        );
      }

      for (const sale of sales) {
        await client.query(
          `INSERT INTO smartstock_sales (
             sale_id, receipt_no, items, subtotal, discount_amount, tax_rate,
             tax, total, cost_of_goods, gross_profit, currency, payment_method,
             payment_status, amount_paid, customer_name, customer_id, cashier_id,
             admin_id, store_id, sale_date, voided, payment_intent_id
           ) VALUES (
             $1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             $14, $15, $16, $17, $18, $19, $20, $21, NULL
           )`,
          [
            sale.saleId, sale.receiptNo, sale.items, sale.subtotal,
            sale.discountAmount, sale.taxRate, sale.tax, sale.total,
            sale.costOfGoods, sale.grossProfit, sale.currency,
            sale.paymentMethod, sale.paymentStatus, sale.amountPaid,
            sale.customerName, sale.customerId, sale.cashierId,
            adminId, storeId, sale.saleDate, sale.voided,
          ]
        );
      }
    });

    res.json({ message: "Backup imported successfully" });
  } finally {
    await fs.remove(req.file.path);
  }
});

/* =====================================================
   SQLITE FILE BACKUP (OFFLINE CACHE)
===================================================== */
const backupDatabase = asyncHandler(async (req, res) => {
  if (!fs.existsSync(DB_PATH)) {
    res.status(404);
    throw new Error("SQLite database not found");
  }

  await fs.ensureDir(DATA_DIR);
  await sqlite.raw.backup(BACKUP_DB_PATH);
  res.json({ message: "SQLite database backup completed" });
});

/* =====================================================
   SQLITE FILE RESTORE
===================================================== */
const restoreDatabase = asyncHandler(async (req, res) => {
  if (!fs.existsSync(BACKUP_DB_PATH)) {
    res.status(404);
    throw new Error("Backup database not found");
  }

  sqlite.restoreFromBackup(BACKUP_DB_PATH);
  res.json({ message: "SQLite database restored" });
});

module.exports = {
  exportBackup,
  importBackup,
  backupDatabase,
  restoreDatabase,
};
