CREATE TABLE IF NOT EXISTS smartstock_stock_count_sessions (
  id UUID PRIMARY KEY,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  count_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'cancelled')),
  item_count INTEGER NOT NULL CHECK (item_count > 0),
  created_by TEXT NOT NULL,
  submitted_by TEXT,
  submitted_at TIMESTAMPTZ,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  rejected_by TEXT,
  rejected_at TIMESTAMPTZ,
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, admin_id, store_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS smartstock_stock_count_one_active_per_store_idx
  ON smartstock_stock_count_sessions (admin_id, store_id)
  WHERE status IN ('draft', 'pending_approval');

CREATE INDEX IF NOT EXISTS smartstock_stock_count_store_history_idx
  ON smartstock_stock_count_sessions (admin_id, store_id, created_at DESC);

CREATE TABLE IF NOT EXISTS smartstock_stock_count_entries (
  id UUID PRIMARY KEY,
  session_id UUID NOT NULL,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  item_name TEXT NOT NULL,
  stock_unit TEXT NOT NULL,
  system_quantity NUMERIC(14, 4) NOT NULL CHECK (system_quantity >= 0),
  counted_quantity NUMERIC(14, 4) CHECK (counted_quantity IS NULL OR counted_quantity >= 0),
  notes TEXT NOT NULL DEFAULT '',
  counted_by TEXT,
  counted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (session_id, admin_id, store_id)
    REFERENCES smartstock_stock_count_sessions (id, admin_id, store_id),
  UNIQUE (session_id, item_id),
  UNIQUE (id, session_id, admin_id, store_id)
);

CREATE INDEX IF NOT EXISTS smartstock_stock_count_entries_session_idx
  ON smartstock_stock_count_entries (admin_id, store_id, session_id, sku);

CREATE OR REPLACE FUNCTION smartstock_guard_stock_count_records()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status TEXT;
BEGIN
  IF TG_TABLE_NAME = 'smartstock_stock_count_sessions' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.status <> 'draft' THEN
        RAISE EXCEPTION 'Stock-count sessions must start as drafts';
      END IF;
      RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Stock-count sessions cannot be deleted';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.admin_id IS DISTINCT FROM OLD.admin_id
       OR NEW.store_id IS DISTINCT FROM OLD.store_id
       OR NEW.count_date IS DISTINCT FROM OLD.count_date
       OR NEW.item_count IS DISTINCT FROM OLD.item_count
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Stock-count session identity and snapshot metadata are immutable';
    END IF;
    IF NEW.status = OLD.status THEN
      RAISE EXCEPTION 'Stock-count sessions can only be updated during a status transition';
    ELSIF OLD.status = 'draft' AND NEW.status = 'pending_approval' THEN
      IF NEW.submitted_by IS NULL OR NEW.submitted_at IS NULL
         OR NEW.approved_by IS NOT NULL OR NEW.rejected_by IS NOT NULL
         OR NEW.decision_note IS NOT NULL THEN
        RAISE EXCEPTION 'Submitted stock counts require submission metadata';
      END IF;
    ELSIF OLD.status = 'draft' AND NEW.status = 'cancelled' THEN
      IF NEW.submitted_by IS NOT NULL OR NEW.approved_by IS NOT NULL OR NEW.rejected_by IS NOT NULL THEN
        RAISE EXCEPTION 'Cancelled stock counts cannot contain approval metadata';
      END IF;
    ELSIF OLD.status = 'pending_approval' AND NEW.status = 'approved' THEN
      IF NEW.approved_by IS NULL OR NEW.approved_at IS NULL OR NEW.rejected_by IS NOT NULL THEN
        RAISE EXCEPTION 'Approved stock counts require approval metadata';
      END IF;
      IF NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
         OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
        RAISE EXCEPTION 'Stock-count submission metadata is immutable';
      END IF;
    ELSIF OLD.status = 'pending_approval' AND NEW.status = 'rejected' THEN
      IF NEW.rejected_by IS NULL OR NEW.rejected_at IS NULL
         OR NULLIF(BTRIM(NEW.decision_note), '') IS NULL OR NEW.approved_by IS NOT NULL THEN
        RAISE EXCEPTION 'Rejected stock counts require a reason and rejection metadata';
      END IF;
      IF NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
         OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
        RAISE EXCEPTION 'Stock-count submission metadata is immutable';
      END IF;
    ELSE
      RAISE EXCEPTION 'Invalid stock-count session status transition';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT status
      INTO parent_status
      FROM smartstock_stock_count_sessions
     WHERE id = NEW.session_id
       AND admin_id = NEW.admin_id
       AND store_id = NEW.store_id;
  ELSE
    SELECT status
      INTO parent_status
      FROM smartstock_stock_count_sessions
     WHERE id = OLD.session_id
       AND admin_id = OLD.admin_id
       AND store_id = OLD.store_id;
  END IF;

  IF parent_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Stock-count entries can only change while the session is a draft';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stock-count snapshot entries cannot be deleted';
  END IF;
  IF TG_OP = 'UPDATE' AND (
       NEW.id IS DISTINCT FROM OLD.id
       OR NEW.session_id IS DISTINCT FROM OLD.session_id
       OR NEW.admin_id IS DISTINCT FROM OLD.admin_id
       OR NEW.store_id IS DISTINCT FROM OLD.store_id
       OR NEW.item_id IS DISTINCT FROM OLD.item_id
       OR NEW.sku IS DISTINCT FROM OLD.sku
       OR NEW.item_name IS DISTINCT FROM OLD.item_name
       OR NEW.stock_unit IS DISTINCT FROM OLD.stock_unit
       OR NEW.system_quantity IS DISTINCT FROM OLD.system_quantity
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
     ) THEN
    RAISE EXCEPTION 'Stock-count snapshot quantities and item identities are immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS smartstock_guard_stock_count_session
  ON smartstock_stock_count_sessions;
CREATE TRIGGER smartstock_guard_stock_count_session
  BEFORE INSERT OR UPDATE OR DELETE ON smartstock_stock_count_sessions
  FOR EACH ROW EXECUTE FUNCTION smartstock_guard_stock_count_records();

DROP TRIGGER IF EXISTS smartstock_guard_stock_count_entry
  ON smartstock_stock_count_entries;
CREATE TRIGGER smartstock_guard_stock_count_entry
  BEFORE INSERT OR UPDATE OR DELETE ON smartstock_stock_count_entries
  FOR EACH ROW EXECUTE FUNCTION smartstock_guard_stock_count_records();
