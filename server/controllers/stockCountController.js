"use strict";

const asyncHandler = require("express-async-handler");
const { randomUUID } = require("node:crypto");
const { withStoreTransaction, queryForStore } = require("../services/storeDatabase");
const sqlite = require("../sqlite");

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const QUANTITY_PATTERN = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,4})?$/;
const MAX_ITEMS_PER_SESSION = 10000;

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function requireOwner(req, res) {
  if (String(req.user?.role || "").toLowerCase() !== "admin") {
    res.status(403).json({ message: "Only the store owner can manage stock counts" });
    return null;
  }
  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId;
  if (!adminId || !storeId) {
    res.status(400).json({ message: "A store is required to manage stock counts" });
    return null;
  }
  return {
    adminId: String(adminId),
    storeId: String(storeId),
    userId: String(req.user.id || req.user.adminId),
  };
}

function validDate(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function scaledQuantity(value) {
  const [whole, fraction = ""] = String(value).split(".");
  return BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0"));
}

function normalizeCountedQuantity(value) {
  if (value === null || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number") {
    throw httpError("Enter a valid physical quantity or leave it blank while saving a draft");
  }
  const normalized = String(value);
  if (!QUANTITY_PATTERN.test(normalized)) {
    throw httpError("Physical quantities must be non-negative with up to four decimal places");
  }
  return normalized;
}

async function assertNoPendingDesktopInventory(tenant) {
  if (process.env.ELECTRON_RUN !== "true") return;
  const pending = sqlite.get(
    `SELECT COUNT(*) AS count
     FROM local_items
     WHERE adminId = ? AND storeId = ? AND COALESCE(syncStatus, 'pending') <> 'synced'`,
    [tenant.adminId, tenant.storeId],
  );
  if (Number(pending?.count || 0) > 0) {
    throw httpError(
      "Sync or resolve pending inventory changes before starting or approving a stock count.",
      409,
    );
  }
}

async function loadSession(client, tenant, sessionId, { lock = false } = {}) {
  const result = await client.query(
    `SELECT id, count_date, status, item_count, created_by, submitted_by,
            submitted_at, approved_by, approved_at, rejected_by, rejected_at,
            decision_note, created_at, updated_at
     FROM smartstock_stock_count_sessions
     WHERE id = $1 AND admin_id = $2 AND store_id = $3
     ${lock ? "FOR UPDATE" : ""}`,
    [sessionId, tenant.adminId, tenant.storeId],
  );
  return result.rows[0] || null;
}

async function loadEntries(client, tenant, sessionId, { lock = false } = {}) {
  const result = await client.query(
    `SELECT id, item_id, sku, item_name, stock_unit, system_quantity,
            counted_quantity, notes, counted_by, counted_at,
            CASE WHEN counted_quantity IS NULL THEN NULL
                 ELSE counted_quantity - system_quantity END AS variance
     FROM smartstock_stock_count_entries
     WHERE session_id = $1 AND admin_id = $2 AND store_id = $3
     ORDER BY sku, item_name
     ${lock ? "FOR UPDATE" : ""}`,
    [sessionId, tenant.adminId, tenant.storeId],
  );
  return result.rows;
}

function mapSession(session, entries = []) {
  const countedItems = entries.filter((entry) => entry.counted_quantity !== null).length;
  return {
    ...session,
    countDate: session.count_date,
    itemCount: Number(session.item_count),
    countedItems,
    entries: entries.map((entry) => ({
      ...entry,
      itemId: entry.item_id,
      itemName: entry.item_name,
      stockUnit: entry.stock_unit,
      systemQuantity: entry.system_quantity,
      countedQuantity: entry.counted_quantity,
    })),
  };
}

function sessionIdFromRequest(req) {
  const value = String(req.params.sessionId || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw httpError("Provide a valid stock-count session ID");
  }
  return value;
}

const listStockCounts = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const result = await queryForStore(
    tenant.adminId,
    tenant.storeId,
    `SELECT s.id, s.count_date, s.status, s.item_count, s.created_by,
            s.submitted_at, s.approved_by, s.approved_at, s.decision_note, s.created_at,
            COUNT(e.id) FILTER (WHERE e.counted_quantity IS NOT NULL)::int AS counted_items
     FROM smartstock_stock_count_sessions s
     LEFT JOIN smartstock_stock_count_entries e
       ON e.session_id = s.id AND e.admin_id = s.admin_id AND e.store_id = s.store_id
     WHERE s.admin_id = $1 AND s.store_id = $2
     GROUP BY s.id
     ORDER BY s.created_at DESC
     LIMIT 50`,
    [tenant.adminId, tenant.storeId],
  );
  res.json(result.rows.map((session) => ({
    ...session,
    countDate: session.count_date,
    itemCount: Number(session.item_count),
    countedItems: Number(session.counted_items),
  })));
});

const getStockCount = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const sessionId = sessionIdFromRequest(req);
  const session = await queryForStore(
    tenant.adminId,
    tenant.storeId,
    `SELECT id, count_date, status, item_count, created_by, submitted_by,
            submitted_at, approved_by, approved_at, rejected_by, rejected_at,
            decision_note, created_at, updated_at
     FROM smartstock_stock_count_sessions
     WHERE id = $1 AND admin_id = $2 AND store_id = $3`,
    [sessionId, tenant.adminId, tenant.storeId],
  );
  if (!session.rows[0]) return res.status(404).json({ message: "Stock-count session not found" });
  const entries = await queryForStore(
    tenant.adminId,
    tenant.storeId,
    `SELECT id, item_id, sku, item_name, stock_unit, system_quantity,
            counted_quantity, notes, counted_by, counted_at,
            CASE WHEN counted_quantity IS NULL THEN NULL
                 ELSE counted_quantity - system_quantity END AS variance
     FROM smartstock_stock_count_entries
     WHERE session_id = $1 AND admin_id = $2 AND store_id = $3
     ORDER BY sku, item_name`,
    [sessionId, tenant.adminId, tenant.storeId],
  );
  res.json({ session: mapSession(session.rows[0], entries.rows) });
});

const createStockCount = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const countDate = req.body?.countDate;
  if (!validDate(countDate)) throw httpError("Enter a valid stock-count date");
  await assertNoPendingDesktopInventory(tenant);
  const sessionId = randomUUID();

  try {
    const session = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
      const active = await client.query(
        `SELECT id
         FROM smartstock_stock_count_sessions
         WHERE admin_id = $1 AND store_id = $2
           AND status IN ('draft', 'pending_approval')
         FOR UPDATE`,
        [tenant.adminId, tenant.storeId],
      );
      if (active.rows.length) throw httpError("Complete or cancel the active stock-count session first", 409);

      const inventory = await client.query(
        `SELECT id, sku, name, stock_unit, quantity
         FROM items
         WHERE admin_id = $1 AND store_id = $2 AND COALESCE(deleted, false) = false
         ORDER BY sku, id
         FOR SHARE`,
        [tenant.adminId, tenant.storeId],
      );
      if (!inventory.rows.length) throw httpError("There are no active inventory items to count", 409);
      if (inventory.rows.length > MAX_ITEMS_PER_SESSION) {
        throw httpError(`A stock count is limited to ${MAX_ITEMS_PER_SESSION} items; ask support to plan a staged count`, 413);
      }

      await client.query(
        `INSERT INTO smartstock_stock_count_sessions
          (id, admin_id, store_id, count_date, status, item_count, created_by)
         VALUES ($1, $2, $3, $4, 'draft', $5, $6)`,
        [sessionId, tenant.adminId, tenant.storeId, countDate, inventory.rows.length, tenant.userId],
      );
      await client.query(
        `INSERT INTO smartstock_stock_count_entries
          (id, session_id, admin_id, store_id, item_id, sku, item_name,
           stock_unit, system_quantity)
         SELECT gen_random_uuid(), $1, $2, $3, item.item_id, item.sku,
                item.item_name, item.stock_unit, item.system_quantity
         FROM jsonb_to_recordset($4::jsonb)
           AS item(item_id TEXT, sku TEXT, item_name TEXT,
                   stock_unit TEXT, system_quantity NUMERIC)`,
        [sessionId, tenant.adminId, tenant.storeId, JSON.stringify(inventory.rows.map((item) => ({
          item_id: String(item.id),
          sku: item.sku,
          item_name: item.name,
          stock_unit: item.stock_unit || "pcs",
          system_quantity: item.quantity,
        })))],
      );
      const result = await loadSession(client, tenant, sessionId);
      return result;
    });
    res.status(201).json({ session: mapSession(session) });
  } catch (error) {
    if (error.code === "23505" && error.constraint === "smartstock_stock_count_one_active_per_store_idx") {
      throw httpError("Complete or cancel the active stock-count session first", 409);
    }
    throw error;
  }
});

const saveStockCount = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const sessionId = sessionIdFromRequest(req);
  const incoming = req.body?.entries;
  if (!Array.isArray(incoming) || incoming.length > MAX_ITEMS_PER_SESSION) {
    throw httpError("Provide the physical counts for this session");
  }
  const normalized = incoming.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
        typeof entry.id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(entry.id) ||
        typeof entry.notes !== "string" || entry.notes.length > 1000) {
      throw httpError("Each stock-count entry needs a valid ID and a note of at most 1000 characters");
    }
    return {
      id: entry.id,
      countedQuantity: normalizeCountedQuantity(entry.countedQuantity),
      notes: entry.notes.trim(),
    };
  });
  if (new Set(normalized.map((entry) => entry.id)).size !== normalized.length) {
    throw httpError("A stock-count entry was submitted more than once");
  }

  const session = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    const locked = await loadSession(client, tenant, sessionId, { lock: true });
    if (!locked) throw httpError("Stock-count session not found", 404);
    if (locked.status !== "draft") throw httpError("Only a draft stock count can be edited", 409);
    const entries = await loadEntries(client, tenant, sessionId, { lock: true });
    if (entries.length !== Number(locked.item_count) || normalized.length !== entries.length) {
      throw httpError("The submitted entries do not match this stock-count snapshot", 400);
    }
    const entriesById = new Set(entries.map((entry) => entry.id));
    if (normalized.some((entry) => !entriesById.has(entry.id))) {
      throw httpError("A stock-count entry does not belong to this session", 404);
    }
    const updated = await client.query(
      `UPDATE smartstock_stock_count_entries AS target
       SET counted_quantity = incoming.counted_quantity,
           notes = incoming.notes,
           counted_by = CASE WHEN incoming.counted_quantity IS NULL THEN NULL ELSE $3 END,
           counted_at = CASE WHEN incoming.counted_quantity IS NULL THEN NULL ELSE NOW() END,
           updated_at = NOW()
       FROM jsonb_to_recordset($1::jsonb)
         AS incoming(id TEXT, counted_quantity NUMERIC, notes TEXT)
       WHERE target.id::text = incoming.id
         AND target.session_id = $2
         AND target.admin_id = $4 AND target.store_id = $5
       RETURNING target.id`,
      [JSON.stringify(normalized.map((entry) => ({
        id: entry.id,
        counted_quantity: entry.countedQuantity,
        notes: entry.notes,
      }))), sessionId, tenant.userId, tenant.adminId, tenant.storeId],
    );
    if (updated.rowCount !== entries.length) {
      throw httpError("The submitted entries do not match this stock-count snapshot", 409);
    }
    return loadSession(client, tenant, sessionId).then(async (saved) =>
      mapSession(saved, await loadEntries(client, tenant, sessionId))
    );
  });
  res.json({ session });
});

const submitStockCount = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const sessionId = sessionIdFromRequest(req);
  const result = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    const session = await loadSession(client, tenant, sessionId, { lock: true });
    if (!session) throw httpError("Stock-count session not found", 404);
    if (session.status !== "draft") throw httpError("Only a draft stock count can be submitted", 409);
    const entries = await loadEntries(client, tenant, sessionId, { lock: true });
    if (entries.length !== Number(session.item_count) ||
        entries.some((entry) => entry.counted_quantity === null)) {
      throw httpError("Count every item, including explicit zero quantities, before submission", 400);
    }
    const missingReasons = entries.filter((entry) =>
      scaledQuantity(entry.counted_quantity) !== scaledQuantity(entry.system_quantity) &&
      !entry.notes.trim()
    );
    if (missingReasons.length) {
      throw httpError("Add a reason for every stock variance before submission", 400);
    }
    const updated = await client.query(
      `UPDATE smartstock_stock_count_sessions
       SET status = 'pending_approval', submitted_by = $1,
           submitted_at = NOW(), updated_at = NOW()
       WHERE id = $2 AND admin_id = $3 AND store_id = $4 AND status = 'draft'
       RETURNING id, count_date, status, item_count, created_by, submitted_by,
                 submitted_at, created_at, updated_at`,
      [tenant.userId, sessionId, tenant.adminId, tenant.storeId],
    );
    return mapSession(updated.rows[0], entries);
  });
  res.json({ session: result });
});

const approveStockCount = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const sessionId = sessionIdFromRequest(req);
  await assertNoPendingDesktopInventory(tenant);
  const result = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    const session = await loadSession(client, tenant, sessionId, { lock: true });
    if (!session) throw httpError("Stock-count session not found", 404);
    if (session.status !== "pending_approval") throw httpError("Only a submitted stock count can be approved", 409);
    const entries = await loadEntries(client, tenant, sessionId, { lock: true });
    if (entries.length !== Number(session.item_count) ||
        entries.some((entry) => entry.counted_quantity === null)) {
      throw httpError("The submitted stock count is incomplete", 409);
    }

    await client.query("LOCK TABLE items IN SHARE ROW EXCLUSIVE MODE");
    const current = await client.query(
      `SELECT id, quantity
       FROM items
       WHERE admin_id = $1 AND store_id = $2 AND COALESCE(deleted, false) = false
       ORDER BY id
       FOR UPDATE`,
      [tenant.adminId, tenant.storeId],
    );
    const currentById = new Map(current.rows.map((item) => [String(item.id), item]));
    const snapshotIds = new Set(entries.map((entry) => String(entry.item_id)));
    const changedItems = entries.filter((entry) => {
      const item = currentById.get(String(entry.item_id));
      return !item ||
        scaledQuantity(item.quantity) !== scaledQuantity(entry.system_quantity);
    });
    const addedItems = current.rows.filter((item) => !snapshotIds.has(String(item.id)));
    if (changedItems.length || addedItems.length || current.rows.length !== entries.length) {
      throw httpError(
        "Inventory changed after this count began. Reject it, sync pending inventory, and start a fresh count.",
        409,
      );
    }

    const changedEntries = entries.filter((entry) =>
      scaledQuantity(entry.counted_quantity) !== scaledQuantity(entry.system_quantity)
    );
    if (changedEntries.length) {
      const updated = await client.query(
        `WITH requested AS (
           SELECT *
           FROM jsonb_to_recordset($1::jsonb)
             AS entry(item_id TEXT, system_quantity NUMERIC, counted_quantity NUMERIC)
         )
         UPDATE items AS item
         SET quantity = requested.counted_quantity,
             version = item.version + 1,
             updated_at = NOW()
         FROM requested
         WHERE item.id::text = requested.item_id
           AND item.admin_id = $2 AND item.store_id = $3
           AND COALESCE(item.deleted, false) = false
           AND item.quantity = requested.system_quantity
         RETURNING item.id`,
        [JSON.stringify(changedEntries.map((entry) => ({
          item_id: entry.item_id,
          system_quantity: entry.system_quantity,
          counted_quantity: entry.counted_quantity,
        }))), tenant.adminId, tenant.storeId],
      );
      if (updated.rowCount !== changedEntries.length) {
        throw httpError("Inventory changed during approval. No stock-count adjustments were applied.", 409);
      }
    }
    const approved = await client.query(
      `UPDATE smartstock_stock_count_sessions
       SET status = 'approved', approved_by = $1, approved_at = NOW(), updated_at = NOW()
       WHERE id = $2 AND admin_id = $3 AND store_id = $4 AND status = 'pending_approval'
       RETURNING id, count_date, status, item_count, created_by, submitted_by,
                 submitted_at, approved_by, approved_at, created_at, updated_at`,
      [tenant.userId, sessionId, tenant.adminId, tenant.storeId],
    );
    return mapSession(approved.rows[0], entries);
  });
  res.json({ session: result });
});

const rejectStockCount = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const sessionId = sessionIdFromRequest(req);
  const note = typeof req.body?.decisionNote === "string" ? req.body.decisionNote.trim() : "";
  if (!note || note.length > 1000) throw httpError("Provide a rejection reason of at most 1000 characters");
  const result = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    const session = await loadSession(client, tenant, sessionId, { lock: true });
    if (!session) throw httpError("Stock-count session not found", 404);
    if (session.status !== "pending_approval") throw httpError("Only a submitted stock count can be rejected", 409);
    const updated = await client.query(
      `UPDATE smartstock_stock_count_sessions
       SET status = 'rejected', rejected_by = $1, rejected_at = NOW(),
           decision_note = $2, updated_at = NOW()
       WHERE id = $3 AND admin_id = $4 AND store_id = $5 AND status = 'pending_approval'
       RETURNING id, count_date, status, item_count, created_by, submitted_by,
                 submitted_at, rejected_by, rejected_at, decision_note, created_at, updated_at`,
      [tenant.userId, note, sessionId, tenant.adminId, tenant.storeId],
    );
    return mapSession(updated.rows[0], await loadEntries(client, tenant, sessionId));
  });
  res.json({ session: result });
});

const cancelStockCount = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const sessionId = sessionIdFromRequest(req);
  const result = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    const session = await loadSession(client, tenant, sessionId, { lock: true });
    if (!session) throw httpError("Stock-count session not found", 404);
    if (session.status !== "draft") throw httpError("Only a draft stock count can be cancelled", 409);
    const updated = await client.query(
      `UPDATE smartstock_stock_count_sessions
       SET status = 'cancelled', updated_at = NOW()
       WHERE id = $1 AND admin_id = $2 AND store_id = $3 AND status = 'draft'
       RETURNING id, count_date, status, item_count, created_by, created_at, updated_at`,
      [sessionId, tenant.adminId, tenant.storeId],
    );
    return mapSession(updated.rows[0]);
  });
  res.json({ session: result });
});

module.exports = {
  listStockCounts,
  getStockCount,
  createStockCount,
  saveStockCount,
  submitStockCount,
  approveStockCount,
  rejectStockCount,
  cancelStockCount,
};
