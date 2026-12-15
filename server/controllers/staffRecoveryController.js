"use strict";

const asyncHandler = require("express-async-handler");
const database = require("../sqlite");
const { query } = require("../config/db");
const storeDatabase = require("../services/storeDatabase");
const { ensureStaffAccessTable } = require("../services/staffAccessService");

const listDeletedStaff = asyncHandler(async (_req, res) => {
  await ensureStaffAccessTable(query);
  const { rows: staffAccounts } = await query(`
    SELECT sa.user_id AS "recordId", sa.admin_id AS "adminId",
           sa.store_id AS "storeId", sa.role, u.name, u.email,
           s.name AS "storeName", sa.deleted_at AS "deletedAt",
           sa.deleted_at + INTERVAL '30 days' AS "purgeAt"
    FROM smartstock_staff_access sa
    JOIN users u ON u.id::text = sa.user_id
    LEFT JOIN stores s ON s.id::text = sa.store_id
    WHERE sa.deleted_at IS NOT NULL
      AND sa.deleted_at > NOW() - INTERVAL '30 days'
    ORDER BY sa.deleted_at DESC
  `);

  const { rows: stores } = await query(`
    SELECT id::text AS "storeId", admin_id::text AS "adminId", name AS "storeName"
    FROM stores
    ORDER BY name, id
  `);
  const employeeRecords = [];
  for (const store of stores) {
    if (!(await storeDatabase.isStoreDatabaseConfigured(store.adminId, store.storeId))) {
      continue;
    }
    const result = await storeDatabase.queryForStore(
      store.adminId,
      store.storeId,
      `SELECT id::text AS "recordId", admin_id AS "adminId", store_id AS "storeId",
              full_name AS name, email, position, deleted_at AS "deletedAt",
              deleted_at + INTERVAL '30 days' AS "purgeAt"
       FROM smartstock_employees
       WHERE admin_id = $1 AND store_id = $2
         AND deleted_at IS NOT NULL
         AND deleted_at > NOW() - INTERVAL '30 days'
       ORDER BY deleted_at DESC`,
      [store.adminId, store.storeId],
    );
    employeeRecords.push(...result.rows.map((record) => ({
      ...record,
      storeName: store.storeName,
      type: "employee_record",
    })));
  }

  res.json({
    records: [
      ...staffAccounts.map((record) => ({
        ...record,
        type: "staff_login",
      })),
      ...employeeRecords,
    ].sort((a, b) => new Date(b.deletedAt) - new Date(a.deletedAt)),
  });
});

const restoreDeletedStaff = asyncHandler(async (req, res) => {
  const { type, recordId, adminId, storeId } = req.body || {};
  if (
    !["staff_login", "employee_record"].includes(type) ||
    typeof recordId !== "string" ||
    !recordId.trim() ||
    typeof adminId !== "string" ||
    !adminId.trim() ||
    typeof storeId !== "string" ||
    !storeId.trim()
  ) {
    return res.status(400).json({ message: "Provide a valid deleted record and store" });
  }

  if (type === "employee_record") {
    const result = await storeDatabase.queryForStore(
      adminId,
      storeId,
      `UPDATE smartstock_employees
       SET deleted_at = NULL, deleted_by = NULL
       WHERE id::text = $1 AND admin_id = $2 AND store_id = $3
         AND deleted_at > NOW() - INTERVAL '30 days'
       RETURNING id::text AS id`,
      [recordId.trim(), adminId.trim(), storeId.trim()],
    );
    if (!result.rowCount) {
      return res.status(410).json({
        message: "This employee record was not found or its 30-day recovery period has expired.",
      });
    }
    database.run(
      `UPDATE local_employees
       SET deletedAt = NULL, deletedBy = NULL, syncStatus = 'synced',
           updatedAt = CURRENT_TIMESTAMP
       WHERE id = ? AND adminId = ? AND storeId = ?`,
      [recordId.trim(), adminId.trim(), storeId.trim()],
    );
    return res.json({ success: true });
  }

  await ensureStaffAccessTable(query);
  const { rows } = await query(
    `SELECT sa.role, u.email
     FROM smartstock_staff_access sa
     JOIN users u ON u.id::text = sa.user_id
     WHERE sa.user_id = $1 AND sa.admin_id = $2 AND sa.store_id = $3
       AND sa.deleted_at IS NOT NULL
       AND sa.deleted_at > NOW() - INTERVAL '30 days'`,
    [recordId.trim(), adminId.trim(), storeId.trim()],
  );
  const staff = rows[0];
  if (!staff) {
    return res.status(410).json({
      message: "This staff account was not found or its 30-day recovery period has expired.",
    });
  }

  if (staff.role === "store_manager") {
    const manager = await storeDatabase.queryForStore(
      adminId.trim(),
      storeId.trim(),
      `UPDATE smartstock_staff_accounts
       SET deleted_at = NULL, deleted_by = NULL
       WHERE admin_id = $1 AND store_id = $2 AND email = $3
         AND (deleted_at IS NULL OR deleted_at > NOW() - INTERVAL '30 days')
       RETURNING email`,
      [adminId.trim(), storeId.trim(), staff.email.toLowerCase()],
    );
    if (!manager.rowCount) {
      return res.status(409).json({
        message: "The store manager account could not be restored in the store database.",
      });
    }
  }

  const restored = await query(
    `UPDATE smartstock_staff_access
     SET deleted_at = NULL, deleted_by = NULL
     WHERE user_id = $1 AND admin_id = $2 AND store_id = $3
       AND deleted_at > NOW() - INTERVAL '30 days'
     RETURNING user_id`,
    [recordId.trim(), adminId.trim(), storeId.trim()],
  );
  if (!restored.rowCount) {
    return res.status(410).json({
      message: "This staff account's 30-day recovery period has expired.",
    });
  }

  database.run(
    `UPDATE local_users
     SET deletedAt = NULL, deletedBy = NULL, syncStatus = 'synced',
         updatedAt = CURRENT_TIMESTAMP
     WHERE postgresId = ? AND adminId = ? AND storeId = ?`,
    [recordId.trim(), adminId.trim(), storeId.trim()],
  );
  return res.json({ success: true });
});

module.exports = { listDeletedStaff, restoreDeletedStaff };
