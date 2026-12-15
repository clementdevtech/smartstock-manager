"use strict";

const database = require("../sqlite");
const { query, getPool, dbStatus } = require("../config/db");
const storeDatabase = require("./storeDatabase");
const { ensureStaffAccessTable } = require("./staffAccessService");

async function purgeExpiredStaffRecords() {
  const localUsers = database.run(
    `DELETE FROM local_users
     WHERE deletedAt IS NOT NULL
       AND deletedAt <= datetime('now', '-30 days')
       AND syncStatus = 'deleted'`,
  );
  const localEmployees = database.run(
    `DELETE FROM local_employees
     WHERE deletedAt IS NOT NULL
       AND deletedAt <= datetime('now', '-30 days')
       AND syncStatus = 'synced'`,
  );
  if (!dbStatus().connected) {
    return {
      staffAccounts: localUsers.changes,
      employeeRecords: localEmployees.changes,
    };
  }

  await ensureStaffAccessTable(query);
  const { rows: expiredAccounts } = await query(`
    SELECT sa.user_id, sa.admin_id, sa.store_id, sa.role, u.email
    FROM smartstock_staff_access sa
    JOIN users u ON u.id::text = sa.user_id
    WHERE sa.deleted_at <= NOW() - INTERVAL '30 days'
    ORDER BY sa.deleted_at ASC
  `);

  let purgedAccounts = localUsers.changes;
  for (const account of expiredAccounts) {
    let client;
    try {
      if (account.role === "store_manager") {
        await storeDatabase.queryForStore(
          account.admin_id,
          account.store_id,
          `DELETE FROM smartstock_staff_accounts
           WHERE admin_id = $1 AND store_id = $2 AND email = $3
             AND deleted_at <= NOW() - INTERVAL '30 days'`,
          [account.admin_id, account.store_id, account.email.toLowerCase()],
        );
      }

      client = await getPool().connect();
      await client.query("BEGIN");
      const current = await client.query(
        `SELECT user_id
         FROM smartstock_staff_access
         WHERE user_id = $1 AND admin_id = $2 AND store_id = $3
           AND deleted_at <= NOW() - INTERVAL '30 days'
         FOR UPDATE`,
        [account.user_id, account.admin_id, account.store_id],
      );
      if (current.rowCount) {
        await client.query(
          `DELETE FROM smartstock_staff_access
           WHERE user_id = $1 AND admin_id = $2 AND store_id = $3`,
          [account.user_id, account.admin_id, account.store_id],
        );
        await client.query(
          `DELETE FROM users
           WHERE id::text = $1 AND role = 'user'
             AND NOT EXISTS (
               SELECT 1 FROM smartstock_staff_access WHERE user_id = $1
             )`,
          [account.user_id],
        );
      }
      await client.query("COMMIT");
      if (current.rowCount) {
        database.run(
          `DELETE FROM local_users
           WHERE postgresId = ? AND adminId = ? AND storeId = ?`,
          [account.user_id, String(account.admin_id), String(account.store_id)],
        );
        purgedAccounts += 1;
      }
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      console.error("Expired staff account purge failed", {
        userId: account.user_id,
        storeId: account.store_id,
        code: error.code || "database error",
        message: error.message,
      });
    } finally {
      client?.release();
    }
  }

  const { rows: stores } = await query(`
    SELECT id::text AS store_id, admin_id::text AS admin_id
    FROM stores
    ORDER BY id
  `);
  let purgedEmployees = localEmployees.changes;
  for (const store of stores) {
    try {
      if (!(await storeDatabase.isStoreDatabaseConfigured(store.admin_id, store.store_id))) {
        continue;
      }
      const result = await storeDatabase.queryForStore(
        store.admin_id,
        store.store_id,
        `DELETE FROM smartstock_employees
         WHERE admin_id = $1 AND store_id = $2
           AND deleted_at <= NOW() - INTERVAL '30 days'
         RETURNING id::text AS id`,
        [store.admin_id, store.store_id],
      );
      for (const employee of result.rows) {
        database.run(
          `DELETE FROM local_employees
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [employee.id, store.admin_id, store.store_id],
        );
      }
      purgedEmployees += result.rowCount;
    } catch (error) {
      console.error("Expired employee record purge failed", {
        storeId: store.store_id,
        code: error.code || "database error",
        message: error.message,
      });
    }
  }

  return { staffAccounts: purgedAccounts, employeeRecords: purgedEmployees };
}

module.exports = { purgeExpiredStaffRecords };
