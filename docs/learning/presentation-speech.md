# Ten-minute presentation speech

## 0:00–1:00 Introduction

Good morning. My project is NEXUS LMS, an institutional learning and course management system. It started from a simple academic workflow. A lecturer makes a recording available, assigns a unit, topic and daily learning activities for a particular date, and asks students to prepare handwritten notes in a physical notebook. The lecturer receives and verifies the physical notebook, logs remarks or corrections, and higher authorities monitor departmental progress without reconstructing it from separate registers or messages. NEXUS LMS connects those steps.

## 1:00–2:00 Requirements and scope

The workspace has six academic portals and one technical administration portal. Students can enroll in multiple eligible courses, and faculty can assign mandatory courses. Each course can contain ordered video lessons, study materials, assignments and practical records. The daily learning task connects a date, unit, topic, required activities, a deadline and video lessons to a course. Online digital note editors and student note uploads are excluded by design so students submit physical notebooks directly to faculty.

## 2:00–3:00 Architecture

The browser runs a React and TypeScript frontend. Vite serves and builds those pages, and React Router connects the portal views. When the browser needs a course or verification record, it sends a request to a NestJS API. The API checks the session and queries PostgreSQL through Prisma. PostgreSQL stores users, enrollments, lessons, requirements, video progress, activity completions, and the physical notes submission, verification and review history tables. Backblaze B2 and the local media adapter serve course videos and study materials.

## 3:00–4:00 Database design

In the entity relationship diagram, enrollment joins a user to a course uniquely. A daily requirement connects a course to one academic date and required lessons. `daily_activity_completions` tracks independent activity completion. `physical_notes_submissions` links each requirement and student uniquely, while `physical_notes_verifications` and `physical_notes_review_history` preserve every verification timestamp, faculty ID, remarks and corrections. Foreign keys and serializable transactions enforce data integrity and prevent duplicate records.

## 4:00–5:30 Course and media walkthrough

I start in the lecturer portal and create a course draft. After entering the subject details, I add a lesson with its unit, chapter and video duration, and attach an MP4 video via signed upload. I submit the course for review, then move to the department head portal to approve and publish it. Once published, I assign it to an eligible student and create today's daily learning requirement with unit, topic, required activities and lessons.

## 5:30–7:00 Learning and physical verification walkthrough

I sign in as the student and open the enrolled course. Playback uses HTTP Range and saves watched intervals and resume position. After reaching 90%+ video completion, I mark the daily learning activity completed and hand my handwritten physical notebook to the lecturer. Students cannot mark their own notebooks received or verified. In the Faculty Physical Notes Verification Portal, the lecturer can mark notebooks Received, Under Verification, Corrections Required, Resubmission Required, Verified or Exempted—individually or in bulk. Daily academic learning is marked completed only when videos, activities, physical receipt and faculty verification are all complete.

## 7:00–8:00 Practical, notifications and authority monitoring walkthrough

Technicians record and verify practicals, and academic staff grade assignments. Students receive alerts for pending physical submissions, corrections and verified notebooks, while faculty can generate daily academic notices directly from actual submission records. Lecturers monitor owned courses, HODs monitor their department, and vice principals and principals inspect institution-wide submission rates, pending verifications and department-wise progress, with one-click daily CSV export.

## 8:00–9:00 Security and verification

The standalone API stores password hashes using Argon2id, supports 8+ character passwords, validates access JWTs against active sessions and rotates refresh tokens. Every verification endpoint enforces role and course scope checks, blocking students from self-verification. Automated tests verified course approval, media Range delivery, removal of digital note endpoints, individual and bulk physical verification, authority summaries, daily notice generation and auth lifecycle. The Neon cloud database was safely migrated and verified.

## 9:00–10:00 Future work and conclusion

During institutional adoption, the LMS will connect to the college identity and academic directory using stable external identifiers while retaining course and physical verification records in PostgreSQL. NEXUS LMS brings video instruction, daily learning activities and physical notebook verification into one auditable workflow. Thank you.
