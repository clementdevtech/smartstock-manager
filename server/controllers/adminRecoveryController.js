"use strict";

const asyncHandler = require("express-async-handler");
const { query } = require("../config/db");
const { ensureAdminRecoverySchema } = require("../services/adminRecoveryService");

const deleteAdminAccount = asyncHandler(async (req, res) => {
  const adminId = String(req.params.adminId || "").trim();
  if (!adminId || adminId.length > 128) {
    return res.status(400).json({ message: "Provide a valid administrator account" });
  }

  await ensureAdminRecoverySchema(query);
  const { rows } = await query(
    `UPDATE users
     SET deleted_at = NOW(), deleted_by = $2
     WHERE id::text = $1 AND LOWER(role) = 'admin' AND deleted_at IS NULL
     RETURNING id::text AS "adminId", name, email, deleted_at AS "deletedAt"`,
    [adminId, String(req.user.id)],
  );
  const deleted = rows[0];
  if (!deleted) {
    return res.status(404).json({ message: "Active administrator account not found" });
  }

  const purgeAt = new Date(
    new Date(deleted.deletedAt).getTime() + 30 * 24 * 60 * 60 * 1000,
  ).toISOString();
  return res.json({
    success: true,
    admin: { ...deleted, purgeAt },
    storesRetained: true,
  });
});

const listDeletedAdmins = asyncHandler(async (_req, res) => {
  await ensureAdminRecoverySchema(query);
  const { rows } = await query(`
    SELECT id::text AS "adminId", name, email,
           deleted_at AS "deletedAt",
           deleted_at + INTERVAL '30 days' AS "purgeAt"
    FROM users
    WHERE LOWER(role) = 'admin'
      AND deleted_at IS NOT NULL
      AND deleted_at > NOW() - INTERVAL '30 days'
    ORDER BY deleted_at DESC
  `);
  return res.json({ admins: rows });
});

const restoreDeletedAdmin = asyncHandler(async (req, res) => {
  const adminId = String(req.body?.adminId || "").trim();
  if (!adminId || adminId.length > 128) {
    return res.status(400).json({ message: "Provide a valid administrator account" });
  }

  await ensureAdminRecoverySchema(query);
  const { rows } = await query(
    `UPDATE users
     SET deleted_at = NULL, deleted_by = NULL
     WHERE id::text = $1 AND LOWER(role) = 'admin'
       AND deleted_at IS NOT NULL
       AND deleted_at > NOW() - INTERVAL '30 days'
     RETURNING id::text AS "adminId", name, email`,
    [adminId],
  );
  if (!rows[0]) {
    return res.status(410).json({
      message: "This administrator account was not found or its 30-day recovery period has expired.",
    });
  }
  return res.json({ success: true, admin: rows[0] });
});

module.exports = {
  deleteAdminAccount,
  listDeletedAdmins,
  restoreDeletedAdmin,
};
