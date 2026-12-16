const asyncHandler = require("express-async-handler");
const { query } = require("../config/db");
const sqlite = require("../sqlite");
const storeDatabase = require("../services/storeDatabase");

const BUSINESS_TYPES = new Set([
  "retail",
  "pharmacy",
  "restaurant",
  "hotel",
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
const RECEIPT_SETTINGS_COLUMNS = `
  ADD COLUMN IF NOT EXISTS logo_url TEXT,
  ADD COLUMN IF NOT EXISTS registration_number TEXT,
  ADD COLUMN IF NOT EXISTS tax_identification_number TEXT,
  ADD COLUMN IF NOT EXISTS tax_pin TEXT,
  ADD COLUMN IF NOT EXISTS receipt_footer TEXT,
  ADD COLUMN IF NOT EXISTS return_policy TEXT,
  ADD COLUMN IF NOT EXISTS thank_you_message TEXT,
  ADD COLUMN IF NOT EXISTS receipt_width TEXT NOT NULL DEFAULT '58mm'
`;
let receiptSettingsSchema;

const EMPTY_BUSINESS_INFO = {
  name: "",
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

function getTenant(req) {
  const adminId = req.user?.adminId || req.user?.id;
  const storeId = req.user?.storeId;
  if (!adminId || !storeId) return null;
  return { adminId: String(adminId), storeId: String(storeId) };
}

function readBusinessInfo(body) {
  const fields = {
    name: ["name", 200],
    address: ["address", 500],
    phone: ["phone", 40],
    email: ["email", 254],
    logoUrl: ["logoUrl", 2048],
    registrationNumber: ["registrationNumber", 100],
    taxIdentificationNumber: ["taxIdentificationNumber", 100],
    taxPin: ["taxPin", 100],
    receiptFooter: ["receiptFooter", 500],
    returnPolicy: ["returnPolicy", 500],
    thankYouMessage: ["thankYouMessage", 200],
    receiptWidth: ["receiptWidth", 5],
  };
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;

  const info = { ...EMPTY_BUSINESS_INFO };
  for (const [field, [inputField, limit]] of Object.entries(fields)) {
    const value = body[inputField] ?? body[({
      logoUrl: "logo_url",
      registrationNumber: "registration_number",
      taxIdentificationNumber: "tax_identification_number",
      taxPin: "tax_pin",
      receiptFooter: "receipt_footer",
      returnPolicy: "return_policy",
      thankYouMessage: "thank_you_message",
      receiptWidth: "receipt_width",
    })[inputField]] ?? "";
    if (typeof value !== "string" || value.length > limit) return null;
    info[field] = value.trim();
  }

  if (info.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return null;
  if (info.logoUrl && !/^https:\/\/\S+$/i.test(info.logoUrl)) return null;
  if (!["58mm", "80mm"].includes(info.receiptWidth)) return null;
  return info;
}

async function ensureReceiptSettingsSchema() {
  if (!receiptSettingsSchema) {
    receiptSettingsSchema = query(
      `ALTER TABLE business_settings ${RECEIPT_SETTINGS_COLUMNS}`,
    ).catch((error) => {
      receiptSettingsSchema = null;
      throw error;
    });
  }
  await receiptSettingsSchema;
}

function getLocalBusinessInfo(adminId, storeId) {
  const row = sqlite.get(
    `SELECT settings, syncStatus FROM local_receipt_settings
     WHERE adminId = ? AND storeId = ?`,
    [adminId, storeId],
  );
  if (!row?.settings) return null;
  try {
    return {
      info: { ...EMPTY_BUSINESS_INFO, ...JSON.parse(row.settings) },
      syncStatus: row.syncStatus || "synced",
    };
  } catch (error) {
    throw new Error("The locally saved receipt settings are invalid", { cause: error });
  }
}

function saveLocalBusinessInfo(adminId, storeId, info, syncStatus = "synced") {
  sqlite.run(
    `INSERT INTO local_receipt_settings (adminId, storeId, settings, syncStatus, updatedAt)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(adminId, storeId) DO UPDATE SET
       settings = excluded.settings,
       syncStatus = excluded.syncStatus,
       updatedAt = CURRENT_TIMESTAMP`,
    [adminId, storeId, JSON.stringify(info), syncStatus],
  );
}

function mapBusinessSettings(row) {
  return {
    ...row,
    ...EMPTY_BUSINESS_INFO,
    name: row.name || "",
    address: row.address || "",
    phone: row.phone || "",
    email: row.email || "",
    logoUrl: row.logo_url || "",
    registrationNumber: row.registration_number || "",
    taxIdentificationNumber: row.tax_identification_number || "",
    taxPin: row.tax_pin || "",
    receiptFooter: row.receipt_footer || "",
    returnPolicy: row.return_policy || "",
    thankYouMessage: row.thank_you_message || "",
    receiptWidth: row.receipt_width || "58mm",
  };
}

function businessSettingsValues(info) {
  return [
    info.name,
    info.address,
    info.phone,
    info.email,
    info.logoUrl,
    info.registrationNumber,
    info.taxIdentificationNumber,
    info.taxPin,
    info.receiptFooter,
    info.returnPolicy,
    info.thankYouMessage,
    info.receiptWidth,
  ];
}

async function persistBusinessSettings(tenant, info) {
  await ensureReceiptSettingsSchema();
  const { rows } = await query(
    `SELECT id
     FROM business_settings
     WHERE admin_id = $1 AND store_id = $2
     ORDER BY created_at ASC
     LIMIT 1`,
    [tenant.adminId, tenant.storeId],
  );
  const values = businessSettingsValues(info);
  const row = rows.length
    ? (await query(
        `UPDATE business_settings
         SET name = $1, address = $2, phone = $3, email = $4,
             logo_url = $5, registration_number = $6,
             tax_identification_number = $7, tax_pin = $8,
             receipt_footer = $9, return_policy = $10,
             thank_you_message = $11, receipt_width = $12
         WHERE id = $13 AND admin_id = $14 AND store_id = $15
         RETURNING *`,
        [...values, rows[0].id, tenant.adminId, tenant.storeId],
      )).rows[0]
    : (await query(
        `INSERT INTO business_settings (
           admin_id, store_id, name, address, phone, email, logo_url,
           registration_number, tax_identification_number, tax_pin,
           receipt_footer, return_policy, thank_you_message, receipt_width
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING *`,
        [tenant.adminId, tenant.storeId, ...values],
      )).rows[0];
  return mapBusinessSettings(row);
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

  const cached = getLocalBusinessInfo(tenant.adminId, tenant.storeId);
  try {
    if (cached?.syncStatus === "pending") {
      const saved = await persistBusinessSettings(tenant, cached.info);
      saveLocalBusinessInfo(tenant.adminId, tenant.storeId, saved);
      return res.json({ ...saved, syncPending: false });
    }
    await ensureReceiptSettingsSchema();
    const { rows } = await query(
      `SELECT *
       FROM business_settings
       WHERE admin_id = $1 AND store_id = $2
       ORDER BY created_at ASC
       LIMIT 1`,
      [tenant.adminId, tenant.storeId],
    );

    const row = rows.length ? rows[0] : (await query(
      `INSERT INTO business_settings (admin_id, store_id, name, address, phone, email)
       VALUES ($1, $2, '', '', '', '')
       RETURNING *`,
      [tenant.adminId, tenant.storeId],
    )).rows[0];
    const info = mapBusinessSettings(row);
    saveLocalBusinessInfo(tenant.adminId, tenant.storeId, info);
    return res.json(info);
  } catch (error) {
    if (!isTransientDatabaseError(error)) throw error;
    return res.json({ ...(cached?.info || EMPTY_BUSINESS_INFO), syncPending: true });
  }
});

const updateBusinessSettings = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  if (!tenant) {
    return res.status(400).json({ message: "A store is required to manage business settings" });
  }
  if (!["admin", "superadmin"].includes(String(req.user?.role || "").toLowerCase())) {
    return res.status(403).json({ message: "Only store administrators can change receipt settings" });
  }

  const info = readBusinessInfo(req.body);
  if (!info) {
    return res.status(400).json({ message: "Provide valid business and receipt settings" });
  }

  saveLocalBusinessInfo(tenant.adminId, tenant.storeId, info, "pending");
  try {
    await ensureReceiptSettingsSchema();
    const saved = await persistBusinessSettings(tenant, info);
    saveLocalBusinessInfo(tenant.adminId, tenant.storeId, saved);
    return res.json(saved);
  } catch (error) {
    if (!isTransientDatabaseError(error)) throw error;
    console.warn("Receipt settings saved locally and will sync when the database is available:", error.message);
    return res.json({ ...info, syncPending: true });
  }
});

module.exports = {
  getBusinessSettings,
  updateBusinessSettings,
  getStoreBusinessType,
  updateStoreBusinessType,
};
