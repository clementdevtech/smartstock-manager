CREATE TABLE IF NOT EXISTS smartstock_customer_receipts (
  id TEXT PRIMARY KEY,
  receipt_no TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  amount NUMERIC NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL,
  reference TEXT,
  paid_at TIMESTAMPTZ NOT NULL,
  created_by TEXT,
  receipt_snapshot JSONB NOT NULL,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (admin_id, store_id, receipt_no)
);

CREATE INDEX IF NOT EXISTS smartstock_customer_receipts_sale_idx
  ON smartstock_customer_receipts (admin_id, store_id, sale_id, paid_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS smartstock_sales_receipt_no_unique_idx
  ON smartstock_sales (admin_id, store_id, receipt_no)
  WHERE length(receipt_no) > 20;
