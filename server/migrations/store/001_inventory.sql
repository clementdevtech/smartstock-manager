CREATE TABLE items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku TEXT NOT NULL,
  barcode TEXT,
  name TEXT NOT NULL,
  category TEXT,
  unit TEXT NOT NULL DEFAULT 'pcs',
  cost_price NUMERIC(14, 4) NOT NULL DEFAULT 0,
  wholesale_price NUMERIC(14, 4) NOT NULL DEFAULT 0,
  retail_price NUMERIC(14, 4) NOT NULL DEFAULT 0,
  stock_unit TEXT NOT NULL DEFAULT 'pcs',
  selling_unit TEXT NOT NULL DEFAULT 'pcs',
  quantity NUMERIC(14, 4) NOT NULL DEFAULT 0,
  low_stock_threshold NUMERIC(14, 4) NOT NULL DEFAULT 5,
  batch_number TEXT,
  expiry_date DATE,
  supplier JSONB NOT NULL DEFAULT '{}'::jsonb,
  image_url TEXT NOT NULL DEFAULT '',
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  created_by TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  last_device_id TEXT,
  deleted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (admin_id, store_id, sku)
);

CREATE INDEX items_store_updated_idx
  ON items (admin_id, store_id, updated_at DESC);
CREATE INDEX items_store_barcode_idx
  ON items (admin_id, store_id, barcode)
  WHERE barcode IS NOT NULL;
