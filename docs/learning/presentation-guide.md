# NEXUS LMS presentation guide

Use about 10 minutes. Give the workflow slides the most time and keep the technology overview brief.

## 1. NEXUS LMS

**Institutional learning and course management**

Academic project demonstration

Introduce the standalone demonstration and the college integration objective.

## 2. Abstract

**The LMS connects course delivery to physical notebook verification.**

A lecturer publishes content through scoped approval. An enrolled student watches assigned lessons, completes learning activities and hands a physical notebook to faculty. Faculty verification determines daily academic completion.

Explain the separation between video telemetry, learning activity completion and faculty-verified physical notebooks.

## 3. Introduction

**A shared workspace for the diploma learning cycle**

Seven portals support students, lecturers, lab technicians, department heads, vice principals, principals and system administrators.

Explain which roles use the same data at different levels of authorization.

## 4. Problem Statement

**Academic follow-up requires more than a video link.**

Teams need a way to assign lessons by date, verify physical notebook submissions, preserve review history and report who received faculty verification.

Describe the coordination problem as the project brief, without making claims about a specific institution.

## 5. Project Objectives

**Make each stage of the academic workflow visible.**

Enable scoped course publication, private playback, daily learning activities and physical notebook verification. Retrieve reports and daily notices from saved academic records.

Set expectations for the local verification and distinguish hosted integration.

## 6. Project Scope

**The demo follows one course from draft to verified physical notes.**

The implementation includes text assignments, practical records, notices, individual and bulk physical verification and account controls. Advanced assessments and curriculum administration remain pending.

Identify where the local walk-through ends and refer to PROJECT_STATUS.md.

## 7. Existing System

**Reference workflow used for the project**

The design brief assumes instructors share media, inspect handwritten notebooks informally and compile completion responses through separate channels.

Treat the reference workflow as the problem model. An institutional discovery exercise is still required.

## 8. Limitations of Existing System

**Separate channels fragment evidence.**

A video view does not confirm a submitted physical notebook. Paper checklists or message threads do not give a consistent departmental report or review history.

Walk through the difference between a content delivery event and faculty verification.

## 9. Proposed System

**Course delivery and physical notebook verification share one course record.**

Enrollment links students to lessons. Daily requirements connect lessons and activities to `physical_notes_submissions`. Verification records and review history preserve decisions and remarks.

Use the data relationship to explain how department-wise and office-level reports are derived.

## 10. Advantages of NEXUS LMS

**Faculty can verify physical notebooks individually or in bulk.**

Students can resume playback and view verification remarks. Scope checks limit record visibility. Daily CSV reports and auto-generated notices reflect actual submission records.

Give a concrete example in which an HOD sees one department while the principal can open institution-wide monitoring.

## 11. Hardware Requirements

**The demo uses one development computer and a browser.**

A Windows computer can run Node.js and the local development database. A future Windows media host needs enough storage for recordings and backups.

No institutional sizing exercise was performed. Explain how media volume informs storage sizing.

## 12. Software Requirements

**Install Node.js, pnpm and a modern browser.**

The project builds on Windows. PostgreSQL and a private storage provider support hosted operation. Docker is optional.

Use the repository README during setup. Explain the difference between the two local demo processes and hosted providers.

## 13. Technology Stack

**The browser, API and database have distinct roles.**

React and Vite render the interface. NestJS validates and authorizes REST calls. Prisma accesses PostgreSQL. The AWS SDK signs B2 requests.

Name a project file demonstrating each runtime layer.

## 14. System Architecture

**The API authorizes media access before the browser streams.**

The web client uses REST for records. PostgreSQL stores relationships, activity and physical verification records. B2 or the local adapter returns course media bytes.

Point out the separate object-storage path and the local media fallback.

## 15. Database Architecture and ER Diagram

**Constraints protect enrollment and physical submission uniqueness.**

Users and courses join through enrollments. Requirements link to lessons and `daily_activity_completions`. `physical_notes_submissions`, `physical_notes_verifications` and `physical_notes_review_history` preserve the audit trail.

Show the one-to-many verification and review history relationships and the uniqueness constraints implemented in Prisma.

## 16. Course Creation and Enrollment

**An authorized reviewer approves the course before publication.**

Draft courses contain ordered lessons. After publication, students join eligible electives and additional courses. Scoped staff assign mandatory enrollment.

Use the course editor to add a lesson, then change roles for approval.

## 17. Video Uploading and Streaming

**Reservations protect capacity before upload.**

The API signs a PUT and verifies stored size. The authorized player requests a signed read URL and persists the last playback position.

Explain HTTP 206 and the difference between an application quota and provider usage.

## 18. Mandatory Daily Learning Workflow

**Completion requires videos, activities, physical receipt and faculty verification.**

Faculty set the date, unit, topic, activities and deadline. Students watch videos, complete activities and submit handwritten notebooks physically. Faculty confirm receipt and verify.

Walk through all 10 submission statuses and confirm students cannot self-verify.

## 19. Student Portal

**The dashboard shows enrolled courses, notifications and today’s work.**

The catalog, lesson player, daily learning activity checklist, physical verification status and notifications are accessible within one portal without any digital notes editor.

Use the screenshot to identify the path to daily requirements, notifications and courses.

## 20. Lecturer Portal and Physical Notes Verification

**Faculty can move from course management to individual and bulk verification.**

Use Manage course to add lessons and assign daily learning. Use Physical notes verification to mark notebooks Received, Under Verification, Corrections Required, Resubmission Required, Verified or Exempted.

Highlight video completion %, PIN numbers, faculty remarks and bulk actions.

## 21. Lab Technician Portal

**Practical records connect observations to enrolled students.**

Technicians work with accessible courses and verify recorded practicals. Academic staff control assignment grading.

Explain that laboratory readiness, inventory and schedules remain planned.

## 22. HOD, Vice Principal and Principal Portals

**Monitoring expands according to authority scope.**

Higher authorities monitor learning completion, physical submission rates, pending verifications, corrections and department-wise academic progress alongside daily CSV reports.

Compare the scopes shown in the diagram and discuss access to student data.

## 23. Application Screenshots and Results

**The local workflow passed its automated API test.**

The API test covered course review, physical notebook verification, bulk verification, daily notices and record isolation. A browser run verified playback and position resume.

Use the captured screenshot to anchor the results. Separate hosted credentials and deployment checks from local tests.

## 24. Security, Testing and Future Enhancements

**Session checks and record filters protect academic data.**

Argon2id and rotating sessions support standalone accounts. The Neon database was migrated safely to physical notes tables. Live B2 verification and campus identity integration remain pending.

Point to the test commands and storage migration design. Explain why telemetry is not attendance.

## 25. Conclusion and References

**NEXUS LMS demonstrates the course-to-physical-verification workflow.**

Source of record: the checked-in implementation and tests. Technical references: React, NestJS, Prisma, Neon and Backblaze B2 documentation.

Close with the current demonstration scope and the next institutional integration checkpoint.
