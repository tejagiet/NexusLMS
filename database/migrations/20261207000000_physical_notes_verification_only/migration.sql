-- Physical notes are verification-only (Approve or Reject for Rewrite), never graded for marks.

-- Clear any legacy physical notes marks / evaluation records
UPDATE "physical_notes_submissions"
SET
  "awarded_marks" = NULL,
  "is_draft" = CASE WHEN "submission_status" IN ('VERIFIED'::"NotebookSubmissionStatus", 'EXEMPTED'::"NotebookSubmissionStatus") THEN FALSE ELSE TRUE END,
  "published_at" = CASE WHEN "submission_status" IN ('VERIFIED'::"NotebookSubmissionStatus", 'EXEMPTED'::"NotebookSubmissionStatus") THEN COALESCE("published_at", "verified_at", NOW()) ELSE NULL END;

UPDATE "physical_notes_evaluations"
SET "awarded_marks" = NULL;

DELETE FROM "evaluation_records"
WHERE "category_id" = '77777777-7777-4777-8777-777777777701';

-- Replace PHYSICAL_NOTES (20%) with INTERNAL_EXAM (20%) in the default evaluation scheme
DELETE FROM "evaluation_scheme_components"
WHERE "category_id" = '77777777-7777-4777-8777-777777777701';

INSERT INTO "evaluation_scheme_components" ("id", "scheme_id", "category_id", "weight", "max_marks", "required")
VALUES ('88888888-8888-4888-8888-888888888815', '88888888-8888-4888-8888-888888888801', '77777777-7777-4777-8777-777777777705', 20, 20, true)
ON CONFLICT ("scheme_id", "category_id") DO NOTHING;

-- Remove PHYSICAL_NOTES as a mark-bearing evaluation category
DELETE FROM "evaluation_categories"
WHERE "code" = 'PHYSICAL_NOTES' OR "id" = '77777777-7777-4777-8777-777777777701';
