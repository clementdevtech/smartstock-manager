"use strict";

const defaultDatabase = require("../sqlite");
const defaultTenantQuery = (...args) =>
  require("../services/storeDatabase").queryForStore(...args);

function toIso(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

async function syncEmployees({
  database = defaultDatabase,
  tenantQuery = defaultTenantQuery,
  tenant,
} = {}) {
  const tenantFilter = tenant ? "AND adminId = ? AND storeId = ?" : "";
  const tenantParams = tenant ? [tenant.adminId, tenant.storeId] : [];
  const pending = database.all(
    `SELECT * FROM local_employees
     WHERE syncStatus = 'pending' ${tenantFilter}
     ORDER BY createdAt ASC
     LIMIT 500`,
    tenantParams
  );
  const tenants = new Map();

  for (const employee of pending) {
    const key = JSON.stringify([employee.adminId, employee.storeId]);
    if (!tenants.has(key)) {
      tenants.set(key, {
        adminId: String(employee.adminId),
        storeId: String(employee.storeId),
        employees: [],
      });
    }
    tenants.get(key).employees.push(employee);
  }
  if (tenant) {
    const key = JSON.stringify([String(tenant.adminId), String(tenant.storeId)]);
    if (!tenants.has(key)) {
      tenants.set(key, {
        adminId: String(tenant.adminId),
        storeId: String(tenant.storeId),
        employees: [],
      });
    }
  }

  let successful = true;
  for (const group of tenants.values()) {
    for (const employee of group.employees) {
      try {
        const result = await tenantQuery(
          group.adminId,
          group.storeId,
          `INSERT INTO smartstock_employees (
             id, full_name, phone, email, position, admin_id, store_id, created_at,
             deleted_at, deleted_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (id) DO UPDATE SET
             full_name = EXCLUDED.full_name,
             phone = EXCLUDED.phone,
             email = EXCLUDED.email,
             position = EXCLUDED.position,
             deleted_at = EXCLUDED.deleted_at,
             deleted_by = EXCLUDED.deleted_by
           WHERE smartstock_employees.admin_id = EXCLUDED.admin_id
             AND smartstock_employees.store_id = EXCLUDED.store_id
           RETURNING id`,
          [
            employee.id,
            employee.full_name,
            employee.phone,
            employee.email,
            employee.position,
            group.adminId,
            group.storeId,
            toIso(employee.createdAt),
            employee.deletedAt || null,
            employee.deletedBy || null,
          ]
        );
        if (!result.rows.length) {
          throw new Error("Employee ID belongs to another tenant");
        }
        database.run(
          `UPDATE local_employees
           SET syncStatus = 'synced', retryCount = 0, syncedAt = CURRENT_TIMESTAMP
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [employee.id, group.adminId, group.storeId]
        );
      } catch (error) {
        successful = false;
        database.run(
          `UPDATE local_employees
           SET retryCount = retryCount + 1
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [employee.id, group.adminId, group.storeId]
        );
        console.warn(
          "Employee sync deferred:",
          error.code || "database unavailable"
        );
      }
    }

    try {
      const remote = await tenantQuery(
        group.adminId,
        group.storeId,
        `SELECT id::text AS id, full_name, phone, email, position,
                admin_id, store_id, created_at, deleted_at, deleted_by
         FROM smartstock_employees
         WHERE admin_id = $1 AND store_id = $2
         ORDER BY created_at DESC`,
        [group.adminId, group.storeId]
      );
      for (const employee of remote.rows) {
        database.run(
          `INSERT INTO local_employees (
             id, full_name, phone, email, position, adminId, storeId,
             syncStatus, retryCount, createdAt, updatedAt, syncedAt,
             deletedAt, deletedBy
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'synced', 0, ?, ?, CURRENT_TIMESTAMP, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             full_name = excluded.full_name,
             phone = excluded.phone,
             email = excluded.email,
             position = excluded.position,
             updatedAt = excluded.updatedAt,
             syncedAt = CURRENT_TIMESTAMP,
             deletedAt = excluded.deletedAt,
             deletedBy = excluded.deletedBy
           WHERE local_employees.adminId = excluded.adminId
             AND local_employees.storeId = excluded.storeId
             AND local_employees.syncStatus = 'synced'`,
          [
            String(employee.id),
            employee.full_name,
            employee.phone,
            employee.email,
            employee.position,
            String(employee.admin_id),
            String(employee.store_id),
            toIso(employee.created_at),
            toIso(employee.created_at),
            employee.deleted_at ? toIso(employee.deleted_at) : null,
            employee.deleted_by || null,
          ]
        );
      }
    } catch (error) {
      successful = false;
      console.warn(
        "Employee download deferred:",
        error.code || "database unavailable"
      );
    }
  }

  return successful;
}

module.exports = syncEmployees;
