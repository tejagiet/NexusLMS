-- Performance indexes for hot queries across courses, daily learning, physical notes, evaluations, results, and auth

CREATE INDEX IF NOT EXISTS "AcademicSection_academic_year_id_idx" ON "AcademicSection"("academic_year_id");
CREATE INDEX IF NOT EXISTS "AcademicSection_semester_id_idx" ON "AcademicSection"("semester_id");

CREATE INDEX IF NOT EXISTS "User_departmentId_idx" ON "User"("departmentId");
CREATE INDEX IF NOT EXISTS "User_sectionId_idx" ON "User"("sectionId");
CREATE INDEX IF NOT EXISTS "User_active_idx" ON "User"("active");

CREATE INDEX IF NOT EXISTS "section_subjects_section_id_active_idx" ON "section_subjects"("section_id", "active");

CREATE INDEX IF NOT EXISTS "Course_ownerId_status_idx" ON "Course"("ownerId", "status");
CREATE INDEX IF NOT EXISTS "Course_audienceSectionId_status_idx" ON "Course"("audienceSectionId", "status");
CREATE INDEX IF NOT EXISTS "Course_status_idx" ON "Course"("status");
CREATE INDEX IF NOT EXISTS "Course_subject_id_idx" ON "Course"("subject_id");

CREATE INDEX IF NOT EXISTS "course_targets_department_id_idx" ON "course_targets"("department_id");
CREATE INDEX IF NOT EXISTS "course_targets_branch_id_idx" ON "course_targets"("branch_id");
CREATE INDEX IF NOT EXISTS "course_targets_semester_id_idx" ON "course_targets"("semester_id");
CREATE INDEX IF NOT EXISTS "course_targets_year_of_study_id_idx" ON "course_targets"("year_of_study_id");

CREATE INDEX IF NOT EXISTS "Progress_userId_completed_idx" ON "Progress"("userId", "completed");

CREATE INDEX IF NOT EXISTS "Requirement_date_idx" ON "Requirement"("date");
CREATE INDEX IF NOT EXISTS "Requirement_section_id_subject_id_date_idx" ON "Requirement"("section_id", "subject_id", "date");
CREATE INDEX IF NOT EXISTS "Requirement_evaluation_period_id_idx" ON "Requirement"("evaluation_period_id");

CREATE INDEX IF NOT EXISTS "daily_activity_completions_student_id_idx" ON "daily_activity_completions"("student_id");

CREATE INDEX IF NOT EXISTS "physical_notes_submissions_student_id_academic_date_idx" ON "physical_notes_submissions"("student_id", "academic_date");
CREATE INDEX IF NOT EXISTS "physical_notes_submissions_section_id_submission_status_idx" ON "physical_notes_submissions"("section_id", "submission_status");
CREATE INDEX IF NOT EXISTS "physical_notes_submissions_section_id_is_draft_idx" ON "physical_notes_submissions"("section_id", "is_draft");

CREATE INDEX IF NOT EXISTS "evaluation_records_student_id_evaluation_period_id_idx" ON "evaluation_records"("student_id", "evaluation_period_id");
CREATE INDEX IF NOT EXISTS "evaluation_records_section_id_is_draft_idx" ON "evaluation_records"("section_id", "is_draft");

CREATE INDEX IF NOT EXISTS "student_subject_marks_student_id_status_idx" ON "student_subject_marks"("student_id", "status");

CREATE INDEX IF NOT EXISTS "student_academic_results_student_id_idx" ON "student_academic_results"("student_id");
CREATE INDEX IF NOT EXISTS "student_academic_results_result_status_idx" ON "student_academic_results"("result_status");

CREATE INDEX IF NOT EXISTS "course_certificates_student_id_idx" ON "course_certificates"("student_id");
CREATE INDEX IF NOT EXISTS "course_certificates_issued_at_idx" ON "course_certificates"("issued_at");

CREATE INDEX IF NOT EXISTS "Notice_published_createdAt_idx" ON "Notice"("published", "createdAt");
CREATE INDEX IF NOT EXISTS "Notice_authorId_idx" ON "Notice"("authorId");
CREATE INDEX IF NOT EXISTS "Notice_departmentId_idx" ON "Notice"("departmentId");

CREATE INDEX IF NOT EXISTS "Assignment_courseId_idx" ON "Assignment"("courseId");
CREATE INDEX IF NOT EXISTS "Submission_userId_idx" ON "Submission"("userId");

CREATE INDEX IF NOT EXISTS "PracticalRecord_studentId_idx" ON "PracticalRecord"("studentId");
CREATE INDEX IF NOT EXISTS "PracticalRecord_section_id_verifiedAt_idx" ON "PracticalRecord"("section_id", "verifiedAt");

CREATE INDEX IF NOT EXISTS "Audit_action_target_createdAt_idx" ON "Audit"("action", "target", "createdAt");
