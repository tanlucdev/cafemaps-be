ALTER TABLE "cafe_detail_payments"
ADD COLUMN "next_reconcile_at" TIMESTAMPTZ(6);

UPDATE "cafe_detail_payments"
SET "next_reconcile_at" = now()
WHERE "paid_at" IS NULL
  AND "offer_released_at" IS NULL
  AND "payment_link_id" NOT LIKE 'mock:%';

CREATE INDEX "cafe_detail_payments_reconcile_due_idx"
ON "cafe_detail_payments" ("next_reconcile_at")
WHERE "next_reconcile_at" IS NOT NULL;
