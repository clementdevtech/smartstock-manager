CREATE TABLE IF NOT EXISTS smartstock_employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  position TEXT,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS smartstock_employees_store_created_idx
  ON smartstock_employees (admin_id, store_id, created_at DESC);

CREATE TABLE IF NOT EXISTS smartstock_expenses (
  id TEXT PRIMARY KEY,
  expense_type TEXT NOT NULL,
  name TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'KES',
  due_date DATE,
  paid_at TIMESTAMPTZ,
  payment_method TEXT,
  supplier_name TEXT,
  is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  recurrence_interval TEXT,
  next_due_date DATE,
  parent_expense_id TEXT,
  period_key TEXT,
  notes TEXT,
  employee_id TEXT,
  advance_balance NUMERIC,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS smartstock_expenses_store_due_idx
  ON smartstock_expenses (admin_id, store_id, due_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS smartstock_expenses_period_uq
  ON smartstock_expenses (admin_id, store_id, parent_expense_id, period_key)
  WHERE parent_expense_id IS NOT NULL AND period_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS smartstock_supplier_payments (
  id TEXT PRIMARY KEY,
  supplier_name TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'KES',
  payment_method TEXT NOT NULL,
  reference TEXT,
  notes TEXT,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  created_by TEXT
);

CREATE INDEX IF NOT EXISTS smartstock_supplier_payments_store_paid_idx
  ON smartstock_supplier_payments (admin_id, store_id, paid_at DESC);

CREATE TABLE IF NOT EXISTS smartstock_sales_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period TEXT NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly')),
  target_amount NUMERIC NOT NULL,
  baseline_avg NUMERIC NOT NULL DEFAULT 0,
  growth_factor NUMERIC NOT NULL DEFAULT 0,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  valid_from DATE NOT NULL,
  valid_to DATE NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS smartstock_sales_targets_store_active_idx
  ON smartstock_sales_targets (admin_id, store_id, period, generated_at DESC);
