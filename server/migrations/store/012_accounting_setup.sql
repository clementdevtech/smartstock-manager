CREATE TABLE IF NOT EXISTS smartstock_accounting_setup (
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  financial_year_start DATE,
  financial_year_end DATE,
  reporting_currency CHAR(3),
  accounting_method TEXT CHECK (accounting_method IN ('cash', 'accrual')),
  has_multiple_cash_accounts BOOLEAN,
  uses_bank_accounts BOOLEAN,
  uses_mobile_money_accounts BOOLEAN,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (admin_id, store_id),
  CHECK (
    financial_year_start IS NULL
    OR financial_year_end IS NULL
    OR financial_year_start <= financial_year_end
  )
);

CREATE TABLE IF NOT EXISTS smartstock_accounting_opening_balance_batches (
  id UUID PRIMARY KEY,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  effective_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected')),
  entered_by TEXT NOT NULL,
  submitted_by TEXT,
  submitted_at TIMESTAMPTZ,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, admin_id, store_id)
);

CREATE INDEX IF NOT EXISTS smartstock_accounting_opening_batches_store_idx
  ON smartstock_accounting_opening_balance_batches
    (admin_id, store_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS smartstock_accounting_one_active_opening_batch_idx
  ON smartstock_accounting_opening_balance_batches (admin_id, store_id)
  WHERE status IN ('draft', 'pending_approval');

CREATE TABLE IF NOT EXISTS smartstock_accounting_opening_balance_lines (
  id UUID PRIMARY KEY,
  batch_id UUID NOT NULL,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  account_key TEXT NOT NULL CHECK (account_key IN (
    'cash_on_hand', 'bank_account', 'mpesa_account', 'other_mobile_money',
    'customer_receivables', 'inventory', 'furniture_equipment', 'vehicles',
    'buildings_property', 'other_assets', 'supplier_payables',
    'customer_deposits', 'loans', 'taxes_payable', 'employee_liabilities',
    'other_liabilities', 'owner_capital', 'owner_contributions',
    'owner_drawings', 'retained_earnings', 'other_equity'
  )),
  account_name TEXT NOT NULL,
  response_status TEXT NOT NULL
    CHECK (response_status IN ('provided', 'not_applicable')),
  debit_amount NUMERIC(18, 2),
  credit_amount NUMERIC(18, 2),
  description TEXT NOT NULL DEFAULT '',
  supporting_reference TEXT NOT NULL DEFAULT '',
  entered_by TEXT NOT NULL,
  modified_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (batch_id, admin_id, store_id)
    REFERENCES smartstock_accounting_opening_balance_batches (id, admin_id, store_id)
    ON DELETE CASCADE,
  CHECK (
    (
      response_status = 'not_applicable'
      AND debit_amount IS NULL
      AND credit_amount IS NULL
    )
    OR
    (
      response_status = 'provided'
      AND debit_amount IS NOT NULL
      AND credit_amount IS NOT NULL
      AND debit_amount >= 0
      AND credit_amount >= 0
      AND NOT (debit_amount > 0 AND credit_amount > 0)
    )
  )
);

CREATE INDEX IF NOT EXISTS smartstock_accounting_opening_lines_batch_idx
  ON smartstock_accounting_opening_balance_lines
    (admin_id, store_id, batch_id, account_key);

CREATE OR REPLACE FUNCTION smartstock_guard_approved_opening_balance()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  opening_status TEXT;
BEGIN
  IF TG_TABLE_NAME = 'smartstock_accounting_opening_balance_batches' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.status <> 'draft' THEN
        RAISE EXCEPTION 'Opening balance batches must start as drafts';
      END IF;
      RETURN NEW;
    END IF;

    opening_status := OLD.status;
    IF TG_OP = 'UPDATE' AND NEW.status = 'approved'
       AND OLD.status <> 'pending_approval' THEN
      RAISE EXCEPTION 'Only submitted opening balances can be approved';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.status = 'pending_approval'
       AND OLD.status NOT IN ('draft', 'rejected') THEN
      RAISE EXCEPTION 'Only draft opening balances can be submitted';
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.status = 'pending_approval'
       AND NEW.status NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'Submitted opening balances require an approval decision';
    END IF;
    IF TG_OP = 'DELETE' AND OLD.status NOT IN ('draft', 'rejected') THEN
      RAISE EXCEPTION 'Submitted opening balances cannot be deleted';
    END IF;
  ELSE
    IF TG_OP = 'INSERT' THEN
      SELECT status
        INTO opening_status
        FROM smartstock_accounting_opening_balance_batches
       WHERE id = NEW.batch_id
         AND admin_id = NEW.admin_id
         AND store_id = NEW.store_id;
    ELSE
      SELECT status
        INTO opening_status
        FROM smartstock_accounting_opening_balance_batches
       WHERE id = OLD.batch_id
         AND admin_id = OLD.admin_id
         AND store_id = OLD.store_id;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'smartstock_accounting_opening_balance_batches'
     AND opening_status = 'approved' THEN
    RAISE EXCEPTION 'Approved opening balances are immutable';
  END IF;
  IF TG_TABLE_NAME = 'smartstock_accounting_opening_balance_lines'
     AND opening_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Opening balance entries can only change while the batch is a draft';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS smartstock_guard_approved_opening_batch
  ON smartstock_accounting_opening_balance_batches;
CREATE TRIGGER smartstock_guard_approved_opening_batch
  BEFORE UPDATE OR DELETE ON smartstock_accounting_opening_balance_batches
  FOR EACH ROW EXECUTE FUNCTION smartstock_guard_approved_opening_balance();

DROP TRIGGER IF EXISTS smartstock_guard_approved_opening_line
  ON smartstock_accounting_opening_balance_lines;
CREATE TRIGGER smartstock_guard_approved_opening_line
  BEFORE INSERT OR UPDATE OR DELETE ON smartstock_accounting_opening_balance_lines
  FOR EACH ROW EXECUTE FUNCTION smartstock_guard_approved_opening_balance();
