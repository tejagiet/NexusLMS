CREATE TABLE IF NOT EXISTS "course_documents" (
  "id" TEXT PRIMARY KEY,
  "storage_account_id" TEXT NOT NULL REFERENCES "storage_accounts"("id") ON DELETE CASCADE,
  "course_id" TEXT NOT NULL REFERENCES "Course"("id") ON DELETE CASCADE,
  "lesson_id" TEXT REFERENCES "Lesson"("id") ON DELETE SET NULL,
  "google_drive_file_id" TEXT NOT NULL,
  "google_drive_folder_id" TEXT,
  "title" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "file_size" BIGINT NOT NULL,
  "mime_type" TEXT NOT NULL DEFAULT 'application/pdf',
  "uploaded_by" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "course_documents_course_idx"
  ON "course_documents" ("course_id", "created_at" DESC);
