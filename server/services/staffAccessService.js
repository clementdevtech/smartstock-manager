const defaultQuery = (...args) => require("../config/db").query(...args);
const readyQueryFunctions = new WeakSet();

async function ensureStaffAccessTable(queryFn = defaultQuery) {
  if (readyQueryFunctions.has(queryFn)) return;

  await queryFn(`
    CREATE TABLE IF NOT EXISTS smartstock_staff_access (
      user_id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('employee', 'store_manager')),
      permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      deleted_at TIMESTAMPTZ,
      deleted_by TEXT
    )
  `);
  await queryFn(`
    ALTER TABLE smartstock_staff_access
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_by TEXT
  `);
  await queryFn(`
    CREATE INDEX IF NOT EXISTS idx_smartstock_staff_access_tenant
    ON smartstock_staff_access (admin_id, store_id)
  `);
  await queryFn(`
    CREATE INDEX IF NOT EXISTS idx_smartstock_staff_access_deleted_at
    ON smartstock_staff_access (deleted_at)
    WHERE deleted_at IS NOT NULL
  `);
  readyQueryFunctions.add(queryFn);
}

module.exports = { ensureStaffAccessTable };
