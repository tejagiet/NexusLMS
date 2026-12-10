CREATE TABLE IF NOT EXISTS "storage_accounts" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'google_drive',
  "google_account_id" TEXT,
  "email" TEXT,
  "encrypted_refresh_token" TEXT NOT NULL,
  "total_storage" BIGINT NOT NULL DEFAULT 16106127360,
  "used_storage" BIGINT NOT NULL DEFAULT 0,
  "root_folder_id" TEXT,
  "connection_status" TEXT NOT NULL DEFAULT 'CONNECTED',
  "last_error" TEXT,
  "last_checked_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "storage_accounts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "storage_accounts_provider_google_account_id_key"
  ON "storage_accounts"("provider", "google_account_id")
  WHERE "google_account_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "storage_accounts_status_idx"
  ON "storage_accounts"("provider", "connection_status");

CREATE TABLE IF NOT EXISTS "google_drive_folders" (
  "id" TEXT NOT NULL,
  "storage_account_id" TEXT NOT NULL,
  "folder_path" TEXT NOT NULL,
  "drive_folder_id" TEXT NOT NULL,
  "parent_drive_folder_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "google_drive_folders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "google_drive_folders_account_fkey"
    FOREIGN KEY ("storage_account_id") REFERENCES "storage_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "google_drive_folders_account_path_key"
  ON "google_drive_folders"("storage_account_id", "folder_path");

CREATE TABLE IF NOT EXISTS "video_assets" (
  "id" TEXT NOT NULL,
  "storage_account_id" TEXT NOT NULL,
  "course_id" TEXT NOT NULL,
  "subject_id" TEXT,
  "lesson_id" TEXT NOT NULL,
  "google_drive_file_id" TEXT,
  "google_drive_folder_id" TEXT,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "file_name" TEXT NOT NULL,
  "file_size" BIGINT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "duration" DOUBLE PRECISION,
  "upload_status" TEXT NOT NULL DEFAULT 'INITIATED',
  "publication_status" TEXT NOT NULL DEFAULT 'DRAFT',
  "uploaded_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "video_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "video_assets_storage_account_fkey"
    FOREIGN KEY ("storage_account_id") REFERENCES "storage_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "video_assets_course_fkey"
    FOREIGN KEY ("course_id") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "video_assets_lesson_fkey"
    FOREIGN KEY ("lesson_id") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "video_assets_uploaded_by_fkey"
    FOREIGN KEY ("uploaded_by") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "video_assets_course_lesson_idx"
  ON "video_assets"("course_id", "lesson_id");

CREATE INDEX IF NOT EXISTS "video_assets_status_idx"
  ON "video_assets"("upload_status", "publication_status");

CREATE INDEX IF NOT EXISTS "video_assets_drive_file_idx"
  ON "video_assets"("google_drive_file_id");

CREATE TABLE IF NOT EXISTS "video_progress" (
  "id" TEXT NOT NULL,
  "student_id" TEXT NOT NULL,
  "video_id" TEXT NOT NULL,
  "playback_position" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "watched_duration" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "completion_percentage" INTEGER NOT NULL DEFAULT 0,
  "is_completed" BOOLEAN NOT NULL DEFAULT FALSE,
  "last_watched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "video_progress_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "video_progress_student_fkey"
    FOREIGN KEY ("student_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "video_progress_video_fkey"
    FOREIGN KEY ("video_id") REFERENCES "video_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "video_progress_student_video_key"
  ON "video_progress"("student_id", "video_id");

CREATE INDEX IF NOT EXISTS "video_progress_video_idx"
  ON "video_progress"("video_id");

CREATE TABLE IF NOT EXISTS "video_upload_sessions" (
  "id" TEXT NOT NULL,
  "video_id" TEXT NOT NULL,
  "uploaded_bytes" BIGINT NOT NULL DEFAULT 0,
  "total_bytes" BIGINT NOT NULL,
  "encrypted_session_reference" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  "retry_count" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "video_upload_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "video_upload_sessions_video_fkey"
    FOREIGN KEY ("video_id") REFERENCES "video_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "video_upload_sessions_video_status_idx"
  ON "video_upload_sessions"("video_id", "status");
