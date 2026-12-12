CREATE TABLE smartstock_sales (
  sale_id TEXT PRIMARY KEY,
  receipt_no TEXT NOT NULL,
  items JSONB NOT NULL,
  subtotal NUMERIC NOT NULL,
  discount_amount NUMERIC NOT NULL,
  tax_rate NUMERIC NOT NULL,
  tax NUMERIC NOT NULL,
  total NUMERIC NOT NULL,
  cost_of_goods NUMERIC NOT NULL,
  gross_profit NUMERIC NOT NULL,
  currency CHAR(3) NOT NULL,
  payment_method TEXT NOT NULL,
  payment_status TEXT NOT NULL,
  amount_paid NUMERIC NOT NULL,
  customer_name TEXT NOT NULL,
  customer_id TEXT,
  cashier_id TEXT,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  sale_date TIMESTAMPTZ NOT NULL,
  voided BOOLEAN NOT NULL DEFAULT FALSE,
  payment_intent_id TEXT,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX smartstock_sales_store_date_idx
  ON smartstock_sales (admin_id, store_id, sale_date DESC);
CREATE INDEX smartstock_sales_pending_payment_idx
  ON smartstock_sales (admin_id, store_id, payment_status)
  WHERE payment_status = 'pending' AND voided = false;
