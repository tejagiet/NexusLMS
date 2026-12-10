# How NEXUS LMS works

## Follow one operation through the stack

When the student opens a lesson, the browser uses React Router to match a URL to the course page. TanStack Query requests the course details from NestJS and stores the returned data for the page. The route guard verifies the session. The course query checks that the student is enrolled and that the course is published. The API runs parameterized SQL queries through `pg` against Neon PostgreSQL and returns the matching rows. This is how the interface displays course content while other students' private records remain outside the response.

For a video, the browser requests a separate playback URL. The API verifies course access again. Backblaze can then serve the MP4 directly. The local storage adapter signs a ticket and serves the requested bytes from disk. The video element uses byte ranges to jump through the file. The last position and merged playback intervals are saved for the enrolled user.

## Read the source by responsibility

| File | What to study |
| --- | --- |
| `src/client/main.tsx` | Session restoration, portal navigation and dashboard requests |
| `src/client/academic-context.tsx` | Persisted Zustand institutional hierarchy context store |
| `src/client/academics.tsx` | Centralized Academic Explorer and 17-tab Section Workspace |
| `src/client/portals.tsx` | Faculty Classes/Subjects desk, Executive Recharts telemetry, Rankings Register, Schemes/Corrections, Student Results & Profile |
| `src/client/courses.tsx` | Catalog, course creation, multi-section targets, upload and the player |
| `src/client/daily.tsx` | Student activity completion, read-only physical notes status, and the Faculty Physical Notes Verification Portal |
| `src/server/auth.ts` | Password verification, JWT claims, refresh rotation and active role |
| `src/server/core.ts` | Record scope, `courseAccess` section allocations, input validation and Kolkata academic dates |
| `src/server/academic-scope.service.ts` | Section/department/grading authorization and natural PIN collation (`comparePin`) |
| `src/server/academics.module.ts` | Academic Explorer tree, Section Workspace APIs, Class Teacher, Subject Faculty, Student Profile |
| `src/server/evaluation-engine.ts` | Pure weight validation, weighted evaluation completeness, tie-aware competition `RANK()` & PDF generator |
| `src/server/evaluation.module.ts` | Physical Notes Evaluation Register, Rubrics, Evaluation Schemes, Marks Register, Result Publication, Corrections, Rankings & Reports |
| `src/server/courses.ts` | Course creation, multi-targeting, lessons, enrollment and publication |
| `src/server/media.ts` | Media provider, upload capacity and signed reads |
| `src/server/learning.ts` | Daily requirements, video progress, activity completion, physical notes verification, bulk verification, authority summaries and CSV reports |
| `src/server/operations.ts` | Notices, daily notice generation, assignments, faculty practical grading and account controls |
| `database/migrations/` | Normalized relational SQL structure and constraints on Neon PostgreSQL |
| `src/server/db.ts` | Direct `pg.Pool` database service and transaction helper |
| `tests/evaluation-engine.test.ts` | Focused unit tests for weighted marks, completeness rules, tie-aware ranks and natural PIN sorting |
| `tests/workflow.test.ts` | End-to-end API workflow & academic hierarchy integration suites with real SQL and HTTP requests |

## Understand the key technologies

React keeps interactive pages synchronized with the current screen state. TypeScript supplies types during development. Vite bundles browser assets. NestJS uses controllers to define HTTP routes, guards to validate sessions and injected providers for services. PostgreSQL enforces relationships and uniqueness via parameterized `pg` SQL queries, and `database/migrations/` records changes to database structure.

Backblaze B2 is an S3-compatible object store. A signed URL delegates one short-lived file operation and contains authentication material. Anyone with the live URL can attempt that operation. A private lesson still requires authentication and enrollment to obtain a fresh URL. The quotas in the LMS track reserved and ready storage bytes. Provider billing and transfer consumption need separate provider checks.

Day-to-day technical decisions should preserve the separation between learning activity and faculty verification. A watched interval estimates which portion of a video the browser played, and `daily_activity_completions` tracks daily activity completion. Only an authorized faculty reviewer can confirm receipt and verify a student's physical notebook once required videos and daily learning activities are complete.

## Try it yourself

Use the installation instructions in the [README](../../README.md) and follow the [live demonstration](live-demonstration.md) with two fictional student accounts. Try to open the course as the unenrolled account. Study the test and explain why it expects a forbidden response. Then follow [deployment](../deployment.md) to see how hosted PostgreSQL and Backblaze change the environment without changing the course IDs.

The optional original practice asset [NEXUS Python demo](NEXUS_Python_Demo.mp4) runs for 12 seconds. Use a lesson duration of 12 seconds when uploading it to a draft course.
