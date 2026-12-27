-- Geography imports use two-digit codes beyond the three public discovery filters.
ALTER TABLE "cafes"
  DROP CONSTRAINT IF EXISTS "cafes_province_code_check",
  ADD CONSTRAINT "cafes_province_code_check" CHECK ("province_code" ~ '^[0-9]{2}$');
