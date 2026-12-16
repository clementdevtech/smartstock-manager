CREATE TABLE IF NOT EXISTS smartstock_customer_credit_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  id_number TEXT NOT NULL,
  balance NUMERIC NOT NULL CHECK (balance >= 0),
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  due_date DATE NOT NULL,
  late_incident_count INTEGER NOT NULL DEFAULT 0,
  overdue_episode_open BOOLEAN NOT NULL DEFAULT FALSE,
  permanent_red BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (admin_id, store_id, id_number)
);

ALTER TABLE smartstock_customer_credit_accounts
  ADD COLUMN IF NOT EXISTS items JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS smartstock_customer_credit_accounts_due_idx
  ON smartstock_customer_credit_accounts (admin_id, store_id, due_date, balance);

CREATE TABLE IF NOT EXISTS smartstock_customer_credit_events (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  amount NUMERIC,
  balance_before NUMERIC,
  balance_after NUMERIC,
  payment_method TEXT,
  reference TEXT,
  reason TEXT,
  changes JSONB,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS smartstock_customer_credit_events_account_idx
  ON smartstock_customer_credit_events (admin_id, store_id, account_id, created_at DESC);
