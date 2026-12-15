ALTER TABLE smartstock_employees
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by TEXT;

CREATE INDEX IF NOT EXISTS smartstock_employees_deleted_at_idx
  ON smartstock_employees (deleted_at)
  WHERE deleted_at IS NOT NULL;

ALTER TABLE smartstock_staff_accounts
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by TEXT;

CREATE INDEX IF NOT EXISTS smartstock_staff_accounts_deleted_at_idx
  ON smartstock_staff_accounts (deleted_at)
  WHERE deleted_at IS NOT NULL;
