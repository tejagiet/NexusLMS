ALTER TABLE "video_assets"
  ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "deleted_by" TEXT;

CREATE INDEX IF NOT EXISTS "video_assets_deleted_idx"
  ON "video_assets" ("course_id", "deleted_at");

ALTER TABLE "course_documents"
  ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "deleted_by" TEXT;

CREATE INDEX IF NOT EXISTS "course_documents_deleted_idx"
  ON "course_documents" ("course_id", "deleted_at");
