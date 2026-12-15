"use strict";

const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");

const defaultQuery = (...args) => require("../config/db").query(...args);
const defaultGetPool = () => require("../config/db").getPool();
const readyQueryFunctions = new WeakSet();

async function ensureAdminRecoverySchema(queryFn = defaultQuery) {
  if (readyQueryFunctions.has(queryFn)) return;

  await queryFn(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_by TEXT
  `);
  await queryFn(`
    CREATE INDEX IF NOT EXISTS idx_users_deleted_admins
    ON users (deleted_at)
    WHERE deleted_at IS NOT NULL AND LOWER(role) = 'admin'
  `);
  readyQueryFunctions.add(queryFn);
}

async function purgeExpiredAdminAccounts({
  queryFn = defaultQuery,
  getPoolFn = defaultGetPool,
} = {}) {
  await ensureAdminRecoverySchema(queryFn);
  const { rows } = await queryFn(`
    SELECT id::text AS id, email
    FROM users
    WHERE LOWER(role) = 'admin'
      AND deleted_at <= NOW() - INTERVAL '30 days'
    ORDER BY deleted_at ASC
  `);

  let purged = 0;
  for (const account of rows) {
    let client;
    try {
      client = await getPoolFn().connect();
      await client.query("BEGIN");
      const current = await client.query(
        `SELECT id::text AS id, email
         FROM users
         WHERE id::text = $1 AND LOWER(role) = 'admin'
           AND deleted_at <= NOW() - INTERVAL '30 days'
         FOR UPDATE`,
        [String(account.id)],
      );
      if (!current.rowCount) {
        await client.query("COMMIT");
        continue;
      }

      const email = current.rows[0].email;
      const anonymizedEmail = `deleted-admin-${crypto
        .createHash("sha256")
        .update(String(account.id))
        .digest("hex")}@invalid.local`;
      const password = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 12);
      await client.query(
        "DELETE FROM licensed_users WHERE LOWER(email) = LOWER($1)",
        [email],
      );
      await client.query(
        `UPDATE product_keys
         SET used = false, assigned_email = NULL
         WHERE LOWER(assigned_email) = LOWER($1)`,
        [email],
      );
      await client.query(
        `UPDATE users
         SET email = $1, name = 'Deleted administrator', phone = NULL, password = $2,
             reset_password_token = NULL, reset_password_expire = NULL
         WHERE id::text = $3`,
        [anonymizedEmail, password, String(account.id)],
      );
      await client.query("COMMIT");
      purged += 1;
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("Expired administrator account purge failed", {
        adminId: String(account.id),
        code: error.code || "database error",
        message: error.message,
      });
    } finally {
      client?.release();
    }
  }

  return purged;
}

module.exports = {
  ensureAdminRecoverySchema,
  purgeExpiredAdminAccounts,
};
