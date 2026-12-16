ALTER TABLE smartstock_store_preferences
  DROP CONSTRAINT IF EXISTS smartstock_store_preferences_business_type_check;

ALTER TABLE smartstock_store_preferences
  ADD CONSTRAINT smartstock_store_preferences_business_type_check
  CHECK (business_type IN (
    'retail',
    'pharmacy',
    'restaurant',
    'hotel',
    'wholesale',
    'electronics',
    'hardware'
  ));
