const asyncHandler = require("express-async-handler");
const { query } = require("../config/db");
const sqlite = require("../sqlite");
const storeDatabase = require("../services/storeDatabase");

const BUSINESS_TYPES = new Set([
  "retail",
  "pharmacy",
  "restaurant",
  "wholesale",
  "electronics",
  "hardware",
]);
const TRANSIENT_DATABASE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "08001",
  "08006",
]);

function getTenant(req) {
  const adminId = req.user?.adminId || req.user?.id;
  const storeId = req.user?.storeId;
  if (!adminId || !storeId) return null;
  return { adminId: String(adminId), storeId: String(storeId) };
}

function readBusinessInfo(body) {
  const fields = ["name", "address", "phone", "email"];
  const limits = { name: 200, address: 500, phone: 40, email: 254 };
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;

  const info = {};
  for (const field of fields) {
    const value = body[field];
    if (typeof value !== "string" || value.length > limits[field]) return null;
    info[field] = value.trim();
  }

  if (info.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return null;
  return info;
}

function getLocalBusinessType(adminId, storeId) {
  return sqlite.get(
    `SELECT businessType, syncStatus
     FROM local_store_preferences
     WHERE adminId = ? AND storeId = ?`,
    [adminId, storeId],
  );
}

function saveLocalBusinessType(adminId, storeId, businessType, syncStatus) {
  sqlite.run(
    `INSERT INTO local_store_preferences (adminId, storeId, businessType, syncStatus, updatedAt)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(adminId, storeId) DO UPDATE SET
       businessType = excluded.businessType,
       syncStatus = excluded.syncStatus,
       updatedAt = CURRENT_TIMESTAMP`,
    [adminId, storeId, businessType, syncStatus],
  );
}

function isTransientDatabaseError(error) {
  return TRANSIENT_DATABASE_CODES.has(error?.code) ||
    (typeof error?.code === "string" && error.code.startsWith("08")) ||
    error?.message === "PostgreSQL not initialized";
}

const getStoreBusinessType = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  if (!tenant) {
    return res.status(400).json({ message: "A store is required to manage business settings" });
  }

  const cached = getLocalBusinessType(tenant.adminId, tenant.storeId);
  try {
    await storeDatabase.ensureControlStorePreferencesSchema();

    if (cached?.syncStatus === "pending") {
      await storeDatabase.queryForStore(
        tenant.adminId,
        tenant.storeId,
        `INSERT INTO smartstock_store_preferences (admin_id, store_id, business_type)
         VALUES ($1, $2, $3)
         ON CONFLICT (admin_id, store_id) DO UPDATE SET
           business_type = EXCLUDED.business_type,
           updated_at = NOW()`,
        [tenant.adminId, tenant.storeId, cached.businessType],
      );
      saveLocalBusinessType(tenant.adminId, tenant.storeId, cached.businessType, "synced");
      return res.json({ businessType: cached.businessType, syncPending: false });
    }

    const { rows } = await storeDatabase.queryForStore(
      tenant.adminId,
      tenant.storeId,
      `SELECT business_type
       FROM smartstock_store_preferences
       WHERE admin_id = $1 AND store_id = $2`,
      [tenant.adminId, tenant.storeId],
    );
    const businessType = rows[0]?.business_type || cached?.businessType || "retail";

    if (!rows.length) {
      await storeDatabase.queryForStore(
        tenant.adminId,
        tenant.storeId,
        `INSERT INTO smartstock_store_preferences (admin_id, store_id, business_type)
         VALUES ($1, $2, $3)
         ON CONFLICT (admin_id, store_id) DO NOTHING`,
        [tenant.adminId, tenant.storeId, businessType],
      );
    }

    saveLocalBusinessType(tenant.adminId, tenant.storeId, businessType, "synced");
    return res.json({ businessType, syncPending: false });
  } catch (error) {
    if (!isTransientDatabaseError(error)) throw error;

    const businessType = cached?.businessType || "retail";
    if (!cached) saveLocalBusinessType(tenant.adminId, tenant.storeId, businessType, "pending");
    console.warn("Store business type is using its local copy until the database is available:", error.message);
    return res.json({ businessType, syncPending: true });
  }
});

const updateStoreBusinessType = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  if (!tenant) {
    return res.status(400).json({ message: "A store is required to manage business settings" });
  }
  if (!["admin", "superadmin"].includes(String(req.user?.role || "").toLowerCase())) {
    return res.status(403).json({ message: "Only store administrators can change the business type" });
  }

  const businessType = req.body?.businessType;
  if (typeof businessType !== "string" || !BUSINESS_TYPES.has(businessType)) {
    return res.status(400).json({ message: "Select a supported business type" });
  }

  saveLocalBusinessType(tenant.adminId, tenant.storeId, businessType, "pending");
  try {
    await storeDatabase.ensureControlStorePreferencesSchema();
    await storeDatabase.queryForStore(
      tenant.adminId,
      tenant.storeId,
      `INSERT INTO smartstock_store_preferences (admin_id, store_id, business_type)
       VALUES ($1, $2, $3)
       ON CONFLICT (admin_id, store_id) DO UPDATE SET
         business_type = EXCLUDED.business_type,
         updated_at = NOW()`,
      [tenant.adminId, tenant.storeId, businessType],
    );
    saveLocalBusinessType(tenant.adminId, tenant.storeId, businessType, "synced");
    return res.json({ businessType, syncPending: false });
  } catch (error) {
    if (!isTransientDatabaseError(error)) throw error;

    console.warn("Store business type saved locally and will sync when the database is available:", error.message);
    return res.json({ businessType, syncPending: true });
  }
});

const getBusinessSettings = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  if (!tenant) {
    return res.status(400).json({ message: "A store is required to manage business settings" });
  }

  const { rows } = await query(
    `SELECT *
     FROM business_settings
     WHERE admin_id = $1 AND store_id = $2
     ORDER BY created_at ASC
     LIMIT 1`,
    [tenant.adminId, tenant.storeId],
  );

  if (rows.length) return res.json(rows[0]);

  const { rows: created } = await query(
    `INSERT INTO business_settings (admin_id, store_id, name, address, phone, email)
     VALUES ($1, $2, '', '', '', '')
     RETURNING *`,
    [tenant.adminId, tenant.storeId],
  );
  return res.json(created[0]);
});

const updateBusinessSettings = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  if (!tenant) {
    return res.status(400).json({ message: "A store is required to manage business settings" });
  }

  const info = readBusinessInfo(req.body);
  if (!info) {
    return res.status(400).json({ message: "Provide valid business name, address, phone, and email values" });
  }

  const { rows } = await query(
    `SELECT id
     FROM business_settings
     WHERE admin_id = $1 AND store_id = $2
     ORDER BY created_at ASC
     LIMIT 1`,
    [tenant.adminId, tenant.storeId],
  );

  if (!rows.length) {
    const { rows: created } = await query(
      `INSERT INTO business_settings (admin_id, store_id, name, address, phone, email)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        tenant.adminId,
        tenant.storeId,
        info.name,
        info.address,
        info.phone,
        info.email,
      ],
    );
    return res.json(created[0]);
  }

  const { rows: updated } = await query(
    `UPDATE business_settings
     SET name = $1, address = $2, phone = $3, email = $4
     WHERE id = $5 AND admin_id = $6 AND store_id = $7
     RETURNING *`,
    [
      info.name,
      info.address,
      info.phone,
      info.email,
      rows[0].id,
      tenant.adminId,
      tenant.storeId,
    ],
  );
  return res.json(updated[0]);
});

module.exports = {
  getBusinessSettings,
  updateBusinessSettings,
  getStoreBusinessType,
  updateStoreBusinessType,
};
