const sqlite = require("../sqlite");
const { query } = require("../config/db");
const { queryForStore } = require("../services/storeDatabase");

/* =====================================================
   ONLINE CHECK
===================================================== */
async function isOnline() {
  try {
    await query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

/* =====================================================
   EXPONENTIAL BACKOFF
===================================================== */
function backoff(retryCount) {
  return Math.min(2 ** retryCount * 1000, 30000);
}

/* =====================================================
   SQLITE SCHEMA HEALER
===================================================== */
async function ensureColumn(table, column, type = "TEXT") {
  const cols = await sqlite.all(`PRAGMA table_info(${table})`);
  const names = cols.map(c => c.name);

  if (!names.includes(column)) {
    console.warn(`🛠 Auto-healing: ${table}.${column}`);
    await sqlite.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

function healLocalItemsSchema() {
  ensureColumn("local_items", "syncStatus", "TEXT DEFAULT 'pending'");
  ensureColumn("local_items", "retry_count", "INTEGER DEFAULT 0");
  ensureColumn("local_items", "version", "INTEGER DEFAULT 1");
  ensureColumn("local_items", "deleted", "INTEGER DEFAULT 0");
  ensureColumn("local_items", "last_synced_at", "TEXT");
}

/* =====================================================
   SAFE SQLITE QUERY WRAPPER
===================================================== */
async function safeSelectPendingItems() {
  try {
    return await sqlite.all(`
      SELECT *
      FROM local_items
      WHERE syncStatus = 'pending'
        AND COALESCE(retry_count, 0) < 5
      ORDER BY updatedAt ASC
    `);
  } catch (err) {
    if (err.message.includes("no such column")) {
      console.warn("⚠️ Schema mismatch detected. Healing...");
      healLocalItemsSchema();
      return [];
    }
    throw err;
  }
}

/* =====================================================
   MAIN SYNC WORKER
===================================================== */
async function syncPendingItems() {
  if (!(await isOnline())) return;

  const pendingItems = await safeSelectPendingItems();

  for (const item of pendingItems) {
    try {
      const result = await syncSingleItem(item);
      if (result?.conflict) continue;

      sqlite.run(`
        UPDATE local_items
        SET syncStatus = 'synced',
            retry_count = 0,
            last_synced_at = CURRENT_TIMESTAMP
        WHERE id = ?
          AND adminId = ?
          AND storeId = ?
      `, [item.id, item.adminId, item.storeId]);

    } catch (err) {
      console.error("❌ Sync failed for item:", item.sku, err.message);

      try {
        sqlite.run(`
          UPDATE local_items
          SET retry_count = COALESCE(retry_count, 0) + 1
          WHERE id = ? AND adminId = ? AND storeId = ?
        `, [item.id, item.adminId, item.storeId]);
      } catch {
        // Heal & continue
        healLocalItemsSchema();
      }

      await new Promise(r => setTimeout(r, backoff(item.retry_count || 0)));
    }
  }
}

/* =====================================================
   SYNC ONE ITEM (CREATE / UPDATE / DELETE)
===================================================== */
async function syncSingleItem(item) {
  /* ============================
     CREATE
  ============================ */
  if (!item.postgres_id && !item.deleted) {
    const { rows } = await queryForStore(item.adminId, item.storeId,
  `
  INSERT INTO items (
    sku, barcode, name, category, unit, stock_unit, selling_unit,
    units_per_package, package_unit, min_sale_qty, sale_step,
    wholesale_price, retail_price, cost_price,
    quantity, low_stock_threshold, batch_number, expiry_date,
    storage_location, supplier, admin_id, store_id, created_by,
    version, last_device_id
  ) VALUES (
    $1,$2,$3,$4,$5,$6,$7,
    $8,$9,$10,$11,$12,$13,$14,
    $15,$16,$17,$18,$19,$20,$21,$22,$23,
    1,$24
  )
  RETURNING id, version
  `,
  [
    item.sku,
    item.barcode || item.sku,
    item.name,
    item.category,
    item.stock_unit || "pcs",
    item.stock_unit || "pcs",
    item.selling_unit || item.stock_unit || "pcs",
    Number(item.units_per_package || 1),
    item.package_unit || null,
    Number(item.min_sale_qty || 1),
    Number(item.sale_step || 1),
    Number(item.wholesale_price || 0),
    Number(item.retail_price || 0),
    Number(item.cost_price || 0),
    item.quantity,
    Number(item.low_stock_threshold || 5),
    item.batch_number || null,
    item.expiry_date || null,
    item.storage_location || null,
    JSON.stringify(item.supplier ? { name: item.supplier } : {}),
    item.adminId,
    item.storeId,
    item.adminId,
    item.device_id || null
  ]
);

    sqlite.run(`
      UPDATE local_items
      SET postgres_id = ?, version = ?
      WHERE id = ? AND adminId = ? AND storeId = ?
    `, [rows[0].id, rows[0].version, item.id, item.adminId, item.storeId]);

    return;
  }

  /* ============================
     DELETE
  ============================ */
  if (item.deleted) {
    await queryForStore(item.adminId, item.storeId,
      `
      UPDATE items
      SET deleted = true,
          version = version + 1,
          last_device_id = $1
      WHERE id = $2
        AND admin_id = $3
        AND store_id = $4
      `,
      [item.device_id || null, item.postgres_id, item.adminId, item.storeId]
    );

    sqlite.run(`DELETE FROM local_items WHERE id = ? AND adminId = ? AND storeId = ?`,
      [item.id, item.adminId, item.storeId]);
    return;
  }

  /* ============================
     CONFLICT CHECK
  ============================ */
  const { rows } = await queryForStore(item.adminId, item.storeId,
    `SELECT version FROM items
     WHERE id = $1 AND admin_id = $2 AND store_id = $3`,
    [item.postgres_id, item.adminId, item.storeId]
  );

  if (!rows.length) {
    throw new Error("Remote item missing");
  }

  if (rows[0].version > item.version) {
    sqlite.run(`
      UPDATE local_items
      SET syncStatus = 'conflict'
      WHERE id = ? AND adminId = ? AND storeId = ?
    `, [item.id, item.adminId, item.storeId]);
    return { conflict: true };
  }

  /* ============================
     SAFE UPDATE
  ============================ */
  const result = await queryForStore(item.adminId, item.storeId,
    `
    UPDATE items
    SET quantity = $1,
        wholesale_price = $2,
        retail_price = $3,
        cost_price = $4,
        sku = $5,
        barcode = $6,
        name = $7,
        category = $8,
        stock_unit = $9,
        selling_unit = $10,
        unit = $9,
        units_per_package = $11,
        package_unit = $12,
        min_sale_qty = $13,
        sale_step = $14,
        low_stock_threshold = $15,
        batch_number = $16,
        expiry_date = $17,
        storage_location = $18,
        supplier = $19::jsonb,
        version = version + 1,
        updated_at = now(),
        last_device_id = $20
    WHERE id = $21
      AND version = $22
      AND admin_id = $23
      AND store_id = $24
    RETURNING version
    `,
    [
      item.quantity,
      Number(item.wholesale_price || 0),
      Number(item.retail_price || 0),
      Number(item.cost_price || 0),
      item.sku,
      item.barcode || item.sku,
      item.name,
      item.category || "general",
      item.stock_unit || "pcs",
      item.selling_unit || item.stock_unit || "pcs",
      Number(item.units_per_package || 1),
      item.package_unit || null,
      Number(item.min_sale_qty || 1),
      Number(item.sale_step || 1),
      Number(item.low_stock_threshold || 5),
      item.batch_number || null,
      item.expiry_date || null,
      item.storage_location || null,
      JSON.stringify(item.supplier ? { name: item.supplier } : {}),
      item.device_id || null,
      item.postgres_id,
      item.version,
      item.adminId,
      item.storeId
    ]
  );

  if (!result.rowCount) {
    throw new Error("Optimistic lock failed");
  }

  sqlite.run(`
    UPDATE local_items
    SET version = ?
    WHERE id = ? AND adminId = ? AND storeId = ?
  `, [result.rows[0].version, item.id, item.adminId, item.storeId]);
}

/* =====================================================
   AUTO-RUN TRIGGERS
===================================================== */
function startSyncWorker() {
  syncPendingItems();
  setInterval(syncPendingItems, 15000);
}

module.exports = {
  syncPendingItems,
  syncSingleItem,
  startSyncWorker
};
