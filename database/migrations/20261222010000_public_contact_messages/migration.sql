ALTER TABLE "contact_messages"
  ALTER COLUMN "sender_id" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "sender_name" TEXT,
  ADD COLUMN IF NOT EXISTS "sender_email" TEXT;
