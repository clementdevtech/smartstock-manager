CREATE TABLE IF NOT EXISTS smartstock_scanner_history (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  scan_type TEXT NOT NULL
    CHECK (scan_type IN ('search', 'identify', 'text', 'translate', 'barcode', 'document')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  processing_status TEXT NOT NULL
    CHECK (processing_status IN ('captured', 'complete', 'failed', 'no_result', 'discarded')),
  ocr_text TEXT NOT NULL DEFAULT '',
  barcode_value TEXT NOT NULL DEFAULT '',
  object_summary TEXT NOT NULL DEFAULT '',
  ai_description TEXT NOT NULL DEFAULT '',
  translation_text TEXT NOT NULL DEFAULT '',
  UNIQUE (admin_id, store_id, id)
);

CREATE INDEX IF NOT EXISTS idx_scanner_history_tenant_updated
  ON smartstock_scanner_history (admin_id, store_id, updated_at DESC);
