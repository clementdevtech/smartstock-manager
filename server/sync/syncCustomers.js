const defaultQuery = (...args) => require("../config/db").query(...args);

const MAX_RETRIES = 5;

async function ensureCloudTable(queryFn) {
  await queryFn(`
    CREATE TABLE IF NOT EXISTS smartstock_customers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      notes TEXT,
      admin_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await queryFn(`
    CREATE INDEX IF NOT EXISTS idx_smartstock_customers_tenant
    ON smartstock_customers (admin_id, store_id, name)
  `);
}

function toIso(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

async function syncCustomers({ database, queryFn = defaultQuery, tenant } = {}) {
  const localDb = database || require("../sqlite");

  try {
    await queryFn("SELECT 1");
    await ensureCloudTable(queryFn);
  } catch {
    return false;
  }

  const pending = tenant
    ? localDb.all(
        `SELECT * FROM local_customers
         WHERE adminId = ? AND storeId = ? AND syncStatus = 'pending'
           AND COALESCE(retryCount, 0) < ?
         ORDER BY updatedAt ASC`,
        [tenant.adminId, tenant.storeId, MAX_RETRIES]
      )
    : localDb.all(
        `SELECT * FROM local_customers
         WHERE syncStatus = 'pending' AND COALESCE(retryCount, 0) < ?
         ORDER BY updatedAt ASC`,
        [MAX_RETRIES]
      );

  for (const customer of pending) {
    try {
      const result = await queryFn(
        `INSERT INTO smartstock_customers (
           id, name, phone, email, notes, admin_id, store_id, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           phone = EXCLUDED.phone,
           email = EXCLUDED.email,
           notes = EXCLUDED.notes,
           updated_at = EXCLUDED.updated_at,
           synced_at = NOW()
         WHERE smartstock_customers.admin_id = EXCLUDED.admin_id
           AND smartstock_customers.store_id = EXCLUDED.store_id
           AND smartstock_customers.updated_at <= EXCLUDED.updated_at
         RETURNING id`,
        [
          customer.id,
          customer.name,
          customer.phone,
          customer.email,
          customer.notes,
          customer.adminId,
          customer.storeId,
          toIso(customer.createdAt),
          toIso(customer.updatedAt),
        ]
      );
      if (!result.rows.length) {
        throw new Error("Customer sync conflicted with a newer or differently scoped record");
      }

      localDb.run(
        `UPDATE local_customers
         SET postgres_id = ?, syncStatus = 'synced', retryCount = 0,
             syncedAt = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [result.rows[0].id, customer.id]
      );
    } catch (error) {
      const retries = Number(customer.retryCount || 0) + 1;
      localDb.run(
        `UPDATE local_customers
         SET retryCount = ?, syncStatus = ?
         WHERE id = ?`,
        [retries, retries >= MAX_RETRIES ? "failed" : "pending", customer.id]
      );
      console.error(`Customer sync failed for ${customer.id}:`, error.message);
    }
  }

  if (!tenant) return true;

  try {
    const remote = await queryFn(
      `SELECT id, name, phone, email, notes, admin_id, store_id, created_at, updated_at
       FROM smartstock_customers
       WHERE admin_id = $1 AND store_id = $2
       ORDER BY name`,
      [tenant.adminId, tenant.storeId]
    );

    for (const customer of remote.rows) {
      const createdAt = toIso(customer.created_at);
      const updatedAt = toIso(customer.updated_at);
      localDb.run(
        `INSERT INTO local_customers (
           id, postgres_id, name, phone, email, notes, adminId, storeId,
           syncStatus, retryCount, createdAt, updatedAt, syncedAt
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
           postgres_id = excluded.postgres_id,
           name = excluded.name,
           phone = excluded.phone,
           email = excluded.email,
           notes = excluded.notes,
           updatedAt = excluded.updatedAt,
           syncedAt = CURRENT_TIMESTAMP
         WHERE local_customers.syncStatus = 'synced'
           AND excluded.updatedAt > local_customers.updatedAt`,
        [
          customer.id,
          customer.id,
          customer.name,
          customer.phone,
          customer.email,
          customer.notes,
          customer.admin_id,
          customer.store_id,
          createdAt,
          updatedAt,
        ]
      );
    }
  } catch (error) {
    console.warn("Customer download sync deferred:", error.message);
    return false;
  }

  return true;
}

module.exports = syncCustomers;
