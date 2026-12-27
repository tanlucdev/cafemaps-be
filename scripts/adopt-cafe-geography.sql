\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public;
LOCK TABLE "cafes" IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "_prisma_migrations"
    WHERE migration_name = '20261206100000_add_cafe_geography'
      AND checksum = '3102dee273dcf605bf0f861b2dcbd0ca9eaf9de231d4c6ce2d1c0f43775011f2'
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "_prisma_migrations"
    WHERE migration_name IN ('20261225120000_add_cafe_province_code',
                             '20261225121000_preserve_existing_cafe_province_codes')
      AND rolled_back_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Expected completed geography migration and pending province migrations';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'cafes' AND column_name = 'province_code'
      AND data_type = 'character varying' AND character_maximum_length = 2
      AND is_nullable = 'YES' AND column_default IS NULL
  ) THEN
    RAISE EXCEPTION 'Expected nullable cafes.province_code VARCHAR(2) with no default';
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS "idx_cafes_province_code" ON "cafes" ("province_code");
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index
    WHERE indexrelid = 'public.idx_cafes_province_code'::regclass AND indisvalid
      AND pg_get_indexdef(indexrelid) =
        'CREATE INDEX idx_cafes_province_code ON public.cafes USING btree (province_code)'
  ) THEN
    RAISE EXCEPTION 'Unexpected idx_cafes_province_code definition';
  END IF;
END;
$$;
\ir ../prisma/migrations/20261225121000_preserve_existing_cafe_province_codes/migration.sql
COMMIT;
