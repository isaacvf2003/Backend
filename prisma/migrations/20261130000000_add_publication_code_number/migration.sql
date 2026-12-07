-- Add unique sequential codeNumber to publications (idempotent backfill ordered chronologically)
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "codeNumber" INTEGER;

CREATE SEQUENCE IF NOT EXISTS "publications_codeNumber_seq";

WITH ordered AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY "createdAt" ASC, id ASC) AS rn
  FROM "publications"
  WHERE "codeNumber" IS NULL
)
UPDATE "publications" p
SET "codeNumber" = ordered.rn + COALESCE((SELECT MAX("codeNumber") FROM "publications"), 0)
FROM ordered
WHERE p.id = ordered.id;

SELECT setval(
  '"publications_codeNumber_seq"',
  GREATEST(COALESCE((SELECT MAX("codeNumber") FROM "publications"), 0), 1),
  (SELECT COUNT(*) > 0 FROM "publications")
);

ALTER TABLE "publications" ALTER COLUMN "codeNumber" SET DEFAULT nextval('"publications_codeNumber_seq"');
ALTER TABLE "publications" ALTER COLUMN "codeNumber" SET NOT NULL;
ALTER SEQUENCE "publications_codeNumber_seq" OWNED BY "publications"."codeNumber";

CREATE UNIQUE INDEX IF NOT EXISTS "publications_codeNumber_key" ON "publications"("codeNumber");

