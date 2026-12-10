# NEXUS LMS — Architecture Migration Ledger

## Phase 1: Existing Repository & Neon Database Audit (2026-12-04)

### 1. Inspected Existing Codebase Modules
- **Backend (`apps/api/src/`)**:
  - `main.ts`: NestJS bootstrap, `DatabaseErrors` filter, Helmet, CORS, Swagger (`/api/docs`).
  - `core.ts`: `Db` (direct `pg.Pool` connection to Neon PostgreSQL via `src/server/db.ts`), `Actor`, role checks (`has`, `institution`, `canCreate`), `scope`, `scopeSql`, `courseAccess`, `academicDate`, `allowedOrigins`.
  - `auth.ts`: Argon2id login (email / PIN / employeeId), JWT access tokens, rotating `nexus_refresh` cookies, `student-profile`, `student-contact`, password change.
  - `courses.ts`: Course CRUD, lifecycle (`DRAFT`, `PENDING_REVIEW`, `APPROVED`, `PUBLISHED`, `ACTIVE`, `COMPLETED`, `HIDDEN`, `ARCHIVED`, `DELETED`), `audienceSectionId`, lessons, enrollments.
  - `learning.ts`: Daily requirements (`Requirement`), `DailyActivityCompletion`, video `Progress`, `PhysicalNoteSubmission` / `PhysicalNoteVerification` / `PhysicalNoteReviewHistory`, monitoring & CSV export.
  - `media.ts`: Backblaze B2 S3 presigned URLs + local filesystem signed ticket adapter with HTTP Range streaming and PostgreSQL advisory-lock quota enforcement.
  - `operations.ts`: Partial `admin/academic-structure` (`Department` / `Branch` / `AcademicSection`), `rankings` (simple point opt-in), `students` directory & analytics, `notices`, `assignments`, `practicals`, `admin/users`.
- **Frontend (`apps/web/src/`)**:
  - `main.tsx`, `courses.tsx`, `daily.tsx`, `operations.tsx`, `api.ts`, `types.ts`, `ui.tsx`, `style.css`.

### 2. Inspected Existing Neon Database State (Preserved)
- **Departments (`Department`)**:
  - `DEMO-CSE` (`Demo Computer Science`) — 0 branches, 0 sections.
  - `AI` (`Artificial Inteligence`) — 1 branch (`Artificial Inteligence`), 1 section (`AI-1`, `"First year (Semesters 1 and 2)"`).
- **Users (`User`)**:
  - 8 users: 2 `STUDENT` (`DEMO-PIN-1`, `DEMO-PIN-2` — currently `sectionId: null`, flagged for administrative section placement), 1 `LECTURER` (`DEMO-EMP-3`), 1 `LAB_TECHNICIAN` (`DEMO-EMP-4`), 1 `HOD` (`DEMO-EMP-5`), 1 `VICE_PRINCIPAL` (`DEMO-EMP-6`), 1 `PRINCIPAL` (`DEMO-EMP-7`), 1 `ADMIN` (`DEMO-EMP-8`).
- **Courses & Academic Records**:
  - 8 courses (`Operating Systems` `PUBLISHED`, `full stack` `DELETED`, 6 `ARCHIVED`), 2 enrollments, 7 lessons, 1 video progress, 2 media objects, 3 daily requirements, 1 physical note submission, 4 assignments, 2 notices.

### 3. Identified Structural Gaps & Consolidation Plan
1. **No unified hierarchy above/below `Branch`/`AcademicSection`**: Missing `Institution`, `AcademicYear`, `YearOfStudy`, `Semester`, `AcademicPeriod`.
2. **String-based `branch`/`semester` on `Course` & `AcademicSection`**: Add relational foreign keys (`institutionId`, `academicYearId`, `yearOfStudyId`, `semesterId`, `subjectId`, `CourseTarget`, `CourseSubject`) while preserving existing text columns for backwards compatibility.
3. **Missing assignment entities**: Added `student_section_assignments`, `class_teacher_assignments`, `subject_faculty_assignments`, `laboratory_technician_assignments`, `subjects`, `section_subjects`, `academic_assignment_history`.
4. **Physical Notes & Evaluation Engine**: Extend `Requirement` and `physical_notes_submissions` with `evaluation_periods`, `evaluation_rubrics`, `evaluation_rubric_scores`, `physical_notes_evaluations`, `evaluation_categories`, `evaluation_schemes`, `evaluation_scheme_components`, `evaluation_records`, `student_subject_marks`, `student_academic_results`, `result_publications`, `result_corrections`.
5. **Ranking & Privacy**: Implement `ranking_configurations`, `ranking_periods`, `student_rank_snapshots`, `academic_achievements`, and student `alias` + `rankingOptIn` separation between official ranking registers and peer-facing leaderboards.
6. **Non-destructive Migration Rule**: Never reset or truncate Neon tables; backfill existing `Department`, `AcademicSection`, `User`, `Course`, and `PhysicalNoteSubmission` rows safely and expose incomplete academic mapping flags to administrators.

## Phases 2–9: Implemented Architecture Summary (GIET Polytechnic College)

- **SQL Schema & Migrations (`database/migrations/`)**:
  - Deployed non-destructive migration `20261204000000_academic_architecture_restructuring` to live Neon PostgreSQL, preserving all 8 user accounts, 2 departments, 1 section, 8 courses, and historical learning records.
  - Seeded `GIET Polytechnic College` (`GIET-POLY`), `2026-2027` active academic year, 3 Years of Study, Semesters 1/3/4/5/6, `Mid-Sem Evaluation Period`, 8 weighted evaluation categories, default `20/20/20/40` evaluation scheme (`PHYSICAL_NOTES` 20%, `ASSIGNMENT` 20%, `PRACTICAL` 20%, `INTERNAL_EXAM` 40%), and competition `RANK()` configuration.
- **Backend Modules (`src/server/`)**:
  - `academic-scope.service.ts`: `AcademicScopeService` and `comparePin` natural alphanumeric PIN sorting (`0024-CS-001` < `0024-CS-002` < `0024-CS-010`), plus authority separation ensuring Class Teachers cannot override marks awarded by another subject lecturer without approved result correction.
  - `evaluation-engine.ts`: Pure math and PDF generation helpers (`validateMarkRange`, `validateSchemeWeights`, `computeWeightedComponent`, `calculateSubjectEvaluation`, `calculateCohortRankings`, `buildSimplePdf`). Missing required assessments produce `INCOMPLETE` rather than silent zero scores.
  - `academics.module.ts`: Full REST tree, Department/Branch/Section/Year/Period/Subject CRUD, Section Workspace endpoints (`/sections/:id/overview`, `/students`, `/faculty`, `/subjects`), Class Teacher & Subject Faculty allocations, Lab Technician boundaries, Student Academic Profile (`/students/:id/academic-profile`), and Faculty Assignment Desk (`/faculty/my-assignments`).
  - `evaluation.module.ts`: Rubrics, 10-status Physical Notes Evaluation Register (`/sections/:id/physical-notes`, `/physical-notes/evaluations`, `/bulk`), Weighted Evaluation Schemes, Marks Register (`/sections/:id/marks-register`), Result Calculation/Publication (`/results/calculate`, `/publish`), Result Corrections (`/results/corrections`), Competition Ranking Engine across Section/Class/Branch/Department cohorts, Executive Monitoring (`/monitoring/executive`), Certificates, and CSV/PDF reports.
- **Frontend Modules (`src/client/`)**:
  - `academic-context.tsx`: Zustand store persisting active department/branch/semester/section/subject selection in `localStorage`.
  - `academics.tsx`: `AcademicExplorer` and unified 17-tab `SectionWorkspace` (`Overview`, `Students`, `Class Teacher`, `Subject Faculty`, `Subjects`, `Courses`, `Study Materials`, `Assignments`, `Practicals`, `Physical Notes`, `Evaluation Register`, `Marks Register`, `Academic Results`, `Rankings`, `Leaderboard`, `Announcements`, `Reports`).
  - `portals.tsx`: Dedicated role portals (`FacultyWorkspacePage`, `StudentAcademicProfilePage`, `ExecutiveDashboardPage` with Recharts, `AdminRankingsPage`, `StudentResultsPortal`, `EvaluationSchemesAdmin`).
  - `main.tsx`, `courses.tsx`, `operations.tsx`, `api.ts`: Role-tailored sidebar links, multi-section course targeting & sequential lesson unlock, faculty practical grading guards, and alias-protected student leaderboards.
