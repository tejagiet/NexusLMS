CREATE TYPE "Role" AS ENUM ('STUDENT', 'LECTURER', 'LAB_TECHNICIAN', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN');

CREATE TYPE "Category" AS ENUM ('MANDATORY', 'ELECTIVE', 'ADDITIONAL');

CREATE TYPE "CourseStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'PUBLISHED', 'ACTIVE', 'COMPLETED', 'ARCHIVED');

CREATE TYPE "NoteStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'CORRECTIONS', 'RESUBMITTED', 'VERIFIED');

CREATE TYPE "MediaState" AS ENUM ('PENDING', 'READY', 'REJECTED');

CREATE TABLE "User" (
  "id" TEXT NOT NULL CONSTRAINT "User_pkey" PRIMARY KEY,
  "email" TEXT NOT NULL,
  "pin" TEXT,
  "employeeId" TEXT,
  "name" TEXT NOT NULL,
  "password" TEXT NOT NULL,
  "roles" "Role"[],
  "active" BOOLEAN NOT NULL DEFAULT true,
  "departmentId" TEXT
);

CREATE TABLE "Department" (
  "id" TEXT NOT NULL CONSTRAINT "Department_pkey" PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL
);

CREATE TABLE "Session" (
  "id" TEXT NOT NULL CONSTRAINT "Session_pkey" PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "digest" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Course" (
  "id" TEXT NOT NULL CONSTRAINT "Course_pkey" PRIMARY KEY,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "subjectCode" TEXT NOT NULL,
  "semester" TEXT NOT NULL,
  "branch" TEXT NOT NULL,
  "category" "Category" NOT NULL,
  "status" "CourseStatus" NOT NULL DEFAULT 'DRAFT',
  "ownerId" TEXT NOT NULL,
  "departmentId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Lesson" (
  "id" TEXT NOT NULL CONSTRAINT "Lesson_pkey" PRIMARY KEY,
  "courseId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "unit" TEXT NOT NULL,
  "chapter" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "duration" INTEGER NOT NULL
);

CREATE TABLE "Enrollment" (
  "id" TEXT NOT NULL CONSTRAINT "Enrollment_pkey" PRIMARY KEY,
  "courseId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Progress" (
  "id" TEXT NOT NULL CONSTRAINT "Progress_pkey" PRIMARY KEY,
  "lessonId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "coverage" JSONB NOT NULL,
  "completed" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "Requirement" (
  "id" TEXT NOT NULL CONSTRAINT "Requirement_pkey" PRIMARY KEY,
  "courseId" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "objectives" TEXT NOT NULL,
  "deadline" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "Note" (
  "id" TEXT NOT NULL CONSTRAINT "Note_pkey" PRIMARY KEY,
  "requirementId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "status" "NoteStatus" NOT NULL DEFAULT 'DRAFT'
);

CREATE TABLE "Revision" (
  "id" TEXT NOT NULL CONSTRAINT "Revision_pkey" PRIMARY KEY,
  "noteId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "feedback" TEXT,
  "reviewerId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Media" (
  "id" TEXT NOT NULL CONSTRAINT "Media_pkey" PRIMARY KEY,
  "courseId" TEXT NOT NULL,
  "lessonId" TEXT,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "bytes" BIGINT NOT NULL,
  "state" "MediaState" NOT NULL DEFAULT 'PENDING',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Notice" (
  "id" TEXT NOT NULL CONSTRAINT "Notice_pkey" PRIMARY KEY,
  "authorId" TEXT NOT NULL,
  "departmentId" TEXT,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "published" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Assignment" (
  "id" TEXT NOT NULL CONSTRAINT "Assignment_pkey" PRIMARY KEY,
  "courseId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "instructions" TEXT NOT NULL,
  "deadline" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "Submission" (
  "id" TEXT NOT NULL CONSTRAINT "Submission_pkey" PRIMARY KEY,
  "assignmentId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "score" INTEGER,
  "feedback" TEXT,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "PracticalRecord" (
  "id" TEXT NOT NULL CONSTRAINT "PracticalRecord_pkey" PRIMARY KEY,
  "courseId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "recorderId" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "observations" TEXT NOT NULL,
  "verifiedAt" TIMESTAMP(3)
);

CREATE TABLE "Audit" (
  "id" TEXT NOT NULL CONSTRAINT "Audit_pkey" PRIMARY KEY,
  "actorId" TEXT,
  "action" TEXT NOT NULL,
  "target" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "_LessonToRequirement" ("A" TEXT NOT NULL, "B" TEXT NOT NULL, CONSTRAINT "_LessonToRequirement_AB_pkey" PRIMARY KEY ("A","B"));
CREATE INDEX "_LessonToRequirement_B_index" ON "_LessonToRequirement" ("B");
ALTER TABLE "_LessonToRequirement" ADD CONSTRAINT "_LessonToRequirement_A_fkey" FOREIGN KEY ("A") REFERENCES "Lesson" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "_LessonToRequirement" ADD CONSTRAINT "_LessonToRequirement_B_fkey" FOREIGN KEY ("B") REFERENCES "Requirement" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "User_email_key" ON "User" ("email");

CREATE UNIQUE INDEX "User_pin_key" ON "User" ("pin");

CREATE UNIQUE INDEX "User_employeeId_key" ON "User" ("employeeId");

ALTER TABLE "User" ADD CONSTRAINT "User_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Department_code_key" ON "Department" ("code");

ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "Session_userId_idx" ON "Session" ("userId");

ALTER TABLE "Course" ADD CONSTRAINT "Course_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Course" ADD CONSTRAINT "Course_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Course_departmentId_status_idx" ON "Course" ("departmentId", "status");

ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Lesson_courseId_position_key" ON "Lesson" ("courseId", "position");

ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Enrollment_courseId_userId_key" ON "Enrollment" ("courseId", "userId");

CREATE INDEX "Enrollment_userId_idx" ON "Enrollment" ("userId");

ALTER TABLE "Progress" ADD CONSTRAINT "Progress_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Progress" ADD CONSTRAINT "Progress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Progress_lessonId_userId_key" ON "Progress" ("lessonId", "userId");

ALTER TABLE "Requirement" ADD CONSTRAINT "Requirement_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Requirement_courseId_date_key" ON "Requirement" ("courseId", "date");

ALTER TABLE "Note" ADD CONSTRAINT "Note_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "Requirement" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Note" ADD CONSTRAINT "Note_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Note_requirementId_userId_key" ON "Note" ("requirementId", "userId");

ALTER TABLE "Revision" ADD CONSTRAINT "Revision_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Revision" ADD CONSTRAINT "Revision_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Revision_noteId_createdAt_idx" ON "Revision" ("noteId", "createdAt");

ALTER TABLE "Media" ADD CONSTRAINT "Media_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Media" ADD CONSTRAINT "Media_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Media_key_key" ON "Media" ("key");

CREATE INDEX "Media_state_expiresAt_idx" ON "Media" ("state", "expiresAt");

ALTER TABLE "Notice" ADD CONSTRAINT "Notice_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Submission" ADD CONSTRAINT "Submission_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Submission" ADD CONSTRAINT "Submission_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Submission_assignmentId_userId_key" ON "Submission" ("assignmentId", "userId");

ALTER TABLE "PracticalRecord" ADD CONSTRAINT "PracticalRecord_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PracticalRecord" ADD CONSTRAINT "PracticalRecord_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PracticalRecord" ADD CONSTRAINT "PracticalRecord_recorderId_fkey" FOREIGN KEY ("recorderId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "PracticalRecord_courseId_date_idx" ON "PracticalRecord" ("courseId", "date");

CREATE INDEX "Audit_actorId_createdAt_idx" ON "Audit" ("actorId", "createdAt");