ALTER TABLE "Notice"
  ADD COLUMN IF NOT EXISTS "notice_type" TEXT NOT NULL DEFAULT 'ACADEMIC_NOTICE',
  ADD COLUMN IF NOT EXISTS "target_audience" TEXT NOT NULL DEFAULT 'ALL',
  ADD COLUMN IF NOT EXISTS "dispatched_at" TIMESTAMP(3);

ALTER TABLE "notifications"
  ADD COLUMN IF NOT EXISTS "sender_id" TEXT,
  ADD COLUMN IF NOT EXISTS "notice_id" TEXT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_sender_id_fkey') THEN
    ALTER TABLE "notifications" ADD CONSTRAINT "notifications_sender_id_fkey"
      FOREIGN KEY ("sender_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_notice_id_fkey') THEN
    ALTER TABLE "notifications" ADD CONSTRAINT "notifications_notice_id_fkey"
      FOREIGN KEY ("notice_id") REFERENCES "Notice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "notifications_user_id_read_at_idx" ON "notifications"("user_id", "read_at");
