ALTER TABLE "Course"
  ADD COLUMN IF NOT EXISTS "sort_order" INTEGER;

WITH ordered AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "createdAt" DESC, "id" ASC) AS "rn"
  FROM "Course"
  WHERE "sort_order" IS NULL
)
UPDATE "Course" c
SET "sort_order" = ordered."rn"
FROM ordered
WHERE c."id" = ordered."id";

CREATE INDEX IF NOT EXISTS "Course_sort_order_idx"
  ON "Course" ("sort_order" ASC, "createdAt" DESC);

ALTER TABLE "video_assets"
  ADD COLUMN IF NOT EXISTS "source_type" TEXT NOT NULL DEFAULT 'UPLOADED';

ALTER TABLE "course_documents"
  ADD COLUMN IF NOT EXISTS "source_type" TEXT NOT NULL DEFAULT 'UPLOADED',
  ADD COLUMN IF NOT EXISTS "sort_order" INTEGER;

WITH doc_ordered AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "course_id" ORDER BY "created_at" DESC, "id" ASC) AS "rn"
  FROM "course_documents"
  WHERE "sort_order" IS NULL
)
UPDATE "course_documents" d
SET "sort_order" = doc_ordered."rn"
FROM doc_ordered
WHERE d."id" = doc_ordered."id";
