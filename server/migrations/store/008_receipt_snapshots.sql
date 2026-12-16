ALTER TABLE smartstock_sales
  ADD COLUMN IF NOT EXISTS receipt_snapshot JSONB;
