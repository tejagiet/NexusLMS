# Live demonstration guide

## Before the session

Start the data service, API and frontend with the [README](../../README.md). Seed the fictional accounts. Have a short H.264 MP4 available and note its duration in seconds. Use the local storage provider for an offline demonstration. Use a configured private B2 bucket to demonstrate direct cloud streaming.

## Course creation and publication

1. Sign in as the lecturer. Select **New course** and create a mandatory course.
2. Open **Manage course** and add a lesson with a unit, chapter and exact video duration.
3. Select the lesson and attach the MP4. Wait for the media confirmation and preview it.
4. Submit the course for review. Sign out and sign in as the HOD.
5. Open the course from **Course management**, approve it and publish it.
6. Return to the lecturer portal, enroll Asha Rao from the eligible student list and assign today's learning with unit, topic, required learning activities and an India-time deadline.

## Student learning and physical notebook verification

1. Sign in as Asha. Use the catalog to enroll in an eligible elective or additional course and open **My courses** to see multiple enrollments.
2. Open today's requirement from **Daily learning**. Play the assigned video, seek and pause. Reopen the lesson to show resume, then watch the remaining portions until video completion reaches 90%+.
3. Mark the required daily learning activity completed on **Daily learning**. Point out that there is no online notes editor or upload box — students prepare handwritten notes in a physical notebook and hand it to faculty.
4. Return as the lecturer and open **Physical notes verification**. Filter to the academic date. Mark Asha's physical notebook **Physical Notes Received**, then **Corrections Required** with remarks.
5. Sign in as Asha to show the correction alert in **Daily learning** and **Notifications**.
6. Return as the lecturer, move the notebook to **Under Verification**, then click **Approve & Verify Physical Notes** (individual or bulk). Show **Faculty Verified** and **Daily Academic Completed**.
7. Export the daily CSV. Use **Generate daily physical notes notice** in **Academic notices** to publish a notice from actual submission records and confirm it appears in the student notification view.

## Laboratory and supervision

Record observations against an enrolled student using **Practicals** in a course accessible to the laboratory technician. The technician can verify the record. Use the HOD portal for department-scoped monitoring and department-wise progress, and use the vice principal and principal portals for institution-level monitoring. Explain how the signed links, the media migration utility and the proposed institutional identity adapter work.

## Institutional Hierarchy, Section Workspace & Evaluation Engine

1. Sign in as **Principal** or **HOD** and open **Academic Explorer** (`/academics`). Show the unified **GIET Polytechnic College** hierarchy tree (Department → Branch → Academic Year → Year of Study → Semester → Section).
2. Click any section (e.g. `AI-1`) to open its **17-tab Section Workspace** (`/sections/:id/overview`) and note how the selected section persists across tabs in the top breadcrumb.
3. On the **Students**, **Class Teacher**, and **Subject Faculty** tabs, demonstrate natural PIN sorting (`0024-CS-001 < 0024-CS-002 < 0024-CS-010`), active Class Teacher assignment + history, and Theory/Practical Subject Faculty mapping.
4. Open **Evaluation Register** (`/sections/:id/evaluation-register`) to enter rubric criteria scores and publish physical notebook marks across the 10 submission statuses.
5. Open **Marks Register** and **Academic Results** (`/sections/:id/marks-register`, `/sections/:id/academic-results`), recalculate weighted totals (default 20/20/20/40), publish results, and submit an approved correction under **Schemes & Corrections** (`/schemes`).
6. Open **Rankings Register** (`/rankings-register`) and **Executive Monitoring** (`/executive`) to verify competition ranks, Recharts departmental telemetry, and CSV/PDF academic report exports.

## Troubleshooting

- A blank catalog usually means the demo seed has not run or the account belongs to a different department.
- An upload that fails in the browser needs an exact origin match and storage CORS permission. Check the response status in browser developer tools.
- If review approval is unavailable, check the course owner, role and departmental scope.
- If **Approve & Verify Physical Notes** is disabled or returns HTTP 409, verify that the student completed required videos and daily learning activities, and confirm the notebook was marked **Physical Notes Received** first.
- A Prisma connection error in the local demo is usually the embedded database not running or a loopback restriction. Verify port 5433 and use the connection strings from the README.
