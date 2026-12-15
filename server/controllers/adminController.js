const bcrypt = require("bcryptjs");
const asyncHandler = require("express-async-handler");
const db = require("../sqlite");
const { dbStatus, query } = require("../config/db");
const { STAFF_ROLES, STAFF_PAGE_IDS, parsePermissions } = require("../utils/staffAccess");
const { ensureStaffAccessTable } = require("../services/staffAccessService");
const syncStaffAccounts = require("../sync/syncStaffAccounts");
const storeDatabase = require("../services/storeDatabase");

/* =====================================================
   CREATE A STORE STAFF ACCOUNT
===================================================== */
const createUser = asyncHandler(async (req, res) => {
  const { name, email, password, role = "employee" } = req.body || {};
  const permissions = req.body?.permissions ??
    (role === "store_manager" ? STAFF_PAGE_IDS : ["pos"]);
  const displayName = typeof name === "string" ? name.trim() : "";
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId;
  if (!adminId || !storeId) {
    return res.status(400).json({ message: "A store is required to manage staff accounts" });
  }
  const tenantDatabaseRequired =
    role === "store_manager" ||
    (process.env.NODE_ENV === "production" && process.env.ELECTRON_RUN !== "true");
  if (
    tenantDatabaseRequired &&
    !(await storeDatabase.isStoreDatabaseConfigured(adminId, storeId))
  ) {
    return res.status(409).json({
      message: "Configure and verify the store database before creating manager or employee accounts.",
    });
  }

  if (
    !displayName ||
    displayName.length > 120 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 128 ||
    !STAFF_ROLES.includes(role)
  ) {
    return res.status(400).json({
      message: "Provide a name, valid email, 12–128 character password, staff role, and store",
    });
  }

  let pagePermissions;
  try {
    pagePermissions = parsePermissions(permissions);
  } catch {
    return res.status(400).json({ message: "Select valid page permissions" });
  }

  const exists = db.get(
    `SELECT id FROM local_users WHERE email = ?`,
    [normalizedEmail]
  );

  if (exists) {
    return res.status(409).json({ message: "An account already uses that email" });
  }

  if (dbStatus().connected) {
    try {
      const cloudUser = await query(
        `SELECT 1 FROM users WHERE LOWER(email) = $1 LIMIT 1`,
        [normalizedEmail]
      );
      if (cloudUser.rowCount) {
        return res.status(409).json({ message: "An account already uses that email" });
      }
    } catch (error) {
      console.warn("Employee account duplicate check deferred:", error.code || "database error");
    }
  }

  const hashedPassword = await bcrypt.hash(password, 12);
  const created = db.run(
    `INSERT INTO local_users (
       email, password, name, staffRole, permissions, storeId, adminId, storeName,
       syncStatus, createdAt, updatedAt
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [
      normalizedEmail,
      hashedPassword,
      displayName,
      role,
      JSON.stringify(pagePermissions),
      String(storeId),
      String(adminId),
      req.user.storeName || null,
    ]
  );

  try {
    await syncStaffAccounts({ tenant: { adminId: String(adminId), storeId: String(storeId) } });
  } catch (error) {
    console.warn("Employee account sync deferred:", error.code || "database error");
  }

  res.status(201).json({
    user: {
      id: created.lastInsertRowid,
      name: displayName,
      email: normalizedEmail,
      role,
      permissions: pagePermissions,
      syncStatus: db.get(
        `SELECT syncStatus FROM local_users WHERE id = ?`,
        [created.lastInsertRowid]
      ).syncStatus,
    },
  });
});

/* =====================================================
   GET USERS FOR THE CURRENT STORE
===================================================== */
const getUsers = asyncHandler(async (req, res) => {
  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId;
  if (!adminId || !storeId) {
    return res.status(400).json({ message: "A store is required to manage staff accounts" });
  }

  try {
    await syncStaffAccounts({ tenant: { adminId: String(adminId), storeId: String(storeId) } });
  } catch (error) {
    console.warn("Employee account sync deferred:", error.code || "database error");
  }

  if (dbStatus().connected) {
    try {
      await ensureStaffAccessTable(query);
      const cloudUsers = await query(
        `SELECT u.id::text AS id, u.name, u.email, u.password,
                u.created_at AS "createdAt", s.name AS "storeName",
                sa.admin_id AS "adminId", sa.store_id AS "storeId",
                sa.role, sa.permissions, sa.deleted_at AS "deletedAt"
         FROM users u
         JOIN smartstock_staff_access sa ON sa.user_id = u.id::text
         LEFT JOIN stores s ON s.id::text = sa.store_id
         WHERE sa.admin_id = $1 AND sa.store_id = $2
         ORDER BY u.created_at DESC`,
        [String(adminId), String(storeId)]
      );
      for (const user of cloudUsers.rows) {
        const deletedAt = user.deletedAt
          ? new Date(user.deletedAt).toISOString()
          : null;
        db.run(
          `INSERT INTO local_users (
             postgresId, email, password, role, name, staffRole, permissions,
             storeId, adminId, storeName, syncStatus, createdAt, updatedAt, deletedAt
           ) VALUES (?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(email) DO UPDATE SET
             postgresId = excluded.postgresId,
             password = excluded.password,
             name = excluded.name,
             staffRole = excluded.staffRole,
             permissions = excluded.permissions,
             storeId = excluded.storeId,
             adminId = excluded.adminId,
             storeName = excluded.storeName,
             syncStatus = CASE WHEN excluded.deletedAt IS NULL THEN 'synced' ELSE 'deleted' END,
             updatedAt = excluded.updatedAt,
             deletedAt = excluded.deletedAt
           WHERE local_users.postgresId = excluded.postgresId`,
          [
            String(user.id),
            user.email.toLowerCase(),
            user.password,
            user.name,
            user.role,
            JSON.stringify(user.permissions || []),
            String(user.storeId),
            String(user.adminId),
            user.storeName,
            deletedAt ? "deleted" : "synced",
            user.createdAt || new Date().toISOString(),
            user.createdAt || new Date().toISOString(),
            deletedAt,
          ]
        );
      }
    } catch (error) {
      console.warn("Employee account download deferred:", error.code || "database error");
    }
  }

  const localUsers = db.all(
    `SELECT id, name, email, staffRole AS role, permissions, phone, createdAt
     FROM local_users
     WHERE adminId = ? AND storeId = ? AND deletedAt IS NULL
     ORDER BY createdAt DESC`,
    [String(adminId), String(storeId)]
  );
  const users = localUsers.map((user) => ({
    ...user,
    permissions: parsePermissions(user.permissions),
  }));
  res.json(users);
});

/* =====================================================
   UPDATE PAGE PERMISSIONS FOR A STORE STAFF ACCOUNT
===================================================== */
const updateUserPermissions = asyncHandler(async (req, res) => {
  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId;
  if (!adminId || !storeId) {
    return res.status(400).json({ message: "A store is required to manage staff accounts" });
  }

  let pagePermissions;
  try {
    pagePermissions = parsePermissions(req.body?.permissions);
  } catch {
    return res.status(400).json({ message: "Select valid page permissions" });
  }

  const userId = String(req.params.id || "").trim();
  if (!userId || userId.length > 128) {
    return res.status(400).json({ message: "A valid staff account is required" });
  }

  const localUser = db.get(
    `SELECT id FROM local_users
     WHERE CAST(id AS TEXT) = ? AND adminId = ? AND storeId = ?
       AND deletedAt IS NULL`,
    [userId, String(adminId), String(storeId)]
  );
  if (!localUser) return res.status(404).json({ message: "Staff account not found" });

  db.run(
    `UPDATE local_users
     SET permissions = ?, syncStatus = 'pending', updatedAt = CURRENT_TIMESTAMP
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [JSON.stringify(pagePermissions), localUser.id, String(adminId), String(storeId)]
  );
  try {
    await syncStaffAccounts({ tenant: { adminId: String(adminId), storeId: String(storeId) } });
  } catch (error) {
    console.warn("Employee permission sync deferred:", error.code || "database error");
  }

  res.json({
    success: true,
    user: { id: localUser.id, permissions: pagePermissions },
  });
});

/* =====================================================
   RESET PASSWORD FOR A STAFF ACCOUNT IN THIS STORE
===================================================== */
const resetPassword = asyncHandler(async (req, res) => {
  const { email, password } = req.body || {};
  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 128
  ) {
    return res.status(400).json({ message: "Provide an email and a 12–128 character password" });
  }

  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId;
  const normalizedEmail = email.trim().toLowerCase();
  if (!adminId || !storeId) {
    return res.status(400).json({ message: "A store is required to manage staff accounts" });
  }

  const hashedPassword = await bcrypt.hash(password, 12);
  const user = db.get(
    `SELECT id FROM local_users
     WHERE email = ? AND adminId = ? AND storeId = ?
       AND deletedAt IS NULL`,
    [normalizedEmail, String(adminId), String(storeId)]
  );
  if (!user) return res.status(404).json({ message: "Staff account not found" });

  db.run(
    `UPDATE local_users
     SET password = ?, syncStatus = 'pending', updatedAt = CURRENT_TIMESTAMP
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [hashedPassword, user.id, String(adminId), String(storeId)]
  );
  try {
    await syncStaffAccounts({ tenant: { adminId: String(adminId), storeId: String(storeId) } });
  } catch (error) {
    console.warn("Employee password sync deferred:", error.code || "database error");
  }

  res.json({ success: true });
});

const deleteUser = asyncHandler(async (req, res) => {
  const adminId = String(req.user.adminId || req.user.id || "");
  const storeId = String(req.user.storeId || "");
  if (!adminId || !storeId) {
    return res.status(400).json({ message: "A store is required to manage staff accounts" });
  }
  if (!dbStatus().connected) {
    return res.status(503).json({
      message: "Staff account deletion requires the control database to be online.",
    });
  }

  await syncStaffAccounts({ tenant: { adminId, storeId } });
  const userId = String(req.params.id || "").trim();
  const localUser = db.get(
    `SELECT id, postgresId, email, staffRole, deletedAt
     FROM local_users
     WHERE CAST(id AS TEXT) = ? AND adminId = ? AND storeId = ?`,
    [userId, adminId, storeId],
  );
  if (!localUser) return res.status(404).json({ message: "Staff account not found" });
  if (localUser.deletedAt) {
    return res.status(409).json({ message: "Staff account is already in recovery" });
  }
  if (!localUser.postgresId) {
    return res.status(409).json({
      message: "This staff account has not synchronized to the control database yet.",
    });
  }

  await ensureStaffAccessTable(query);
  const result = await query(
    `UPDATE smartstock_staff_access
     SET deleted_at = COALESCE(deleted_at, NOW()),
         deleted_by = COALESCE(deleted_by, $4)
     WHERE user_id = $1 AND admin_id = $2 AND store_id = $3
     RETURNING role, deleted_at`,
    [localUser.postgresId, adminId, storeId, String(req.user.id)],
  );
  const access = result.rows[0];
  if (!access) return res.status(404).json({ message: "Staff account not found" });
  const deletedAt = new Date(access.deleted_at).toISOString();

  if (access.role === "store_manager") {
    await storeDatabase.queryForStore(
      adminId,
      storeId,
      `UPDATE smartstock_staff_accounts
       SET deleted_at = COALESCE(deleted_at, $1::timestamptz),
           deleted_by = COALESCE(deleted_by, $2)
       WHERE admin_id = $3 AND store_id = $4 AND email = $5`,
      [deletedAt, String(req.user.id), adminId, storeId, localUser.email.toLowerCase()],
    );
  }

  db.run(
    `UPDATE local_users
     SET deletedAt = ?, deletedBy = ?, syncStatus = 'deleted',
         updatedAt = CURRENT_TIMESTAMP
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [deletedAt, String(req.user.id), localUser.id, adminId, storeId],
  );

  res.json({
    success: true,
    deletedAt,
    purgeAt: new Date(new Date(deletedAt).getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });
});

module.exports = {
  createUser,
  getUsers,
  updateUserPermissions,
  resetPassword,
  deleteUser,
};
