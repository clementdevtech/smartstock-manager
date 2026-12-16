const asyncHandler = require("express-async-handler");
const crypto = require("crypto");
const { query } = require("../config/db");
const { queryForStore } = require("../services/storeDatabase");
const sqlite = require("../sqlite");
const sendEmail = require("../utils/email");
const csv = require("csv-parser");
const fs = require("fs");
const { pipeline } = require("stream/promises");

const BATCH_SIZE = 500;

/* =====================================================
   HELPERS
===================================================== */

const getTenant = (req) => ({
  adminId: req.user.adminId || req.user.id,
  storeId: req.user.storeId,
});

const isOnline = async () => {
  try {
    await query("SELECT 1");
    return true;
  } catch {
    return false;
  }
};

/* =====================================================
   🔔 NOTIFICATIONS
===================================================== */

const createNotification = async ({
  adminId,
  storeId,
  title,
  message,
  type = "info",
}) => {
  try {
    await sqlite.run(
      `INSERT INTO notifications 
       (adminId, storeId, title, message, type)
       VALUES (?, ?, ?, ?, ?)`,
      [adminId, storeId, title, message, type]
    );
  } catch (err) {
    console.error("Notification error:", err);
  }
};

/* =====================================================
   LOW STOCK ALERT
===================================================== */

const sendLowStockAlert = async (item, adminId, storeId) => {
  const threshold =
    item.lowstockthreshold || item.low_stock_threshold || 5;

  if (Number(item.quantity) > Number(threshold)) return;

  await createNotification({
    adminId,
    storeId,
    title: "Low Stock Alert",
    message: `${item.name} is running low (${item.quantity})`,
    type: "warning",
  });

  try {
    const user = await sqlite.get(
      `SELECT email FROM local_users 
       WHERE adminId = ? LIMIT 1`,
      [adminId]
    );

    if (!user?.email) return;

    const html = `
      <h2>⚠️ Low Stock Alert</h2>
      <ul>
        <li><strong>Name:</strong> ${item.name}</li>
        <li><strong>SKU:</strong> ${item.sku}</li>
        <li><strong>Quantity:</strong> ${item.quantity}</li>
      </ul>
      <small>SmartStock POS</small>
    `;

    await sendEmail(user.email, `Low Stock: ${item.name}`, html);
  } catch (err) {
    console.error("Low stock email error", err);
  }
};

/* =====================================================
   GET ITEMS
===================================================== */

const getItems = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  const localItems = await sqlite.all(
    `SELECT * FROM local_items
     WHERE adminId = ? 
     AND storeId = ? 
     AND deleted = 0
     ORDER BY updatedAt DESC`,
    [adminId, storeId]
  );

  if (!(await isOnline())) {
    return res.json(localItems);
  }

  const { rows } = await queryForStore(adminId, storeId,
    `SELECT * FROM items
     WHERE admin_id = $1
     AND store_id = $2
     AND COALESCE(deleted, false) = false
     ORDER BY updated_at DESC`,
    [adminId, storeId]
  );

  for (const remote of rows) {
    const cached = sqlite.get(
      `SELECT id, syncStatus FROM local_items WHERE postgres_id = ? AND adminId = ? AND storeId = ?`,
      [String(remote.id), adminId, storeId]
    );
    if (cached) {
      if (cached.syncStatus === "synced") {
        sqlite.run(
          `UPDATE local_items SET sku = ?, barcode = ?, name = ?, category = ?,
            cost_price = ?, wholesale_price = ?, retail_price = ?, quantity = ?,
            low_stock_threshold = ?, stock_unit = ?, selling_unit = ?,
            units_per_package = ?, package_unit = ?, min_sale_qty = ?, sale_step = ?,
            batch_number = ?, expiry_date = ?, storage_location = ?,
            supplier = ?,
            updatedAt = CURRENT_TIMESTAMP
           WHERE id = ? AND adminId = ? AND storeId = ? AND syncStatus = 'synced'`,
          [remote.sku, remote.barcode || null, remote.name, remote.category || "other",
            Number(remote.cost_price ?? remote.wholesale_price ?? 0),
            Number(remote.wholesale_price || 0), Number(remote.retail_price || 0),
            Number(remote.quantity || 0), Number(remote.low_stock_threshold || 5),
            remote.stock_unit || remote.unit || "pcs", remote.selling_unit || remote.unit || "pcs",
            Number(remote.units_per_package || 1), remote.package_unit || null,
            Number(remote.min_sale_qty || 1), Number(remote.sale_step || 1),
            remote.batch_number || null, remote.expiry_date || null,
            remote.storage_location || null,
            typeof remote.supplier === "string" ? remote.supplier : JSON.stringify(remote.supplier || {}),
            cached.id, adminId, storeId]
        );
      }
      continue;
    }

    sqlite.run(
      `INSERT INTO local_items (
        postgres_id, sku, barcode, name, category, cost_price,
        wholesale_price, retail_price, quantity, low_stock_threshold,
        stock_unit, selling_unit, units_per_package, package_unit,
        min_sale_qty, sale_step, batch_number, expiry_date, storage_location,
        supplier, adminId, storeId, syncStatus
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(remote.id), remote.sku, remote.barcode || null, remote.name,
        remote.category || "other", Number(remote.cost_price ?? remote.wholesale_price ?? 0),
        Number(remote.wholesale_price || 0), Number(remote.retail_price || 0),
        Number(remote.quantity || 0), Number(remote.low_stock_threshold || 5),
        remote.stock_unit || remote.unit || "pcs", remote.selling_unit || remote.unit || "pcs",
        Number(remote.units_per_package || 1), remote.package_unit || null,
        Number(remote.min_sale_qty || 1), Number(remote.sale_step || 1),
        remote.batch_number || null, remote.expiry_date || null,
        remote.storage_location || null,
        typeof remote.supplier === "string" ? remote.supplier : JSON.stringify(remote.supplier || {}),
        adminId, storeId, "synced",
      ]
    );
  }

  const localByRemoteId = new Map(
    localItems
      .filter((item) => item.postgres_id && item.syncStatus !== "synced")
      .map((item) => [String(item.postgres_id), item])
  );
  const remoteIds = new Set(rows.map((item) => String(item.id)));
  const merged = rows.map((remote) => {
    const local = localByRemoteId.get(String(remote.id));
    if (!local) return remote;
    return {
      ...remote,
      quantity: Number(local.quantity),
      cost_price: Number(local.cost_price || 0),
      retail_price: Number(local.retail_price || 0),
      wholesale_price: Number(local.wholesale_price || 0),
      units_per_package: Number(local.units_per_package || 1),
      package_unit: local.package_unit || null,
      min_sale_qty: Number(local.min_sale_qty || 1),
      sale_step: Number(local.sale_step || 1),
      batch_number: local.batch_number || null,
      expiry_date: local.expiry_date || null,
      storage_location: local.storage_location || null,
      supplier: local.supplier || "",
      syncStatus: local.syncStatus,
    };
  });
  for (const local of localItems) {
    if (!local.postgres_id && !remoteIds.has(String(local.id))) merged.push(local);
  }

  res.json(merged);
});

/* =====================================================
   GET ITEM BY ID
===================================================== */

const getItemById = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  const item = await sqlite.get(
    `SELECT * FROM local_items
     WHERE (CAST(id AS TEXT) = ? OR postgres_id = ?)
     AND adminId = ?
     AND storeId = ?`,
    [String(req.params.id), String(req.params.id), adminId, storeId]
  );

  if (!item) return res.status(404).json({ message: "Item not found" });
  res.json(item);
});

/* =====================================================
   GET BY BARCODE
===================================================== */

const getItemByBarcode = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  const item = await sqlite.get(
    `SELECT * FROM local_items
     WHERE (barcode = ? OR sku = ?)
     AND adminId = ?
     AND storeId = ?`,
    [req.params.sku, req.params.sku, adminId, storeId]
  );

  if (!item) return res.status(404).json({ message: "Item not found" });
  res.json(item);
});

/* =====================================================
   CREATE ITEM
===================================================== */

const normalizeUnit = (unit) => {
  const value = String(unit || "pcs").trim().toLowerCase();
  const aliases = { piece: "pcs", pieces: "pcs", litre: "liter" };
  return aliases[value] || value || "pcs";
};

function validateItemInput(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { error: "Provide valid item details" };
  }
  const name = String(data.name || "").trim();
  const sku = String(data.sku || "").trim();
  if (!name) return { error: "Item name is required" };
  if (!sku) return { error: "SKU or barcode is required" };

  const values = {
    costPrice: Number(data.costPrice ?? data.cost_price ?? 0),
    wholesalePrice: Number(data.wholesalePrice ?? data.wholesale_price ?? 0),
    retailPrice: Number(data.retailPrice ?? data.retail_price ?? 0),
    quantity: Number(data.quantity ?? 0),
    lowStockThreshold: Number(data.lowStockThreshold ?? data.low_stock_threshold ?? 5),
    unitsPerPackage: Number(data.unitsPerPackage ?? data.units_per_package ?? 1),
    minSaleQty: Number(data.minSaleQty ?? data.min_sale_qty ?? 1),
    saleStep: Number(data.saleStep ?? data.sale_step ?? 1),
  };
  if (Object.values(values).some((value) => !Number.isFinite(value))) {
    return { error: "Enter valid numeric values for item prices and quantities" };
  }
  if (values.costPrice < 0 || values.wholesalePrice < 0 || values.retailPrice < 0) {
    return { error: "Item prices cannot be negative" };
  }
  if (values.quantity < 0 || values.lowStockThreshold < 0) {
    return { error: "Stock and low-stock threshold cannot be negative" };
  }
  if (values.unitsPerPackage <= 0 || values.minSaleQty <= 0 || values.saleStep <= 0) {
    return { error: "Package size, minimum sale quantity, and sale step must be greater than zero" };
  }

  return {
    data: {
      ...data,
      ...values,
      name,
      sku,
      barcode: String(data.barcode || sku).trim(),
      category: String(data.category || "general").trim(),
      stockUnit: normalizeUnit(data.stockUnit || data.stock_unit),
      sellingUnit: normalizeUnit(data.sellingUnit || data.selling_unit),
      packageUnit: String(data.packageUnit || data.package_unit || "").trim() || null,
      batchNumber: String(data.batchNumber || data.batch_number || "").trim() || null,
      expiryDate: String(data.expiryDate || data.expiry_date || "").trim() || null,
      storageLocation: String(data.storageLocation || data.storage_location || "").trim() || null,
      supplier: String(data.supplier || "").trim(),
    },
  };
}

function findDuplicateSku(adminId, storeId, sku, excludedId = null) {
  return sqlite.get(
    `SELECT id
     FROM local_items
     WHERE adminId = ? AND storeId = ? AND deleted = 0
       AND UPPER(TRIM(sku)) = UPPER(TRIM(?))
       AND (? IS NULL OR id != ?)`,
    [adminId, storeId, sku, excludedId, excludedId],
  );
}

const createItem = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const parsed = validateItemInput(req.body);
  if (parsed.error) return res.status(400).json({ message: parsed.error });
  const { data } = parsed;
  const duplicate = findDuplicateSku(adminId, storeId, data.sku);
  if (duplicate) return res.status(409).json({ message: "This SKU or barcode already exists in this store" });

  const result = await sqlite.run(
    `INSERT INTO local_items (
      sku, barcode, name, category,
      cost_price, wholesale_price, retail_price,
      quantity, low_stock_threshold,
      stock_unit, selling_unit, units_per_package, package_unit,
      min_sale_qty, sale_step, batch_number, expiry_date, storage_location, supplier,
      adminId, storeId, syncStatus
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    [
      data.sku,
      data.barcode,
      data.name,
      data.category,
      data.costPrice,
      data.wholesalePrice,
      data.retailPrice,
      data.quantity,
      data.lowStockThreshold,
      normalizeUnit(data.stockUnit),
      normalizeUnit(data.sellingUnit),
      data.unitsPerPackage,
      data.packageUnit,
      data.minSaleQty,
      data.saleStep,
      data.batchNumber,
      data.expiryDate,
      data.storageLocation,
      data.supplier,
      adminId,
      storeId,
    ]
  );

  const item = await sqlite.get(
    `SELECT * FROM local_items WHERE id = ? AND adminId = ? AND storeId = ?`,
    [result.lastInsertRowid, adminId, storeId],
  );
  await sendLowStockAlert(item, adminId, storeId);
  res.status(201).json(item);
});

/* =====================================================
   UPDATE ITEM
===================================================== */

const updateItem = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const parsed = validateItemInput(req.body);
  if (parsed.error) return res.status(400).json({ message: parsed.error });
  const { data } = parsed;
  const itemId = String(req.params.id);
  const existing = await sqlite.get(
    `SELECT id, postgres_id FROM local_items
     WHERE (CAST(id AS TEXT) = ? OR postgres_id = ?)
       AND adminId = ? AND storeId = ? AND deleted = 0
     ORDER BY CASE WHEN CAST(id AS TEXT) = ? THEN 0 ELSE 1 END
     LIMIT 1`,
    [itemId, itemId, adminId, storeId, itemId],
  );
  if (!existing) return res.status(404).json({ message: "Item not found" });

  const duplicate = findDuplicateSku(adminId, storeId, data.sku, existing.id);
  if (duplicate) return res.status(409).json({ message: "This SKU or barcode already exists in this store" });

  const result = await sqlite.run(
    `UPDATE local_items
     SET sku = ?, barcode = ?, name = ?, category = ?,
         quantity = ?, retail_price = ?, wholesale_price = ?, cost_price = ?,
         low_stock_threshold = ?, stock_unit = ?, selling_unit = ?,
         units_per_package = ?, package_unit = ?, min_sale_qty = ?, sale_step = ?,
         batch_number = ?, expiry_date = ?, storage_location = ?, supplier = ?,
         version = COALESCE(version, 1) + 1,
         updatedAt = CURRENT_TIMESTAMP,
         syncStatus = 'pending'
     WHERE id = ? AND adminId = ? AND storeId = ? AND deleted = 0`,
    [
      data.sku,
      data.barcode,
      data.name,
      data.category,
      data.quantity,
      data.retailPrice,
      data.wholesalePrice,
      data.costPrice,
      data.lowStockThreshold,
      data.stockUnit,
      data.sellingUnit,
      data.unitsPerPackage,
      data.packageUnit,
      data.minSaleQty,
      data.saleStep,
      data.batchNumber,
      data.expiryDate,
      data.storageLocation,
      data.supplier,
      existing.id,
      adminId,
      storeId,
    ]
  );

  if (!result.changes) return res.status(404).json({ message: "Item not found" });
  const item = await sqlite.get(
    `SELECT * FROM local_items WHERE id = ? AND adminId = ? AND storeId = ?`,
    [existing.id, adminId, storeId],
  );
  await sendLowStockAlert(item, adminId, storeId);
  res.json(item);
});

/* =====================================================
   DELETE ITEM
===================================================== */

const deleteItem = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const itemId = String(req.params.id);
  const existing = await sqlite.get(
    `SELECT id, postgres_id FROM local_items
     WHERE (CAST(id AS TEXT) = ? OR postgres_id = ?)
       AND adminId = ? AND storeId = ? AND deleted = 0
     ORDER BY CASE WHEN CAST(id AS TEXT) = ? THEN 0 ELSE 1 END
     LIMIT 1`,
    [itemId, itemId, adminId, storeId, itemId],
  );
  if (!existing) return res.status(404).json({ message: "Item not found" });

  if (!existing.postgres_id) {
    await sqlite.run(
      `DELETE FROM local_items WHERE id = ? AND adminId = ? AND storeId = ?`,
      [existing.id, adminId, storeId],
    );
    return res.json({ success: true, id: existing.id });
  }

  const result = await sqlite.run(
    `UPDATE local_items
     SET deleted = 1,
         syncStatus = 'pending',
         updatedAt = CURRENT_TIMESTAMP
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [existing.id, adminId, storeId],
  );

  if (!result.changes) return res.status(404).json({ message: "Item not found" });
  res.json({ success: true, id: existing.id });
});

/* =====================================================
   STOCK MOVEMENT
===================================================== */

const createStockMovement = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const { itemId, movementType } = req.body;
  const amount = Number(req.body.quantity);
  const movementId = req.body.movementId || crypto.randomUUID();
  const allowedTypes = ["receive", "adjustment", "count", "damage", "return"];

  if (!itemId || !allowedTypes.includes(movementType) || !Number.isFinite(amount) ||
      (movementType === "count" ? amount < 0 : movementType === "adjustment" ? amount === 0 : amount <= 0)) {
    res.status(400);
    throw new Error("Provide an item, a valid movement type, and a positive quantity");
  }
  if (!/^[0-9a-f-]{36}$/i.test(movementId)) {
    res.status(400);
    throw new Error("Movement ID must be a UUID");
  }

  const existing = sqlite.get(
    `SELECT * FROM stock_movements WHERE movementId = ? AND adminId = ? AND storeId = ?`,
    [movementId, adminId, storeId]
  );
  if (existing) return res.json({ success: true, movementId, replayed: true });

  let item = sqlite.get(
    `SELECT * FROM local_items
     WHERE (CAST(id AS TEXT) = ? OR postgres_id = ? OR sku = ?)
       AND adminId = ? AND storeId = ? AND deleted = 0 LIMIT 1`,
    [String(itemId), String(itemId), String(itemId), adminId, storeId]
  );

  if (!item && await isOnline()) {
    const remote = await queryForStore(adminId, storeId,
      `SELECT id, sku, name, retail_price, wholesale_price, quantity, unit
       FROM items WHERE id::text = $1 AND admin_id::text = $2 AND store_id::text = $3
         AND COALESCE(deleted, false) = false LIMIT 1`,
      [String(itemId), String(adminId), String(storeId)]
    );
    if (remote.rows.length) {
      const row = remote.rows[0];
      sqlite.run(
        `INSERT INTO local_items (postgres_id, sku, name, retail_price, wholesale_price,
          cost_price, quantity, stock_unit, adminId, storeId, syncStatus)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')`,
        [String(row.id), row.sku, row.name, Number(row.retail_price || 0),
          Number(row.wholesale_price || 0), Number(row.wholesale_price || 0),
          Number(row.quantity || 0), row.unit || "pcs", adminId, storeId]
      );
      item = sqlite.get(
        `SELECT * FROM local_items WHERE postgres_id = ? AND adminId = ? AND storeId = ?`,
        [String(row.id), adminId, storeId]
      );
    }
  }

  if (!item) {
    res.status(404);
    throw new Error("Item not found in this store");
  }

  const delta = movementType === "damage"
    ? -amount
    : movementType === "count"
      ? null
      : amount;
  const unitCost = req.body.unitCost == null ? null : Number(req.body.unitCost);
  if (movementType === "receive" && unitCost != null && (!Number.isFinite(unitCost) || unitCost < 0)) {
    res.status(400);
    throw new Error("Unit cost must be zero or greater");
  }

  sqlite.transaction(() => {
    const duplicate = sqlite.get(
      `SELECT id FROM stock_movements WHERE movementId = ?`, [movementId]
    );
    if (duplicate) return;

    const oldQuantity = Number(item.quantity);
    const newQuantity = movementType === "count"
      ? amount
      : oldQuantity + delta;
    if (newQuantity < 0) {
      res.status(409);
      throw new Error("Stock adjustment cannot make inventory negative");
    }

    let newCost = Number(item.cost_price || item.wholesale_price || 0);
    if (movementType === "receive" && unitCost != null && newQuantity > 0) {
      newCost = (oldQuantity * newCost + amount * unitCost) / newQuantity;
    }

    const changed = sqlite.run(
      `UPDATE local_items SET quantity = ?, cost_price = ?, updatedAt = CURRENT_TIMESTAMP,
        syncStatus = 'pending' WHERE id = ? AND adminId = ? AND storeId = ?`,
      [newQuantity, newCost, item.id, adminId, storeId]
    );
    if (changed.changes !== 1) throw new Error("Inventory changed; reload and retry");

    const movementQuantity = movementType === "count"
      ? newQuantity - oldQuantity
      : delta;
    sqlite.run(
      `INSERT INTO stock_movements (movementId, itemId, movementType, quantity,
        unitCost, supplierName, adminId, storeId, createdBy, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [movementId, item.id, movementType, movementQuantity, unitCost,
        req.body.supplierName || null, adminId, storeId, req.user.id,
        req.body.notes || null]
    );
  });

  const finalQuantity = await sqlite.get(
    `SELECT quantity FROM local_items WHERE id = ? AND adminId = ? AND storeId = ?`,
    [item.id, adminId, storeId],
  );
  res.status(201).json({
    success: true,
    movementId,
    quantity: Number(finalQuantity?.quantity ?? item.quantity),
  });
});

const getStockMovements = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const movements = sqlite.all(
    `SELECT movementId, itemId, movementType, quantity, unitCost,
        supplierName, createdBy, referenceId, notes, createdAt
     FROM stock_movements
     WHERE adminId = ? AND storeId = ?
     ORDER BY createdAt DESC LIMIT 500`,
    [adminId, storeId]
  );
  res.json(movements);
});

/* =====================================================
   CSV IMPORT
===================================================== */

const importItemsFromCSV = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  const results = [];

  await pipeline(
    fs.createReadStream(req.file.path),
    csv(),
    async function* (source) {
      for await (const row of source) {
        results.push(row);

        if (results.length >= BATCH_SIZE) {
          yield results.splice(0, results.length);
        }
      }

      if (results.length) {
        yield results;
      }
    },
    async function (source) {
      for await (const batch of source) {
        for (const item of batch) {
          await sqlite.run(
            `INSERT INTO local_items 
            (name, sku, quantity, adminId, storeId)
            VALUES (?, ?, ?, ?, ?)`,
            [
              item.name,
              item.sku,
              item.quantity || 0,
              adminId,
              storeId,
            ]
          );
        }
      }
    }
  );

  res.json({ message: "Import complete" });
});

/* =====================================================
   ERP SYNC
===================================================== */

const erpSync = asyncHandler(async (req, res) => {
  res.json({ message: "ERP Sync started" });
});

/* =====================================================
   EDI 850
===================================================== */

const processEdi850 = asyncHandler(async (req, res) => {
  res.json({ message: "EDI 850 processed" });
});

/* =====================================================
   WEEKLY BEST ITEMS
===================================================== */

const getWeeklyBestItems = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  if (!(await isOnline())) return res.json([]);

  const { rows } = await queryForStore(
    adminId,
    storeId,
    `
    SELECT product->>'name' AS name,
           SUM(COALESCE(NULLIF(product->>'quantity', '')::numeric, 0)) AS total
    FROM smartstock_sales s
    CROSS JOIN LATERAL jsonb_array_elements(s.items) AS product
    WHERE s.sale_date > now() - interval '7 days'
      AND s.admin_id = $1
      AND s.store_id = $2
      AND s.voided = false
    GROUP BY product->>'name'
    ORDER BY total DESC
    LIMIT 10
    `,
    [adminId, storeId]
  );

  res.json(rows);
});

/* =====================================================
   EXPORTS
===================================================== */

module.exports = {
  getItems,
  getItemById,
  getItemByBarcode,
  createItem,
  updateItem,
  deleteItem,
  createStockMovement,
  getStockMovements,
  importItemsFromCSV,
  erpSync,
  processEdi850,
  getWeeklyBestItems,
};