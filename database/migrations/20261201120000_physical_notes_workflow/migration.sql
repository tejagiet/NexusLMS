CREATE TYPE "PhysicalNoteStatus" AS ENUM (
  'PENDING',
  'RECEIVED',
  'UNDER_VERIFICATION',
  'CORRECTIONS_REQUIRED',
  'RESUBMISSION_REQUIRED',
  'VERIFIED',
  'EXEMPTED'
);

ALTER TABLE "Requirement"
  ADD COLUMN "unit" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "required_activities" TEXT NOT NULL DEFAULT '';

CREATE TABLE "daily_activity_completions" (
  "id" TEXT NOT NULL CONSTRAINT "daily_activity_completions_pkey" PRIMARY KEY,
  "requirement_id" TEXT NOT NULL,
  "student_id" TEXT NOT NULL,
  "completed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "physical_notes_submissions" (
  "id" TEXT NOT NULL CONSTRAINT "physical_notes_submissions_pkey" PRIMARY KEY,
  "requirement_id" TEXT NOT NULL,
  "student_id" TEXT NOT NULL,
  "course_id" TEXT NOT NULL,
  "academic_date" TEXT NOT NULL,
  "status" "PhysicalNoteStatus" NOT NULL DEFAULT 'PENDING',
  "received_by_id" TEXT,
  "received_at" TIMESTAMP(3),
  "faculty_id" TEXT,
  "verified_at" TIMESTAMP(3),
  "remarks" TEXT,
  "corrections_required" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "physical_notes_verifications" (
  "id" TEXT NOT NULL CONSTRAINT "physical_notes_verifications_pkey" PRIMARY KEY,
  "submission_id" TEXT NOT NULL,
  "faculty_id" TEXT NOT NULL,
  "status" "PhysicalNoteStatus" NOT NULL,
  "academic_date" TEXT NOT NULL,
  "remarks" TEXT,
  "corrections_required" TEXT,
  "video_completion_pct" INTEGER NOT NULL,
  "activities_completed" BOOLEAN NOT NULL,
  "verified_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "physical_notes_review_history" (
  "id" TEXT NOT NULL CONSTRAINT "physical_notes_review_history_pkey" PRIMARY KEY,
  "submission_id" TEXT NOT NULL,
  "faculty_id" TEXT,
  "previous_status" "PhysicalNoteStatus",
  "new_status" "PhysicalNoteStatus" NOT NULL,
  "academic_date" TEXT NOT NULL,
  "remarks" TEXT,
  "corrections_required" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "daily_activity_completions_requirement_id_student_id_key" ON "daily_activity_completions" ("requirement_id", "student_id");
CREATE UNIQUE INDEX "physical_notes_submissions_requirement_id_student_id_key" ON "physical_notes_submissions" ("requirement_id", "student_id");
CREATE INDEX "physical_notes_submissions_course_id_academic_date_idx" ON "physical_notes_submissions" ("course_id", "academic_date");
CREATE INDEX "physical_notes_submissions_status_academic_date_idx" ON "physical_notes_submissions" ("status", "academic_date");
CREATE INDEX "physical_notes_verifications_submission_id_verified_at_idx" ON "physical_notes_verifications" ("submission_id", "verified_at");
CREATE INDEX "physical_notes_verifications_faculty_id_academic_date_idx" ON "physical_notes_verifications" ("faculty_id", "academic_date");
CREATE INDEX "physical_notes_review_history_submission_id_created_at_idx" ON "physical_notes_review_history" ("submission_id", "created_at");

ALTER TABLE "daily_activity_completions" ADD CONSTRAINT "daily_activity_completions_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "Requirement" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "daily_activity_completions" ADD CONSTRAINT "daily_activity_completions_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "physical_notes_submissions" ADD CONSTRAINT "physical_notes_submissions_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "Requirement" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "physical_notes_submissions" ADD CONSTRAINT "physical_notes_submissions_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "physical_notes_submissions" ADD CONSTRAINT "physical_notes_submissions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "Course" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "physical_notes_submissions" ADD CONSTRAINT "physical_notes_submissions_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "physical_notes_submissions" ADD CONSTRAINT "physical_notes_submissions_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "physical_notes_verifications" ADD CONSTRAINT "physical_notes_verifications_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "physical_notes_submissions" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "physical_notes_verifications" ADD CONSTRAINT "physical_notes_verifications_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "physical_notes_review_history" ADD CONSTRAINT "physical_notes_review_history_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "physical_notes_submissions" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "physical_notes_review_history" ADD CONSTRAINT "physical_notes_review_history_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Preserve any existing legacy note/revision records into physical notes tables before removing digital note structures
INSERT INTO "physical_notes_submissions" (
  "id", "requirement_id", "student_id", "course_id", "academic_date", "status",
  "received_by_id", "received_at", "faculty_id", "verified_at", "remarks", "corrections_required",
  "created_at", "updated_at"
)
SELECT
  n."id",
  n."requirementId",
  n."userId",
  r."courseId",
  r."date",
  CASE n."status"::text
    WHEN 'VERIFIED' THEN 'VERIFIED'::"PhysicalNoteStatus"
    WHEN 'CORRECTIONS' THEN 'CORRECTIONS_REQUIRED'::"PhysicalNoteStatus"
    WHEN 'SUBMITTED' THEN 'RECEIVED'::"PhysicalNoteStatus"
    WHEN 'RESUBMITTED' THEN 'RECEIVED'::"PhysicalNoteStatus"
    ELSE 'PENDING'::"PhysicalNoteStatus"
  END,
  rev."reviewerId",
  CASE WHEN n."status"::text IN ('SUBMITTED', 'RESUBMITTED', 'CORRECTIONS', 'VERIFIED') THEN COALESCE(rev."createdAt", CURRENT_TIMESTAMP) ELSE NULL END,
  rev."reviewerId",
  CASE WHEN n."status"::text = 'VERIFIED' THEN COALESCE(rev."createdAt", CURRENT_TIMESTAMP) ELSE NULL END,
  rev."feedback",
  CASE WHEN n."status"::text = 'CORRECTIONS' THEN rev."feedback" ELSE NULL END,
  COALESCE(rev."createdAt", CURRENT_TIMESTAMP),
  COALESCE(rev."createdAt", CURRENT_TIMESTAMP)
FROM "Note" n
JOIN "Requirement" r ON r."id" = n."requirementId"
LEFT JOIN LATERAL (
  SELECT rv."reviewerId", rv."feedback", rv."createdAt"
  FROM "Revision" rv
  WHERE rv."noteId" = n."id"
  ORDER BY rv."createdAt" DESC
  LIMIT 1
) rev ON true
ON CONFLICT ("requirement_id", "student_id") DO NOTHING;

INSERT INTO "physical_notes_review_history" (
  "id", "submission_id", "faculty_id", "previous_status", "new_status",
  "academic_date", "remarks", "corrections_required", "created_at"
)
SELECT
  rv."id",
  n."id",
  rv."reviewerId",
  NULL,
  CASE rv."action"
    WHEN 'VERIFIED' THEN 'VERIFIED'::"PhysicalNoteStatus"
    WHEN 'CORRECTIONS' THEN 'CORRECTIONS_REQUIRED'::"PhysicalNoteStatus"
    WHEN 'SUBMITTED' THEN 'RECEIVED'::"PhysicalNoteStatus"
    WHEN 'RESUBMITTED' THEN 'RECEIVED'::"PhysicalNoteStatus"
    ELSE 'PENDING'::"PhysicalNoteStatus"
  END,
  r."date",
  rv."feedback",
  CASE WHEN rv."action" = 'CORRECTIONS' THEN rv."feedback" ELSE NULL END,
  rv."createdAt"
FROM "Revision" rv
JOIN "Note" n ON n."id" = rv."noteId"
JOIN "Requirement" r ON r."id" = n."requirementId";

INSERT INTO "physical_notes_verifications" (
  "id", "submission_id", "faculty_id", "status", "academic_date",
  "remarks", "corrections_required", "video_completion_pct", "activities_completed", "verified_at"
)
SELECT
  gen_random_uuid()::text,
  pns."id",
  pns."faculty_id",
  pns."status",
  pns."academic_date",
  pns."remarks",
  pns."corrections_required",
  100,
  true,
  COALESCE(pns."verified_at", pns."updated_at")
FROM "physical_notes_submissions" pns
WHERE pns."faculty_id" IS NOT NULL AND pns."status" IN ('VERIFIED', 'CORRECTIONS_REQUIRED');

DROP TABLE "Revision";
DROP TABLE "Note";
DROP TYPE "NoteStatus";
