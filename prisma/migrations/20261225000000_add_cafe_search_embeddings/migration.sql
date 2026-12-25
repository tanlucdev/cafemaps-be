CREATE TABLE "cafe_search_embeddings" (
  "cafe_id" UUID NOT NULL PRIMARY KEY,
  "model" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "embedding" DOUBLE PRECISION[] NOT NULL
);
