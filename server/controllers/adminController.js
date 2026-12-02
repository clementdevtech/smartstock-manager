const bcrypt = require("bcryptjs");
const asyncHandler = require("express-async-handler");
const db = require("../sqlite");
const { dbStatus, getPool, query } = require("../config/db");
const { STAFF_ROLES, STAFF_PAGE_IDS, parsePermissions } = require("../utils/staffAccess");
const { ensureStaffAccessTable } = require("../services/staffAccessService");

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

  const hashedPassword = await bcrypt.hash(password, 12);
  if (dbStatus().connected) {
    await ensureStaffAccessTable(query);
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      const cloudUser = await client.query(
        `SELECT 1 FROM users WHERE LOWER(email) = $1 LIMIT 1`,
        [normalizedEmail]
      );
      if (cloudUser.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ message: "An account already uses that email" });
      }

      const created = await client.query(
        `INSERT INTO users (name, email, password, role)
         VALUES ($1, $2, $3, 'user')
         RETURNING id::text AS id, name, email`,
        [displayName, normalizedEmail, hashedPassword]
      );
      const user = created.rows[0];
      await client.query(
        `INSERT INTO smartstock_staff_access (user_id, admin_id, store_id, role, permissions)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [user.id, String(adminId), String(storeId), role, JSON.stringify(pagePermissions)]
      );
      await client.query("COMMIT");

      return res.status(201).json({
        user: { ...user, role, permissions: pagePermissions },
      });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      if (err.code === "23505") {
        return res.status(409).json({ message: "An account already uses that email" });
      }
      throw err;
    } finally {
      client.release();
    }
  }

  const created = db.run(
    `INSERT INTO local_users (
       email, password, name, staffRole, permissions, storeId, adminId, storeName,
       syncStatus, createdAt
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'local', CURRENT_TIMESTAMP)`,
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

  res.status(201).json({
    user: {
      id: created.lastInsertRowid,
      name: displayName,
      email: normalizedEmail,
      role,
      permissions: pagePermissions,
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

  const localUsers = db.all(
    `SELECT id, name, email, staffRole AS role, permissions, phone, createdAt
     FROM local_users
     WHERE adminId = ? AND storeId = ?
     ORDER BY createdAt DESC`,
    [String(adminId), String(storeId)]
  );

  const users = localUsers.map((user) => ({
    ...user,
    permissions: parsePermissions(user.permissions),
  }));
  if (dbStatus().connected) {
    await ensureStaffAccessTable(query);
    const cloudUsers = await query(
      `SELECT u.id::text AS id, u.name, u.email, sa.role, sa.permissions,
              u.created_at AS "createdAt"
       FROM users u
       JOIN smartstock_staff_access sa ON sa.user_id = u.id::text
       WHERE sa.admin_id = $1 AND sa.store_id = $2
       ORDER BY u.created_at DESC`,
      [String(adminId), String(storeId)]
    );
    const cloudEmails = new Set(cloudUsers.rows.map((user) => user.email.toLowerCase()));
    res.json([
      ...cloudUsers.rows.map((user) => ({
        ...user,
        permissions: parsePermissions(user.permissions),
      })),
      ...users.filter((user) => !cloudEmails.has(user.email.toLowerCase())),
    ]);
    return;
  }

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

  if (dbStatus().connected) {
    await ensureStaffAccessTable(query);
    const updated = await query(
      `UPDATE smartstock_staff_access
       SET permissions = $1::jsonb
       WHERE user_id = $2 AND admin_id = $3 AND store_id = $4
       RETURNING user_id AS id`,
      [JSON.stringify(pagePermissions), userId, String(adminId), String(storeId)]
    );
    if (updated.rowCount) {
      return res.json({
        success: true,
        user: { id: updated.rows[0].id, permissions: pagePermissions },
      });
    }
  }

  const localUser = db.get(
    `SELECT id FROM local_users
     WHERE CAST(id AS TEXT) = ? AND adminId = ? AND storeId = ?`,
    [userId, String(adminId), String(storeId)]
  );
  if (!localUser) return res.status(404).json({ message: "Staff account not found" });

  db.run(
    `UPDATE local_users
     SET permissions = ?, syncStatus = 'local', updatedAt = CURRENT_TIMESTAMP
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [JSON.stringify(pagePermissions), localUser.id, String(adminId), String(storeId)]
  );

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
  if (dbStatus().connected) {
    await ensureStaffAccessTable(query);
    const cloudUpdate = await query(
      `UPDATE users u
       SET password = $1
       FROM smartstock_staff_access sa
       WHERE sa.user_id = u.id::text
         AND LOWER(u.email) = $2
         AND sa.admin_id = $3
         AND sa.store_id = $4`,
      [hashedPassword, normalizedEmail, String(adminId), String(storeId)]
    );
    if (cloudUpdate.rowCount) return res.json({ success: true });
  }

  const user = db.get(
    `SELECT id FROM local_users
     WHERE email = ? AND adminId = ? AND storeId = ?`,
    [normalizedEmail, String(adminId), String(storeId)]
  );
  if (!user) return res.status(404).json({ message: "Staff account not found" });

  db.run(
    `UPDATE local_users
     SET password = ?, syncStatus = 'local', updatedAt = CURRENT_TIMESTAMP
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [hashedPassword, user.id, String(adminId), String(storeId)]
  );

  res.json({ success: true });
});

module.exports = {
  createUser,
  getUsers,
  updateUserPermissions,
  resetPassword,
};
