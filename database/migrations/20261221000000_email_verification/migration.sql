ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "email_verified" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "email_verified_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "email_verify_token" TEXT,
  ADD COLUMN IF NOT EXISTS "email_verify_expires_at" TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS "User_email_verify_token_idx"
  ON "User" ("email_verify_token")
  WHERE "email_verify_token" IS NOT NULL;
