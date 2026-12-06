"use strict";

const defaultDatabase = require("../sqlite");
const defaultDatabaseConfig = require("../config/db");
const { ensureStaffAccessTable } = require("../services/staffAccessService");

async function syncStaffAccounts({
  database = defaultDatabase,
  databaseConfig = defaultDatabaseConfig,
  tenant,
} = {}) {
  if (!databaseConfig.dbStatus().connected) return false;

  const { query, getPool } = databaseConfig;
  await ensureStaffAccessTable(query);

  const tenantFilter = tenant ? "AND adminId = ? AND storeId = ?" : "";
  const params = tenant ? [tenant.adminId, tenant.storeId] : [];
  const pending = database.all(
    `SELECT id, postgresId, email, password, name, staffRole, permissions,
            adminId, storeId
     FROM local_users
     WHERE syncStatus = 'pending'
       AND staffRole IN ('employee', 'store_manager')
       ${tenantFilter}
     ORDER BY createdAt ASC
     LIMIT 200`,
    params
  );

  let successful = true;
  for (const staff of pending) {
    let client;
    try {
      client = await getPool().connect();
      await client.query("BEGIN");
      const existing = await client.query(
        `SELECT u.id::text AS id, sa.admin_id, sa.store_id
         FROM users u
         LEFT JOIN smartstock_staff_access sa ON sa.user_id = u.id::text
         WHERE LOWER(u.email) = $1
         LIMIT 1
         FOR UPDATE OF u`,
        [staff.email]
      );

      let postgresId;
      if (existing.rowCount) {
        const row = existing.rows[0];
        const sameAccount =
          staff.postgresId === row.id &&
          String(row.admin_id) === String(staff.adminId) &&
          String(row.store_id) === String(staff.storeId);
        if (!sameAccount) {
          await client.query("ROLLBACK");
          database.run(
            `UPDATE local_users SET syncStatus = 'conflict'
             WHERE id = ? AND adminId = ? AND storeId = ?`,
            [staff.id, String(staff.adminId), String(staff.storeId)]
          );
          successful = false;
          continue;
        }

        await client.query(
          `UPDATE users SET name = $1, password = $2
           WHERE id::text = $3`,
          [staff.name, staff.password, row.id]
        );
        await client.query(
          `UPDATE smartstock_staff_access
           SET role = $1, permissions = $2::jsonb
           WHERE user_id = $3 AND admin_id = $4 AND store_id = $5`,
          [
            staff.staffRole,
            staff.permissions || "[]",
            row.id,
            String(staff.adminId),
            String(staff.storeId),
          ]
        );
        postgresId = row.id;
      } else {
        if (staff.postgresId) {
          throw Object.assign(new Error("Staff account is missing from PostgreSQL"), {
            code: "STAFF_ACCOUNT_MISSING",
          });
        }
        const inserted = await client.query(
          `INSERT INTO users (name, email, password, role)
           VALUES ($1, $2, $3, 'user')
           RETURNING id::text AS id`,
          [staff.name, staff.email, staff.password]
        );
        postgresId = inserted.rows[0].id;
        await client.query(
          `INSERT INTO smartstock_staff_access
             (user_id, admin_id, store_id, role, permissions)
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [
            postgresId,
            String(staff.adminId),
            String(staff.storeId),
            staff.staffRole,
            staff.permissions || "[]",
          ]
        );
      }

      await client.query("COMMIT");
      database.run(
        `UPDATE local_users
         SET postgresId = ?, syncStatus = 'synced', updatedAt = CURRENT_TIMESTAMP
         WHERE id = ? AND adminId = ? AND storeId = ?`,
        [postgresId, staff.id, String(staff.adminId), String(staff.storeId)]
      );
    } catch (error) {
      successful = false;
      if (client) await client.query("ROLLBACK").catch(() => {});
      if (error.code === "23505" || error.code === "STAFF_ACCOUNT_MISSING") {
        database.run(
          `UPDATE local_users SET syncStatus = 'conflict'
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [staff.id, String(staff.adminId), String(staff.storeId)]
        );
      }
      console.warn("Employee account sync deferred:", error.code || "database error");
    } finally {
      client?.release();
    }
  }

  return successful;
}

module.exports = syncStaffAccounts;
