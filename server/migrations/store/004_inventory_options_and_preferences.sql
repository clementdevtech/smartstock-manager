ALTER TABLE items
  ADD COLUMN IF NOT EXISTS units_per_package NUMERIC(14, 4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS package_unit TEXT,
  ADD COLUMN IF NOT EXISTS min_sale_qty NUMERIC(14, 4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS sale_step NUMERIC(14, 4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS storage_location TEXT;

CREATE TABLE IF NOT EXISTS smartstock_store_preferences (
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  business_type TEXT NOT NULL DEFAULT 'retail'
    CHECK (business_type IN ('retail', 'pharmacy', 'restaurant', 'hotel', 'wholesale', 'electronics', 'hardware')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (admin_id, store_id)
);
