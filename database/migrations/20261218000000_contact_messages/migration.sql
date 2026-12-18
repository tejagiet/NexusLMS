CREATE TABLE IF NOT EXISTS "contact_messages" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "sender_id" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "department_id" TEXT REFERENCES "Department"("id") ON DELETE SET NULL,
  "category" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "callback_mobile" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "admin_reply" TEXT,
  "reviewed_by" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "reviewed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "contact_messages_created_at_idx" ON "contact_messages"("created_at" DESC);
CREATE INDEX IF NOT EXISTS "contact_messages_status_idx" ON "contact_messages"("status");
