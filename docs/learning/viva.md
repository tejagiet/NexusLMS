# 100 NEXUS LMS viva questions

### 1. What problem does NEXUS LMS solve?

It connects digital course delivery with daily academic tasks and faculty review.

### 2. Who uses the system?

Students, lecturers, lab technicians, HODs, vice principals, principals and technical administrators.

### 3. What is a mandatory course?

A course assigned by authorized staff or institutional rules for compulsory learning.

### 4. What is an elective course?

A course a student can choose from an eligible catalog.

### 5. What is an additional course?

A course intended for supplementary learning or skill development.

### 6. Why is multiple enrollment important?

A student can study several subjects and track progress independently in each.

### 7. What is the standalone mode?

A deployment with independent accounts and an independent academic database.

### 8. What is integrated mode intended to do?

Use institutional identity and roster services while retaining LMS-owned academic records.

### 9. What is the principal workflow?

Create a course, publish it, enroll students, assign daily videos and activities, receive physical notebooks and verify them.

### 10. Does completing a video verify academic work?

Faculty verification requires completed videos, completed daily learning activities, physical notebook receipt and an authorized faculty decision.

### 11. What is React?

A library for building interfaces from components that render from application state.

### 12. Why use TypeScript?

It catches many type mismatches during development and documents the shape of application data.

### 13. What does Vite do?

It serves the development frontend and builds optimized production assets.

### 14. What does React Router do?

It maps browser routes to portal screens and enables navigation without page reloads.

### 15. What is TanStack Query used for?

Fetching API data, caching results, coordinating loading states and refetching after changes.

### 16. Why use Lucide icons?

They provide consistent interface symbols for navigation and actions.

### 17. What is Tailwind used for here?

The Vite integration provides the CSS pipeline and utilities alongside project styling.

### 18. What is a responsive interface?

An interface that adjusts to viewport size and remains usable on phones and desktops.

### 19. How does the mobile navigation work?

The desktop sidebar becomes a drawer that can be opened or dismissed from the top bar.

### 20. How is theme selection saved?

The interface stores the light or dark preference in browser local storage.

### 21. What is NestJS?

A Node.js framework that organizes HTTP APIs around modules, controllers and injected providers.

### 22. What is a controller?

A class that connects HTTP routes and methods to application operations.

### 23. What is dependency injection?

NestJS supplies a class with its dependencies through providers such as the database client.

### 24. What is a guard?

Code that evaluates whether an HTTP request may reach a controller.

### 25. What is a REST API?

An HTTP interface that uses routes and methods to read or change resources.

### 26. Why validate input on the server?

Client validation can be bypassed, so the API must enforce required fields and constraints.

### 27. How does this API validate payloads?

Zod schemas parse untrusted request bodies before business operations run.

### 28. What is Swagger used for?

It exposes an OpenAPI description with discoverable HTTP routes.

### 29. What is CORS?

A browser policy controlled by server headers that specifies which origins may read cross-origin responses.

### 30. What does the health route verify?

It checks that the API can execute a database query.

### 31. What is PostgreSQL?

A relational database that supports constraints, transactions and structured queries.

### 32. What is Neon?

A hosted PostgreSQL service intended for the cloud deployment.

### 33. What is Prisma?

An ORM and migration tool that generates typed client methods from a database schema.

### 34. What is an ORM?

A layer that maps database models and records to programming-language objects and queries.

### 35. What is a migration?

A versioned database structure change that can be applied consistently across environments.

### 36. What is a foreign key?

A constraint that protects references between records, such as a lesson and its parent course.

### 37. What is a unique constraint?

A database rule preventing two rows from sharing a key or key combination.

### 38. How are duplicate enrollments prevented?

The enrollment table enforces one row for each course and user pair.

### 39. How are duplicate daily requirements prevented?

The requirement table enforces one row per course and academic date.

### 40. How are duplicate physical note submissions prevented?

The `physical_notes_submissions` table enforces one unique row per `requirement_id` and `student_id`, while `physical_notes_verifications` and `physical_notes_review_history` preserve every verification and status transition.

### 41. What is a database transaction?

A group of database operations committed together as one unit.

### 42. Why index a department and course status?

That index supports common queries for records visible to department reviewers.

### 43. Why avoid storing videos in PostgreSQL?

Large byte streams are better served from media storage while PostgreSQL maintains structured records.

### 44. What is a connection pool?

A mechanism that reuses database connections to control concurrent connection demand.

### 45. Why separate pooled and direct connection settings?

Application traffic can use a pool while database migration tools can use a direct connection.

### 46. What is Argon2id?

A memory-hard password hashing algorithm used to store password verifiers.

### 47. What is the purpose of an access token?

It authenticates requests for a limited period and identifies the current login session.

### 48. Why use a refresh token?

It restores the session and issues a new access token without reentering the password.

### 49. How is the refresh token protected?

It uses an HTTP-only cookie and the database stores its digest.

### 50. What is refresh token rotation?

A successful refresh replaces the previous secret so that it can no longer be used.

### 51. How does logout revoke access?

It revokes the session, clears the cookie and causes protected requests for that session to fail.

### 52. What happens when an account is deactivated?

Its sessions are revoked and the guard rejects requests for inactive users.

### 53. What is role-based access control?

The API checks whether the role permits an operation such as approval or grading.

### 54. What is record-level authorization?

The API checks whether the caller can access the specific course, student or file involved.

### 55. How is a lecturer's course scope determined?

The lecturer's scoped queries select courses owned by that user.

### 56. How is a department head's scope determined?

The API matches courses against the HOD's department ID.

### 57. How does an unenrolled student access the catalog?

The catalog can show eligible public course metadata while private lesson access requires enrollment.

### 58. Why record login failures?

The system uses them to apply a limited retry window and track authentication events.

### 59. Why keep credentials only on the backend?

Browser code and network traces are accessible to users of the frontend.

### 60. What is the remaining password-reset requirement?

An approved delivery channel and a short-lived single-use reset workflow still need integration.

### 61. What is object storage?

A service that stores data as objects addressed by keys.

### 62. What is Backblaze B2?

The planned private cloud location for course video and supporting files.

### 63. What does S3 compatibility mean?

The application can use supported S3 operations against the Backblaze B2 endpoint.

### 64. What is a presigned URL?

A URL that grants a limited operation on an object for a short time.

### 65. What does a presigned upload authorize?

An upload to the specific object key and signed request parameters.

### 66. Why reserve storage before upload?

The API accounts for concurrent outstanding uploads before issuing a URL.

### 67. How is uploaded size verified?

The API reads object metadata and compares its stored byte length with the reservation.

### 68. What is a storage quota race?

Two reservations could both observe free capacity before either is recorded unless allocation is serialized.

### 69. How does the app reduce that race?

A PostgreSQL transaction holds an advisory lock during quota accounting and reservation creation.

### 70. Why does Backblaze video traffic bypass NestJS?

The browser uses its signed URL to read the object directly from B2.

### 71. What is an HTTP Range request?

A request for selected byte positions in a resource.

### 72. What response indicates a fulfilled byte-range request?

HTTP 206 Partial Content.

### 73. Why does video seeking use Range requests?

The browser can fetch bytes near the desired position without restarting the entire transfer.

### 74. How does playback resume?

The UI loads the last saved second for the current learner and lesson.

### 75. What is unique coverage?

It is the sum of distinct watched intervals after merging overlaps.

### 76. What is the coverage threshold in the current implementation?

Ninety percent of the configured lesson duration.

### 77. Why may an entered video duration affect completion?

The server uses that duration as the denominator for coverage.

### 78. How does the local storage adapter authorize playback?

It issues a short-lived signed media ticket and verifies it before returning the file.

### 79. Why use a dry run for media migration?

It lists the affected objects and bytes before any copy or reference change.

### 80. What is preserved during rollback?

The original B2 object, course and lesson IDs, and student learning records.

### 81. Why use Asia/Kolkata for academic dates?

It aligns assignment dates and deadlines with the institution's local academic day.

### 82. What does a daily requirement contain?

A course, date, unit, topic, objectives, required learning activities, deadline and a set of required video lessons.

### 83. Why was the digital notes editor removed?

Students must prepare handwritten notes in physical notebooks and hand them directly to faculty; removing digital editors, rich-text drafts, autosave and student note uploads enforces genuine handwritten submissions.

### 84. Can students mark their own physical notes as received or verified?

No. Only authorized faculty roles (`LECTURER`, `HOD`, `VICE_PRINCIPAL`, `PRINCIPAL`) can record physical receipt and update verification statuses via `/api/physical-notes/verify` and `/api/physical-notes/bulk-verify`.

### 85. How are corrections and resubmissions recorded?

Faculty choose `Corrections Required` or `Resubmission Required`, enter remarks and `correctionsRequired`, and the API logs entries in `physical_notes_verifications` and `physical_notes_review_history`.

### 86. What are all ten submission statuses?

`Learning Pending`, `Learning Completed`, `Physical Notes Pending`, `Physical Notes Received`, `Under Verification`, `Corrections Required`, `Resubmission Required`, `Faculty Verified`, `Overdue` and `Exempted`.

### 87. What checks precede verification?

The API verifies faculty scope, student enrollment, 90%+ video completion across required lessons, daily learning activity completion and prior physical notebook receipt (`receivedAt`).

### 88. What does the daily CSV contain?

Student, PIN, department, course, unit, topic, academic date, video completion percentage, required activities, activities completed, learning status, physical submission status, verification status, verification timestamp, verified by, remarks, corrections required, daily completion and overall status.

### 89. Why protect CSV fields that begin with formula markers?

Some spreadsheet applications interpret those fields as formulas when users open the export.

### 90. How do students receive notifications and daily academic notices?

Students see automatic personal alerts for pending physical submissions, required corrections and verified notebooks via `/api/daily-learning/notifications`, and faculty can generate daily summary notices from real submission records via `/api/academic-notices/generate-daily`.

### 91. How is an assignment marked?

Academic staff enter a score and feedback within the course's scope.

### 92. What is a practical record?

A stored entry linking an enrolled student, course, experiment topic, date and observations.

### 93. What distinguishes practical verification from grading?

Eligible technical staff can verify that a practical record exists while academic staff control assignment marks.

### 94. What is a unit test?

A focused test of a rule or function, such as merging watched intervals.

### 95. What is an integration test?

A test that exercises several components together through their real interfaces.

### 96. What does the isolated API workflow test cover?

It combines sign-in, course approval, access checks, media ranges, enrollment, removal of digital note routes, student verification denial, physical notes verification, bulk verification, authority monitoring summaries, daily notice generation and auth lifecycle.

### 97. Why use fictional demo records?

They make testing and screenshots possible while protecting student privacy.

### 98. Which deployments still need live verification?

A provisioned Neon database, a private B2 bucket and the final HTTPS hostnames.

### 99. What is one limitation of playback telemetry?

A browser can report interactions and positions, while understanding requires academic evaluation.

### 100. What is the next step toward college integration?

Obtain the institutional contracts, map stable identifiers and validate authorization in a staging environment.

### 101. What is the centralized academic hierarchy in NEXUS LMS?

`Institution → Department → Branch (including sub-branches) → Academic Year → Year of Study → Semester → Academic Section`, with GIET Polytechnic College as the seeded root institution.

### 102. How does the Section Workspace maintain user context?

Selecting a department, branch, semester or section persists in a Zustand `localStorage` store (`useAcademicContext`), allowing seamless navigation across all 17 section tabs (`Overview`, `Students`, `Class Teacher`, `Subject Faculty`, `Subjects`, `Courses`, `Study Materials`, `Assignments`, `Practicals`, `Physical Notes`, `Evaluation Register`, `Marks Register`, `Academic Results`, `Rankings`, `Leaderboard`, `Announcements`, `Reports`) without re-selecting filters.

### 103. Why are student PINs stored as strings and sorted naturally?

Diploma college PINs such as `0024-CS-001` contain leading zeros and alphanumeric segments. Storing PINs as strings preserves leading zeros, and `comparePin` applies `localeCompare(..., { numeric: true, sensitivity: 'base' })` so `0024-CS-002` sorts before `0024-CS-010`.

### 104. Does a Class Teacher automatically gain permission to edit every subject's marks?

No. A Class Teacher can register students, view section metrics and export consolidated reports, but `assertSubjectFacultyGradingAuthority` ensures only faculty explicitly mapped to a section's subject (or HOD/leadership) can evaluate notebooks or enter marks for that subject.

### 105. How can multiple faculty teach the same subject or multiple targets use one course?

`SubjectFacultyAssignment` tracks separate `THEORY` and `PRACTICAL` faculty per section and subject with effective start/end dates and assignment history, while `CourseTarget` and `CourseSubject` map a single course across multiple sections, branches, semesters or college-wide cohorts.

### 106. What happens if a Laboratory Technician tries to submit final practical marks?

Lab Technicians can record practical observations and flag `notebookReceived`, while `PATCH /api/practicals/:id/grade` restricts final practical mark entry to authorized academic faculty, returning `403 Forbidden` to `LAB_TECHNICIAN`.

### 107. What ten lifecycle statuses does the Physical Notes Evaluation Register support?

`NOT_SUBMITTED`, `RECEIVED`, `UNDER_EVALUATION`, `EVALUATED`, `CORRECTIONS_REQUIRED`, `RESUBMISSION_PENDING`, `RESUBMITTED`, `VERIFIED`, `OVERDUE` and `EXEMPTED`.

### 108. How does the backend weighted evaluation engine prevent unfair zeroing?

Default weights assign 20% Physical Notes, 20% Assignments, 20% Practicals and 40% Internal Exams (totaling 100%). If any required component is missing or still a draft, `calculateSubjectEvaluation` flags the result as `INCOMPLETE` rather than treating missing marks as zero.

### 109. Can published evaluation marks be silently overwritten?

No. Once `POST /api/evaluations/publish` or `POST /api/results/publish` freezes marks, direct edits return `409 Conflict`. Faculty must submit a justified `ResultCorrection` request requiring approval from an HOD, Vice Principal or Principal, which increments `resultVersion` and recalculates marks and rankings.

### 110. How does the competition ranking engine handle ties and incomplete results?

Using `RANK()` competition semantics (`calculateCohortRankings`), equal scores receive the same rank and skip subsequent positions (e.g., `95 -> #1`, `90 -> #2`, `90 -> #2`, `85 -> #4`), while incomplete results receive `rank: null` (`PENDING_RESULT`). Multi-section rankings also verify comparable evaluation schemes before publishing combined standings.

### 111. How is student privacy balanced with achievement leaderboards?

Official section/class/branch/department rankings are visible strictly to authorized staff and to each student for their own records (`GET /api/students/me/rankings`), while peer-facing leaderboards only show students who explicitly opt in and optionally set a display alias.

### 112. What report formats does the Evaluation module export?

`GET /api/reports/academic` exports both formula-neutralized CSVs and formatted A4 landscape PDF registers (`buildSimplePdf`) for `RESULTS`, `RANKINGS`, `PHYSICAL_NOTES` and `FACULTY_ALLOCATION`.