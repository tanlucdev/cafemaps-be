CREATE TABLE "cafe_street_cache" (
  "key" TEXT PRIMARY KEY,
  "geometry" TEXT,
  "expires_at" TIMESTAMPTZ NOT NULL
);

CREATE INDEX "cafe_street_cache_expires_at_idx" ON "cafe_street_cache" ("expires_at");

CREATE TABLE "cafe_street_lookup_gate" (
  "provider" TEXT PRIMARY KEY,
  "active_key" TEXT,
  "lease_id" UUID NOT NULL,
  "available_at" TIMESTAMPTZ NOT NULL
);
