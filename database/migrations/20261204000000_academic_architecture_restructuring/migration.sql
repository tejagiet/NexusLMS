CREATE TYPE "NotebookSubmissionStatus" AS ENUM (
  'NOT_SUBMITTED',
  'RECEIVED',
  'UNDER_EVALUATION',
  'EVALUATED',
  'CORRECTIONS_REQUIRED',
  'RESUBMISSION_PENDING',
  'RESUBMITTED',
  'VERIFIED',
  'OVERDUE',
  'EXEMPTED'
);

CREATE TYPE "PhysicalNoteSchedule" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'UNIT_WISE', 'CUSTOM');
CREATE TYPE "SubjectType" AS ENUM ('THEORY', 'PRACTICAL', 'BOTH');
CREATE TYPE "FacultyResponsibility" AS ENUM ('THEORY', 'PRACTICAL');
CREATE TYPE "RankingMethod" AS ENUM ('COMPETITION', 'DENSE');
CREATE TYPE "RankScopeType" AS ENUM ('SUBJECT', 'COURSE', 'SECTION', 'CLASS', 'SEMESTER', 'BRANCH', 'DEPARTMENT', 'ACADEMIC_YEAR', 'COLLEGE');
CREATE TYPE "ResultStatus" AS ENUM ('PENDING_RESULT', 'INCOMPLETE', 'FINALIZED', 'PUBLISHED');
CREATE TYPE "CorrectionStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED');

CREATE TABLE "institutions" (
  "id" TEXT NOT NULL CONSTRAINT "institutions_pkey" PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "short_name" TEXT NOT NULL DEFAULT 'GIET',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "institutions_code_key" ON "institutions"("code");

ALTER TABLE "Department" ADD COLUMN "institution_id" TEXT;
ALTER TABLE "Department" ADD CONSTRAINT "Department_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Branch" ADD COLUMN "code" TEXT;

CREATE TABLE "academic_years" (
  "id" TEXT NOT NULL CONSTRAINT "academic_years_pkey" PRIMARY KEY,
  "institution_id" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "start_date" TIMESTAMP(3) NOT NULL,
  "end_date" TIMESTAMP(3) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX "academic_years_institution_id_label_key" ON "academic_years"("institution_id", "label");
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "years_of_study" (
  "id" TEXT NOT NULL CONSTRAINT "years_of_study_pkey" PRIMARY KEY,
  "academic_year_id" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "name" TEXT NOT NULL
);
CREATE UNIQUE INDEX "years_of_study_academic_year_id_number_key" ON "years_of_study"("academic_year_id", "number");
ALTER TABLE "years_of_study" ADD CONSTRAINT "years_of_study_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "semesters" (
  "id" TEXT NOT NULL CONSTRAINT "semesters_pkey" PRIMARY KEY,
  "year_of_study_id" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX "semesters_year_of_study_id_number_key" ON "semesters"("year_of_study_id", "number");
ALTER TABLE "semesters" ADD CONSTRAINT "semesters_year_of_study_id_fkey" FOREIGN KEY ("year_of_study_id") REFERENCES "years_of_study"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AcademicSection"
  ADD COLUMN "academic_year_id" TEXT,
  ADD COLUMN "year_of_study_id" TEXT,
  ADD COLUMN "semester_id" TEXT,
  ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "AcademicSection" ADD CONSTRAINT "AcademicSection_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AcademicSection" ADD CONSTRAINT "AcademicSection_year_of_study_id_fkey" FOREIGN KEY ("year_of_study_id") REFERENCES "years_of_study"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AcademicSection" ADD CONSTRAINT "AcademicSection_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "academic_periods" (
  "id" TEXT NOT NULL CONSTRAINT "academic_periods_pkey" PRIMARY KEY,
  "academic_year_id" TEXT NOT NULL,
  "semester_id" TEXT,
  "name" TEXT NOT NULL,
  "kind" "PhysicalNoteSchedule" NOT NULL DEFAULT 'DAILY',
  "start_date" TIMESTAMP(3) NOT NULL,
  "end_date" TIMESTAMP(3) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true
);
ALTER TABLE "academic_periods" ADD CONSTRAINT "academic_periods_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "academic_periods" ADD CONSTRAINT "academic_periods_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "User" ADD COLUMN "alias" TEXT;

CREATE TABLE "subjects" (
  "id" TEXT NOT NULL CONSTRAINT "subjects_pkey" PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "subject_type" "SubjectType" NOT NULL DEFAULT 'THEORY',
  "department_id" TEXT NOT NULL,
  "branch_id" TEXT,
  "semester_id" TEXT,
  "semester_label" TEXT NOT NULL DEFAULT 'Semester 3',
  "curriculum_version" TEXT NOT NULL DEFAULT 'v1',
  "units_summary" TEXT NOT NULL DEFAULT '',
  "max_marks" INTEGER NOT NULL DEFAULT 100,
  "evaluation_policy" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "subjects_department_id_code_key" ON "subjects"("department_id", "code");
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "section_subjects" (
  "id" TEXT NOT NULL CONSTRAINT "section_subjects_pkey" PRIMARY KEY,
  "section_id" TEXT NOT NULL,
  "subject_id" TEXT NOT NULL,
  "max_marks" INTEGER NOT NULL DEFAULT 100,
  "notebook_required" BOOLEAN NOT NULL DEFAULT true,
  "practical_required" BOOLEAN NOT NULL DEFAULT false,
  "assignment_required" BOOLEAN NOT NULL DEFAULT true,
  "active" BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX "section_subjects_section_id_subject_id_key" ON "section_subjects"("section_id", "subject_id");
ALTER TABLE "section_subjects" ADD CONSTRAINT "section_subjects_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "section_subjects" ADD CONSTRAINT "section_subjects_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "student_section_assignments" (
  "id" TEXT NOT NULL CONSTRAINT "student_section_assignments_pkey" PRIMARY KEY,
  "student_id" TEXT NOT NULL,
  "section_id" TEXT NOT NULL,
  "academic_year_id" TEXT,
  "semester_id" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "assigned_by_id" TEXT,
  "start_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "end_date" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "student_section_assignments_student_id_active_idx" ON "student_section_assignments"("student_id", "active");
CREATE INDEX "student_section_assignments_section_id_active_idx" ON "student_section_assignments"("section_id", "active");
CREATE UNIQUE INDEX "student_section_assignments_one_active_key" ON "student_section_assignments"("student_id") WHERE "active" = true;
ALTER TABLE "student_section_assignments" ADD CONSTRAINT "student_section_assignments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_section_assignments" ADD CONSTRAINT "student_section_assignments_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_section_assignments" ADD CONSTRAINT "student_section_assignments_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_section_assignments" ADD CONSTRAINT "student_section_assignments_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_section_assignments" ADD CONSTRAINT "student_section_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "class_teacher_assignments" (
  "id" TEXT NOT NULL CONSTRAINT "class_teacher_assignments_pkey" PRIMARY KEY,
  "section_id" TEXT NOT NULL,
  "lecturer_id" TEXT NOT NULL,
  "academic_year_id" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "assigned_by_id" TEXT,
  "start_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "end_date" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "class_teacher_assignments_section_id_active_idx" ON "class_teacher_assignments"("section_id", "active");
CREATE INDEX "class_teacher_assignments_lecturer_id_active_idx" ON "class_teacher_assignments"("lecturer_id", "active");
CREATE UNIQUE INDEX "class_teacher_assignments_one_active_key" ON "class_teacher_assignments"("section_id") WHERE "active" = true;
ALTER TABLE "class_teacher_assignments" ADD CONSTRAINT "class_teacher_assignments_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "class_teacher_assignments" ADD CONSTRAINT "class_teacher_assignments_lecturer_id_fkey" FOREIGN KEY ("lecturer_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "class_teacher_assignments" ADD CONSTRAINT "class_teacher_assignments_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "class_teacher_assignments" ADD CONSTRAINT "class_teacher_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "subject_faculty_assignments" (
  "id" TEXT NOT NULL CONSTRAINT "subject_faculty_assignments_pkey" PRIMARY KEY,
  "faculty_id" TEXT NOT NULL,
  "section_id" TEXT NOT NULL,
  "subject_id" TEXT NOT NULL,
  "responsibility" "FacultyResponsibility" NOT NULL DEFAULT 'THEORY',
  "start_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "end_date" TIMESTAMP(3),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "assigned_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "subject_faculty_assignments_faculty_id_section_id_subject_id_responsibility_key" ON "subject_faculty_assignments"("faculty_id", "section_id", "subject_id", "responsibility");
CREATE INDEX "subject_faculty_assignments_section_id_subject_id_active_idx" ON "subject_faculty_assignments"("section_id", "subject_id", "active");
ALTER TABLE "subject_faculty_assignments" ADD CONSTRAINT "subject_faculty_assignments_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "subject_faculty_assignments" ADD CONSTRAINT "subject_faculty_assignments_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "subject_faculty_assignments" ADD CONSTRAINT "subject_faculty_assignments_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "subject_faculty_assignments" ADD CONSTRAINT "subject_faculty_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "laboratory_technician_assignments" (
  "id" TEXT NOT NULL CONSTRAINT "laboratory_technician_assignments_pkey" PRIMARY KEY,
  "technician_id" TEXT NOT NULL,
  "section_id" TEXT NOT NULL,
  "subject_id" TEXT,
  "start_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "end_date" TIMESTAMP(3),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "assigned_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "laboratory_technician_assignments_section_id_active_idx" ON "laboratory_technician_assignments"("section_id", "active");
CREATE INDEX "laboratory_technician_assignments_technician_id_active_idx" ON "laboratory_technician_assignments"("technician_id", "active");
ALTER TABLE "laboratory_technician_assignments" ADD CONSTRAINT "laboratory_technician_assignments_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "laboratory_technician_assignments" ADD CONSTRAINT "laboratory_technician_assignments_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "laboratory_technician_assignments" ADD CONSTRAINT "laboratory_technician_assignments_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "laboratory_technician_assignments" ADD CONSTRAINT "laboratory_technician_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "academic_assignment_history" (
  "id" TEXT NOT NULL CONSTRAINT "academic_assignment_history_pkey" PRIMARY KEY,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "section_id" TEXT,
  "subject_id" TEXT,
  "action" TEXT NOT NULL,
  "details" JSONB,
  "actor_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "academic_assignment_history_entity_type_entity_id_idx" ON "academic_assignment_history"("entity_type", "entity_id");
CREATE INDEX "academic_assignment_history_user_id_created_at_idx" ON "academic_assignment_history"("user_id", "created_at");

ALTER TABLE "Course"
  ADD COLUMN "college_wide" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sequential_unlock" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "subject_id" TEXT,
  ADD COLUMN "branch_id" TEXT,
  ADD COLUMN "year_of_study_id" TEXT,
  ADD COLUMN "semester_id" TEXT;
ALTER TABLE "Course" ADD CONSTRAINT "Course_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Course" ADD CONSTRAINT "Course_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Course" ADD CONSTRAINT "Course_year_of_study_id_fkey" FOREIGN KEY ("year_of_study_id") REFERENCES "years_of_study"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Course" ADD CONSTRAINT "Course_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "course_targets" (
  "id" TEXT NOT NULL CONSTRAINT "course_targets_pkey" PRIMARY KEY,
  "course_id" TEXT NOT NULL,
  "department_id" TEXT,
  "branch_id" TEXT,
  "year_of_study_id" TEXT,
  "semester_id" TEXT,
  "section_id" TEXT
);
CREATE INDEX "course_targets_course_id_idx" ON "course_targets"("course_id");
CREATE INDEX "course_targets_section_id_idx" ON "course_targets"("section_id");
ALTER TABLE "course_targets" ADD CONSTRAINT "course_targets_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_targets" ADD CONSTRAINT "course_targets_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_targets" ADD CONSTRAINT "course_targets_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_targets" ADD CONSTRAINT "course_targets_year_of_study_id_fkey" FOREIGN KEY ("year_of_study_id") REFERENCES "years_of_study"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_targets" ADD CONSTRAINT "course_targets_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_targets" ADD CONSTRAINT "course_targets_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "course_subjects" (
  "id" TEXT NOT NULL CONSTRAINT "course_subjects_pkey" PRIMARY KEY,
  "course_id" TEXT NOT NULL,
  "subject_id" TEXT NOT NULL
);
CREATE UNIQUE INDEX "course_subjects_course_id_subject_id_key" ON "course_subjects"("course_id", "subject_id");
ALTER TABLE "course_subjects" ADD CONSTRAINT "course_subjects_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_subjects" ADD CONSTRAINT "course_subjects_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "evaluation_periods" (
  "id" TEXT NOT NULL CONSTRAINT "evaluation_periods_pkey" PRIMARY KEY,
  "academic_year_id" TEXT,
  "semester_id" TEXT,
  "section_id" TEXT,
  "academic_period_id" TEXT,
  "name" TEXT NOT NULL,
  "schedule_type" "PhysicalNoteSchedule" NOT NULL DEFAULT 'DAILY',
  "start_date" TIMESTAMP(3) NOT NULL,
  "end_date" TIMESTAMP(3) NOT NULL,
  "expected_date" TIMESTAMP(3),
  "is_published" BOOLEAN NOT NULL DEFAULT false,
  "locked" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "evaluation_periods" ADD CONSTRAINT "evaluation_periods_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_periods" ADD CONSTRAINT "evaluation_periods_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_periods" ADD CONSTRAINT "evaluation_periods_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_periods" ADD CONSTRAINT "evaluation_periods_academic_period_id_fkey" FOREIGN KEY ("academic_period_id") REFERENCES "academic_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "evaluation_rubrics" (
  "id" TEXT NOT NULL CONSTRAINT "evaluation_rubrics_pkey" PRIMARY KEY,
  "name" TEXT NOT NULL,
  "subject_id" TEXT,
  "course_id" TEXT,
  "evaluation_period_id" TEXT,
  "max_marks" INTEGER NOT NULL,
  "criteria" JSONB NOT NULL,
  "created_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "evaluation_rubrics" ADD CONSTRAINT "evaluation_rubrics_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_rubrics" ADD CONSTRAINT "evaluation_rubrics_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_rubrics" ADD CONSTRAINT "evaluation_rubrics_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Requirement"
  ADD COLUMN "section_id" TEXT,
  ADD COLUMN "subject_id" TEXT,
  ADD COLUMN "evaluation_period_id" TEXT,
  ADD COLUMN "schedule_type" "PhysicalNoteSchedule" NOT NULL DEFAULT 'DAILY',
  ADD COLUMN "max_marks" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN "rubric_id" TEXT;
ALTER TABLE "Requirement" ADD CONSTRAINT "Requirement_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Requirement" ADD CONSTRAINT "Requirement_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Requirement" ADD CONSTRAINT "Requirement_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Requirement" ADD CONSTRAINT "Requirement_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "evaluation_rubrics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "physical_notes_submissions"
  ADD COLUMN "section_id" TEXT,
  ADD COLUMN "subject_id" TEXT,
  ADD COLUMN "evaluation_period_id" TEXT,
  ADD COLUMN "expected_date" TIMESTAMP(3),
  ADD COLUMN "actual_submission_date" TIMESTAMP(3),
  ADD COLUMN "submission_status" "NotebookSubmissionStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  ADD COLUMN "max_marks" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN "awarded_marks" DOUBLE PRECISION,
  ADD COLUMN "is_draft" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "published_at" TIMESTAMP(3);
CREATE INDEX "physical_notes_submissions_section_id_subject_id_academic_date_idx" ON "physical_notes_submissions"("section_id", "subject_id", "academic_date");
ALTER TABLE "physical_notes_submissions" ADD CONSTRAINT "physical_notes_submissions_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "physical_notes_submissions" ADD CONSTRAINT "physical_notes_submissions_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "physical_notes_submissions" ADD CONSTRAINT "physical_notes_submissions_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "physical_notes_evaluations" (
  "id" TEXT NOT NULL CONSTRAINT "physical_notes_evaluations_pkey" PRIMARY KEY,
  "submission_id" TEXT NOT NULL,
  "evaluator_id" TEXT NOT NULL,
  "evaluation_period_id" TEXT,
  "max_marks" INTEGER NOT NULL,
  "awarded_marks" DOUBLE PRECISION,
  "submission_status" "NotebookSubmissionStatus" NOT NULL,
  "remarks" TEXT,
  "corrections_required" TEXT,
  "is_draft" BOOLEAN NOT NULL DEFAULT true,
  "verified_at" TIMESTAMP(3),
  "published_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "physical_notes_evaluations_submission_id_created_at_idx" ON "physical_notes_evaluations"("submission_id", "created_at");
ALTER TABLE "physical_notes_evaluations" ADD CONSTRAINT "physical_notes_evaluations_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "physical_notes_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "physical_notes_evaluations" ADD CONSTRAINT "physical_notes_evaluations_evaluator_id_fkey" FOREIGN KEY ("evaluator_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "physical_notes_evaluations" ADD CONSTRAINT "physical_notes_evaluations_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "evaluation_rubric_scores" (
  "id" TEXT NOT NULL CONSTRAINT "evaluation_rubric_scores_pkey" PRIMARY KEY,
  "submission_id" TEXT NOT NULL,
  "rubric_id" TEXT NOT NULL,
  "criterion_name" TEXT NOT NULL,
  "max_marks" INTEGER NOT NULL,
  "awarded_marks" DOUBLE PRECISION NOT NULL
);
CREATE UNIQUE INDEX "evaluation_rubric_scores_submission_id_criterion_name_key" ON "evaluation_rubric_scores"("submission_id", "criterion_name");
ALTER TABLE "evaluation_rubric_scores" ADD CONSTRAINT "evaluation_rubric_scores_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "physical_notes_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "evaluation_rubric_scores" ADD CONSTRAINT "evaluation_rubric_scores_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "evaluation_rubrics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "evaluation_categories" (
  "id" TEXT NOT NULL CONSTRAINT "evaluation_categories_pkey" PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL
);
CREATE UNIQUE INDEX "evaluation_categories_code_key" ON "evaluation_categories"("code");

CREATE TABLE "evaluation_schemes" (
  "id" TEXT NOT NULL CONSTRAINT "evaluation_schemes_pkey" PRIMARY KEY,
  "name" TEXT NOT NULL,
  "subject_id" TEXT,
  "course_id" TEXT,
  "section_id" TEXT,
  "evaluation_period_id" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "evaluation_schemes" ADD CONSTRAINT "evaluation_schemes_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_schemes" ADD CONSTRAINT "evaluation_schemes_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_schemes" ADD CONSTRAINT "evaluation_schemes_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_schemes" ADD CONSTRAINT "evaluation_schemes_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "evaluation_scheme_components" (
  "id" TEXT NOT NULL CONSTRAINT "evaluation_scheme_components_pkey" PRIMARY KEY,
  "scheme_id" TEXT NOT NULL,
  "category_id" TEXT NOT NULL,
  "weight" DOUBLE PRECISION NOT NULL,
  "max_marks" DOUBLE PRECISION NOT NULL,
  "required" BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX "evaluation_scheme_components_scheme_id_category_id_key" ON "evaluation_scheme_components"("scheme_id", "category_id");
ALTER TABLE "evaluation_scheme_components" ADD CONSTRAINT "evaluation_scheme_components_scheme_id_fkey" FOREIGN KEY ("scheme_id") REFERENCES "evaluation_schemes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "evaluation_scheme_components" ADD CONSTRAINT "evaluation_scheme_components_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "evaluation_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "evaluation_records" (
  "id" TEXT NOT NULL CONSTRAINT "evaluation_records_pkey" PRIMARY KEY,
  "student_id" TEXT NOT NULL,
  "section_id" TEXT,
  "subject_id" TEXT NOT NULL,
  "course_id" TEXT,
  "category_id" TEXT NOT NULL,
  "evaluation_period_id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "max_marks" DOUBLE PRECISION NOT NULL,
  "obtained_marks" DOUBLE PRECISION,
  "exempted" BOOLEAN NOT NULL DEFAULT false,
  "is_draft" BOOLEAN NOT NULL DEFAULT true,
  "published_at" TIMESTAMP(3),
  "evaluator_id" TEXT NOT NULL,
  "remarks" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "evaluation_records_student_id_subject_id_category_id_evaluation_period_id_title_key" ON "evaluation_records"("student_id", "subject_id", "category_id", "evaluation_period_id", "title");
CREATE INDEX "evaluation_records_section_id_subject_id_evaluation_period_id_idx" ON "evaluation_records"("section_id", "subject_id", "evaluation_period_id");
ALTER TABLE "evaluation_records" ADD CONSTRAINT "evaluation_records_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "evaluation_records" ADD CONSTRAINT "evaluation_records_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_records" ADD CONSTRAINT "evaluation_records_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "evaluation_records" ADD CONSTRAINT "evaluation_records_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evaluation_records" ADD CONSTRAINT "evaluation_records_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "evaluation_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "evaluation_records" ADD CONSTRAINT "evaluation_records_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "evaluation_records" ADD CONSTRAINT "evaluation_records_evaluator_id_fkey" FOREIGN KEY ("evaluator_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "result_publications" (
  "id" TEXT NOT NULL CONSTRAINT "result_publications_pkey" PRIMARY KEY,
  "section_id" TEXT,
  "subject_id" TEXT,
  "evaluation_period_id" TEXT NOT NULL,
  "scheme_id" TEXT,
  "scheme_version" INTEGER NOT NULL DEFAULT 1,
  "title" TEXT NOT NULL,
  "published_by_id" TEXT NOT NULL,
  "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
  "notes" TEXT
);
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_scheme_id_fkey" FOREIGN KEY ("scheme_id") REFERENCES "evaluation_schemes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "student_subject_marks" (
  "id" TEXT NOT NULL CONSTRAINT "student_subject_marks_pkey" PRIMARY KEY,
  "student_id" TEXT NOT NULL,
  "section_id" TEXT NOT NULL,
  "subject_id" TEXT NOT NULL,
  "evaluation_period_id" TEXT NOT NULL,
  "scheme_id" TEXT,
  "scheme_version" INTEGER NOT NULL DEFAULT 1,
  "publication_id" TEXT,
  "max_marks" DOUBLE PRECISION NOT NULL,
  "obtained_marks" DOUBLE PRECISION NOT NULL,
  "percentage" DOUBLE PRECISION NOT NULL,
  "component_breakdown" JSONB NOT NULL,
  "status" "ResultStatus" NOT NULL DEFAULT 'PENDING_RESULT',
  "published_at" TIMESTAMP(3),
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "student_subject_marks_student_id_subject_id_evaluation_period_id_key" ON "student_subject_marks"("student_id", "subject_id", "evaluation_period_id");
CREATE INDEX "student_subject_marks_section_id_evaluation_period_id_idx" ON "student_subject_marks"("section_id", "evaluation_period_id");
ALTER TABLE "student_subject_marks" ADD CONSTRAINT "student_subject_marks_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_subject_marks" ADD CONSTRAINT "student_subject_marks_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_subject_marks" ADD CONSTRAINT "student_subject_marks_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_subject_marks" ADD CONSTRAINT "student_subject_marks_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_subject_marks" ADD CONSTRAINT "student_subject_marks_scheme_id_fkey" FOREIGN KEY ("scheme_id") REFERENCES "evaluation_schemes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_subject_marks" ADD CONSTRAINT "student_subject_marks_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "result_publications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "student_academic_results" (
  "id" TEXT NOT NULL CONSTRAINT "student_academic_results_pkey" PRIMARY KEY,
  "student_id" TEXT NOT NULL,
  "section_id" TEXT NOT NULL,
  "academic_year_id" TEXT,
  "semester_id" TEXT,
  "evaluation_period_id" TEXT NOT NULL,
  "scheme_id" TEXT,
  "scheme_version" INTEGER NOT NULL DEFAULT 1,
  "publication_id" TEXT,
  "total_max_marks" DOUBLE PRECISION NOT NULL,
  "total_obtained_marks" DOUBLE PRECISION NOT NULL,
  "percentage" DOUBLE PRECISION NOT NULL,
  "result_status" "ResultStatus" NOT NULL DEFAULT 'PENDING_RESULT',
  "result_version" INTEGER NOT NULL DEFAULT 1,
  "published_at" TIMESTAMP(3),
  "snapshot" JSONB NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "student_academic_results_student_id_section_id_evaluation_period_id_key" ON "student_academic_results"("student_id", "section_id", "evaluation_period_id");
CREATE INDEX "student_academic_results_section_id_evaluation_period_id_result_status_idx" ON "student_academic_results"("section_id", "evaluation_period_id", "result_status");
ALTER TABLE "student_academic_results" ADD CONSTRAINT "student_academic_results_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_academic_results" ADD CONSTRAINT "student_academic_results_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_academic_results" ADD CONSTRAINT "student_academic_results_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_academic_results" ADD CONSTRAINT "student_academic_results_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_academic_results" ADD CONSTRAINT "student_academic_results_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_academic_results" ADD CONSTRAINT "student_academic_results_scheme_id_fkey" FOREIGN KEY ("scheme_id") REFERENCES "evaluation_schemes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_academic_results" ADD CONSTRAINT "student_academic_results_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "result_publications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "result_corrections" (
  "id" TEXT NOT NULL CONSTRAINT "result_corrections_pkey" PRIMARY KEY,
  "result_id" TEXT,
  "subject_mark_id" TEXT,
  "evaluation_record_id" TEXT,
  "student_id" TEXT NOT NULL,
  "subject_id" TEXT,
  "previous_marks" DOUBLE PRECISION,
  "revised_marks" DOUBLE PRECISION NOT NULL,
  "reason" TEXT NOT NULL,
  "requested_by_id" TEXT NOT NULL,
  "approved_by_id" TEXT,
  "status" "CorrectionStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "result_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approved_at" TIMESTAMP(3)
);
CREATE INDEX "result_corrections_student_id_created_at_idx" ON "result_corrections"("student_id", "created_at");
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_result_id_fkey" FOREIGN KEY ("result_id") REFERENCES "student_academic_results"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_subject_mark_id_fkey" FOREIGN KEY ("subject_mark_id") REFERENCES "student_subject_marks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_evaluation_record_id_fkey" FOREIGN KEY ("evaluation_record_id") REFERENCES "evaluation_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "ranking_configurations" (
  "id" TEXT NOT NULL CONSTRAINT "ranking_configurations_pkey" PRIMARY KEY,
  "name" TEXT NOT NULL,
  "method" "RankingMethod" NOT NULL DEFAULT 'COMPETITION',
  "require_published_result" BOOLEAN NOT NULL DEFAULT true,
  "require_comparable_scheme" BOOLEAN NOT NULL DEFAULT true,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "ranking_periods" (
  "id" TEXT NOT NULL CONSTRAINT "ranking_periods_pkey" PRIMARY KEY,
  "evaluation_period_id" TEXT NOT NULL,
  "configuration_id" TEXT,
  "academic_year_id" TEXT,
  "semester_id" TEXT,
  "name" TEXT NOT NULL,
  "locked" BOOLEAN NOT NULL DEFAULT false,
  "calculated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ranking_periods_evaluation_period_id_name_key" ON "ranking_periods"("evaluation_period_id", "name");
ALTER TABLE "ranking_periods" ADD CONSTRAINT "ranking_periods_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ranking_periods" ADD CONSTRAINT "ranking_periods_configuration_id_fkey" FOREIGN KEY ("configuration_id") REFERENCES "ranking_configurations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ranking_periods" ADD CONSTRAINT "ranking_periods_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ranking_periods" ADD CONSTRAINT "ranking_periods_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "student_rank_snapshots" (
  "id" TEXT NOT NULL CONSTRAINT "student_rank_snapshots_pkey" PRIMARY KEY,
  "ranking_period_id" TEXT NOT NULL,
  "evaluation_period_id" TEXT NOT NULL,
  "student_id" TEXT NOT NULL,
  "scope_type" "RankScopeType" NOT NULL,
  "scope_id" TEXT NOT NULL,
  "subject_id" TEXT,
  "section_id" TEXT,
  "branch_id" TEXT,
  "department_id" TEXT,
  "semester_id" TEXT,
  "academic_year_id" TEXT,
  "obtained_marks" DOUBLE PRECISION NOT NULL,
  "max_marks" DOUBLE PRECISION NOT NULL,
  "percentage" DOUBLE PRECISION NOT NULL,
  "rank" INTEGER,
  "result_status" "ResultStatus" NOT NULL,
  "result_version" INTEGER NOT NULL DEFAULT 1,
  "calculated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "student_rank_snapshots_ranking_period_id_student_id_scope_type_scope_id_key" ON "student_rank_snapshots"("ranking_period_id", "student_id", "scope_type", "scope_id");
CREATE INDEX "student_rank_snapshots_scope_type_scope_id_evaluation_period_id_idx" ON "student_rank_snapshots"("scope_type", "scope_id", "evaluation_period_id");
CREATE INDEX "student_rank_snapshots_student_id_evaluation_period_id_idx" ON "student_rank_snapshots"("student_id", "evaluation_period_id");
ALTER TABLE "student_rank_snapshots" ADD CONSTRAINT "student_rank_snapshots_ranking_period_id_fkey" FOREIGN KEY ("ranking_period_id") REFERENCES "ranking_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_rank_snapshots" ADD CONSTRAINT "student_rank_snapshots_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_rank_snapshots" ADD CONSTRAINT "student_rank_snapshots_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_rank_snapshots" ADD CONSTRAINT "student_rank_snapshots_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_rank_snapshots" ADD CONSTRAINT "student_rank_snapshots_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_rank_snapshots" ADD CONSTRAINT "student_rank_snapshots_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_rank_snapshots" ADD CONSTRAINT "student_rank_snapshots_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_rank_snapshots" ADD CONSTRAINT "student_rank_snapshots_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_rank_snapshots" ADD CONSTRAINT "student_rank_snapshots_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "academic_achievements" (
  "id" TEXT NOT NULL CONSTRAINT "academic_achievements_pkey" PRIMARY KEY,
  "student_id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "course_id" TEXT,
  "points" INTEGER NOT NULL DEFAULT 1,
  "verified_by_id" TEXT,
  "verified_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "academic_achievements_student_id_idx" ON "academic_achievements"("student_id");
ALTER TABLE "academic_achievements" ADD CONSTRAINT "academic_achievements_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "academic_achievements" ADD CONSTRAINT "academic_achievements_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "academic_achievements" ADD CONSTRAINT "academic_achievements_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "course_certificates" (
  "id" TEXT NOT NULL CONSTRAINT "course_certificates_pkey" PRIMARY KEY,
  "course_id" TEXT NOT NULL,
  "student_id" TEXT NOT NULL,
  "issued_by_id" TEXT,
  "certificate_number" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ISSUED',
  "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "course_certificates_certificate_number_key" ON "course_certificates"("certificate_number");
CREATE UNIQUE INDEX "course_certificates_course_id_student_id_key" ON "course_certificates"("course_id", "student_id");
ALTER TABLE "course_certificates" ADD CONSTRAINT "course_certificates_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_certificates" ADD CONSTRAINT "course_certificates_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_certificates" ADD CONSTRAINT "course_certificates_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Notice" ADD COLUMN "section_id" TEXT;
ALTER TABLE "Notice" ADD CONSTRAINT "Notice_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Assignment"
  ADD COLUMN "subject_id" TEXT,
  ADD COLUMN "max_marks" INTEGER NOT NULL DEFAULT 100;
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PracticalRecord"
  ADD COLUMN "section_id" TEXT,
  ADD COLUMN "subject_id" TEXT,
  ADD COLUMN "lecturer_id" TEXT,
  ADD COLUMN "notebook_received" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "marks" DOUBLE PRECISION,
  ADD COLUMN "max_marks" DOUBLE PRECISION NOT NULL DEFAULT 20;
CREATE INDEX "PracticalRecord_section_id_subject_id_date_idx" ON "PracticalRecord"("section_id", "subject_id", "date");
ALTER TABLE "PracticalRecord" ADD CONSTRAINT "PracticalRecord_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "AcademicSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PracticalRecord" ADD CONSTRAINT "PracticalRecord_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PracticalRecord" ADD CONSTRAINT "PracticalRecord_lecturer_id_fkey" FOREIGN KEY ("lecturer_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "notifications" (
  "id" TEXT NOT NULL CONSTRAINT "notifications_pkey" PRIMARY KEY,
  "user_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "link" TEXT,
  "read_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at");
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "reports" (
  "id" TEXT NOT NULL CONSTRAINT "reports_pkey" PRIMARY KEY,
  "title" TEXT NOT NULL,
  "report_type" TEXT NOT NULL,
  "scope_type" TEXT NOT NULL,
  "scope_id" TEXT,
  "evaluation_period_id" TEXT,
  "academic_date" TEXT,
  "format" TEXT NOT NULL,
  "generated_by_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "reports_generated_by_id_created_at_idx" ON "reports"("generated_by_id", "created_at");
ALTER TABLE "reports" ADD CONSTRAINT "reports_evaluation_period_id_fkey" FOREIGN KEY ("evaluation_period_id") REFERENCES "evaluation_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_generated_by_id_fkey" FOREIGN KEY ("generated_by_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Non-destructive seed & backfill of existing GIET Polytechnic College hierarchy and records
INSERT INTO "institutions" ("id", "code", "name", "short_name")
VALUES ('11111111-1111-4111-8111-111111111111', 'GIET-POLY', 'GIET Polytechnic College', 'GIET')
ON CONFLICT ("code") DO NOTHING;

UPDATE "Department" SET "institution_id" = '11111111-1111-4111-8111-111111111111' WHERE "institution_id" IS NULL;

INSERT INTO "academic_years" ("id", "institution_id", "label", "start_date", "end_date", "active")
VALUES ('22222222-2222-4222-8222-222222222221', '11111111-1111-4111-8111-111111111111', '2026-2027', '2026-06-01T00:00:00Z', '2027-05-31T23:59:59Z', true)
ON CONFLICT ("institution_id", "label") DO NOTHING;

INSERT INTO "years_of_study" ("id", "academic_year_id", "number", "name") VALUES
  ('33333333-3333-4333-8333-333333333301', '22222222-2222-4222-8222-222222222221', 1, 'First Year'),
  ('33333333-3333-4333-8333-333333333302', '22222222-2222-4222-8222-222222222221', 2, 'Second Year'),
  ('33333333-3333-4333-8333-333333333303', '22222222-2222-4222-8222-222222222221', 3, 'Third Year')
ON CONFLICT ("academic_year_id", "number") DO NOTHING;

INSERT INTO "semesters" ("id", "year_of_study_id", "number", "name", "active") VALUES
  ('44444444-4444-4444-8444-444444444401', '33333333-3333-4333-8333-333333333301', 1, 'First year (Semesters 1 and 2)', true),
  ('44444444-4444-4444-8444-444444444403', '33333333-3333-4333-8333-333333333302', 3, 'Semester 3', true),
  ('44444444-4444-4444-8444-444444444404', '33333333-3333-4333-8333-333333333302', 4, 'Semester 4', true),
  ('44444444-4444-4444-8444-444444444405', '33333333-3333-4333-8333-333333333303', 5, 'Semester 5', true),
  ('44444444-4444-4444-8444-444444444406', '33333333-3333-4333-8333-333333333303', 6, 'Semester 6', true)
ON CONFLICT ("year_of_study_id", "number") DO NOTHING;

UPDATE "AcademicSection" s
SET
  "academic_year_id" = COALESCE(s."academic_year_id", '22222222-2222-4222-8222-222222222221'),
  "semester_id" = COALESCE(s."semester_id", (
    SELECT sem."id" FROM "semesters" sem WHERE LOWER(sem."name") = LOWER(s."semester") LIMIT 1
  )),
  "year_of_study_id" = COALESCE(s."year_of_study_id", (
    SELECT sem."year_of_study_id" FROM "semesters" sem WHERE LOWER(sem."name") = LOWER(s."semester") LIMIT 1
  ));

INSERT INTO "academic_periods" ("id", "academic_year_id", "name", "kind", "start_date", "end_date", "active")
VALUES ('55555555-5555-4555-8555-555555555501', '22222222-2222-4222-8222-222222222221', 'Term 1 (2026-2027)', 'DAILY', '2026-06-01T00:00:00Z', '2027-05-31T23:59:59Z', true)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "evaluation_periods" ("id", "academic_year_id", "academic_period_id", "name", "schedule_type", "start_date", "end_date", "is_published", "locked")
VALUES ('66666666-6666-4666-8666-666666666601', '22222222-2222-4222-8222-222222222221', '55555555-5555-4555-8555-555555555501', 'Term 1 Evaluation', 'DAILY', '2026-06-01T00:00:00Z', '2027-05-31T23:59:59Z', false, false)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "evaluation_categories" ("id", "code", "name") VALUES
  ('77777777-7777-4777-8777-777777777701', 'PHYSICAL_NOTES', 'Physical Notebook Evaluation'),
  ('77777777-7777-4777-8777-777777777702', 'ASSIGNMENT', 'Assignments'),
  ('77777777-7777-4777-8777-777777777703', 'PRACTICAL', 'Practical Evaluation'),
  ('77777777-7777-4777-8777-777777777704', 'QUIZ', 'Quizzes'),
  ('77777777-7777-4777-8777-777777777705', 'INTERNAL_EXAM', 'Internal Examinations'),
  ('77777777-7777-4777-8777-777777777706', 'COURSE_ASSESSMENT', 'Course Assessments'),
  ('77777777-7777-4777-8777-777777777707', 'PROJECT', 'Project Evaluations'),
  ('77777777-7777-4777-8777-777777777708', 'OTHER', 'Other Approved Academic Activities')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "evaluation_schemes" ("id", "name", "version", "active", "is_default")
VALUES ('88888888-8888-4888-8888-888888888801', 'Standard LMS Evaluation (20/20/20/40)', 1, true, true)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "evaluation_scheme_components" ("id", "scheme_id", "category_id", "weight", "max_marks", "required") VALUES
  ('88888888-8888-4888-8888-888888888811', '88888888-8888-4888-8888-888888888801', '77777777-7777-4777-8777-777777777701', 20, 20, true),
  ('88888888-8888-4888-8888-888888888812', '88888888-8888-4888-8888-888888888801', '77777777-7777-4777-8777-777777777702', 20, 100, true),
  ('88888888-8888-4888-8888-888888888813', '88888888-8888-4888-8888-888888888801', '77777777-7777-4777-8777-777777777703', 20, 20, true),
  ('88888888-8888-4888-8888-888888888814', '88888888-8888-4888-8888-888888888801', '77777777-7777-4777-8777-777777777706', 40, 100, true)
ON CONFLICT ("scheme_id", "category_id") DO NOTHING;

INSERT INTO "ranking_configurations" ("id", "name", "method", "require_published_result", "require_comparable_scheme", "active")
VALUES ('99999999-9999-4999-8999-999999999901', 'Default Standard Competition Ranking', 'COMPETITION', true, true, true)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "student_section_assignments" ("id", "student_id", "section_id", "academic_year_id", "semester_id", "active")
SELECT
  gen_random_uuid()::text,
  u."id",
  u."sectionId",
  s."academic_year_id",
  s."semester_id",
  true
FROM "User" u
JOIN "AcademicSection" s ON s."id" = u."sectionId"
WHERE u."sectionId" IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO "subjects" ("id", "code", "name", "subject_type", "department_id", "semester_label", "max_marks")
SELECT DISTINCT ON (c."departmentId", c."subjectCode")
  gen_random_uuid()::text,
  c."subjectCode",
  c."title",
  'THEORY'::"SubjectType",
  c."departmentId",
  c."semester",
  100
FROM "Course" c
WHERE c."departmentId" IS NOT NULL
ON CONFLICT ("department_id", "code") DO NOTHING;

UPDATE "Course" c
SET "subject_id" = sub."id"
FROM "subjects" sub
WHERE c."departmentId" = sub."department_id" AND c."subjectCode" = sub."code" AND c."subject_id" IS NULL;

INSERT INTO "course_subjects" ("id", "course_id", "subject_id")
SELECT gen_random_uuid()::text, c."id", c."subject_id"
FROM "Course" c
WHERE c."subject_id" IS NOT NULL
ON CONFLICT ("course_id", "subject_id") DO NOTHING;

UPDATE "physical_notes_submissions" pns
SET
  "submission_status" = CASE pns."status"::text
    WHEN 'VERIFIED' THEN 'VERIFIED'::"NotebookSubmissionStatus"
    WHEN 'CORRECTIONS_REQUIRED' THEN 'CORRECTIONS_REQUIRED'::"NotebookSubmissionStatus"
    WHEN 'RESUBMISSION_REQUIRED' THEN 'RESUBMISSION_PENDING'::"NotebookSubmissionStatus"
    WHEN 'UNDER_VERIFICATION' THEN 'UNDER_EVALUATION'::"NotebookSubmissionStatus"
    WHEN 'RECEIVED' THEN 'RECEIVED'::"NotebookSubmissionStatus"
    WHEN 'EXEMPTED' THEN 'EXEMPTED'::"NotebookSubmissionStatus"
    ELSE 'NOT_SUBMITTED'::"NotebookSubmissionStatus"
  END,
  "actual_submission_date" = COALESCE(pns."actual_submission_date", pns."received_at"),
  "subject_id" = COALESCE(pns."subject_id", (SELECT c."subject_id" FROM "Course" c WHERE c."id" = pns."course_id")),
  "section_id" = COALESCE(pns."section_id", (SELECT u."sectionId" FROM "User" u WHERE u."id" = pns."student_id")),
  "is_draft" = CASE WHEN pns."status"::text = 'VERIFIED' THEN false ELSE true END;
