BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE "cafes"
  ADD COLUMN "province_code" VARCHAR(2),
  ADD CONSTRAINT "cafes_province_code_check" CHECK ("province_code" IN ('01', '48', '79'));

CREATE INDEX "idx_cafes_province_code" ON "cafes" ("province_code");

COMMIT;
