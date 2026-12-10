import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthGuard, AuthRequest } from './auth';
import { academicDate, canCreate, courseAccess, dateInput, Db, deadline, has, identifier, input, institution, type QueryClient, scopeSql, userFrom } from './core';
import { csvCell, dailyStatus, isDailyAcademicCompleted, learningStatusLabel, mergeCoverage, physicalStatusLabel, verificationStatusLabel, videoCompletionPercent } from './rules';
import type { PhysicalNoteStatus } from './types';

const verifyActionStatuses = ['RECEIVED', 'UNDER_VERIFICATION', 'CORRECTIONS_REQUIRED', 'RESUBMISSION_REQUIRED', 'VERIFIED', 'EXEMPTED'] as const;
const verifyInput = z.object({
  requirementId: identifier,
  studentId: identifier,
  status: z.enum(verifyActionStatuses),
  remarks: z.string().trim().max(5000).optional().default(''),
  correctionsRequired: z.string().trim().max(5000).optional().default('')
});
const bulkVerifyInput = z.object({
  items: z.array(z.object({ requirementId: identifier, studentId: identifier })).min(1).max(200),
  status: z.enum(verifyActionStatuses),
  remarks: z.string().trim().max(5000).optional().default(''),
  correctionsRequired: z.string().trim().max(5000).optional().default('')
});

type VerifyStatus = (typeof verifyActionStatuses)[number];

export type SqlCourseFilter = { sql: string; params: unknown[] };

function monitoringCourseFilterSql(
  actor: ReturnType<typeof userFrom>,
  alias = 'c',
  startParam = 1,
  includeLabTech = false
): SqlCourseFilter {
  if (institution(actor)) return { sql: 'TRUE', params: [] };
  if (has(actor, 'HOD') && actor.departmentId) {
    return { sql: `${alias}."departmentId" = $${startParam}`, params: [actor.departmentId] };
  }
  const p = `$${startParam}`;
  const labTechClause = includeLabTech
    ? `OR EXISTS (SELECT 1 FROM "laboratory_technician_assignments" lta WHERE lta."technician_id" = ${p} AND lta."active" = TRUE AND lta."section_id" = ${alias}."audienceSectionId")`
    : '';
  return {
    sql: `(
      ${alias}."ownerId" = ${p}
      OR EXISTS (SELECT 1 FROM "subject_faculty_assignments" sfa WHERE sfa."faculty_id" = ${p} AND sfa."active" = TRUE AND sfa."section_id" = ${alias}."audienceSectionId")
      OR EXISTS (SELECT 1 FROM "class_teacher_assignments" cta WHERE cta."lecturer_id" = ${p} AND cta."active" = TRUE AND cta."section_id" = ${alias}."audienceSectionId")
      ${labTechClause}
      OR EXISTS (
        SELECT 1 FROM "course_targets" ct
        JOIN "subject_faculty_assignments" sfa ON sfa."section_id" = ct."section_id"
        WHERE ct."course_id" = ${alias}."id" AND sfa."faculty_id" = ${p} AND sfa."active" = TRUE
      )
      OR EXISTS (
        SELECT 1 FROM "subject_faculty_assignments" sfa
        WHERE sfa."subject_id" = ${alias}."subject_id" AND sfa."faculty_id" = ${p} AND sfa."active" = TRUE
      )
    )`,
    params: [actor.id]
  };
}

function mapSubmissionRow(row: {
  id: string;
  requirement_id: string;
  student_id: string;
  course_id: string;
  academic_date: string;
  status: PhysicalNoteStatus;
  received_by_id: string | null;
  received_at: Date | null;
  faculty_id: string | null;
  verified_at: Date | null;
  remarks: string | null;
  corrections_required: string | null;
  created_at: Date;
  updated_at: Date;
  submission_status: string;
  facId?: string | null;
  facName?: string | null;
  recId?: string | null;
  recName?: string | null;
}, history: {
  id: string;
  submissionId: string;
  facultyId: string;
  previousStatus: PhysicalNoteStatus;
  newStatus: PhysicalNoteStatus;
  academicDate: string;
  remarks: string | null;
  correctionsRequired: string | null;
  createdAt: Date;
  faculty: { id: string; name: string };
}[] = []) {
  return {
    id: row.id,
    requirementId: row.requirement_id,
    studentId: row.student_id,
    courseId: row.course_id,
    academicDate: row.academic_date,
    status: row.status,
    receivedById: row.received_by_id,
    receivedAt: row.received_at,
    facultyId: row.faculty_id,
    verifiedAt: row.verified_at,
    remarks: row.remarks,
    correctionsRequired: row.corrections_required,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submissionStatus: row.submission_status,
    faculty: row.facId && row.facName ? { id: row.facId, name: row.facName } : null,
    receivedBy: row.recId && row.recName ? { id: row.recId, name: row.recName } : null,
    history
  };
}

@Controller()
@UseGuards(AuthGuard)
export class LearningController {
  constructor(@Inject(Db) private readonly db: Db) {}

  @Post('daily-learning/requirements')
  async assign(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      courseId: identifier,
      date: dateInput,
      unit: z.string().trim().max(120).optional().default(''),
      topic: z.string().trim().min(1).max(160),
      objectives: z.string().trim().min(1).max(4000),
      requiredActivities: z.string().trim().max(4000).optional().default(''),
      deadline,
      lessonIds: z.array(identifier).min(1).max(100)
    }), body);
    const course = await courseAccess(this.db, actor, data.courseId);
    if (!['PUBLISHED', 'ACTIVE'].includes(course.status)) throw new ConflictException('Publish the course before assigning daily learning');
    const lessonIds = [...new Set(data.lessonIds)];
    const lessons = await this.db.queryAll<{ id: string; unit: string }>(
      `SELECT l."id", l."unit" FROM "Lesson" l
       WHERE l."id" = ANY($1::text[]) AND l."courseId" = $2
         AND EXISTS (SELECT 1 FROM "Media" m WHERE m."lessonId" = l."id" AND m."mime" = 'video/mp4' AND m."state" = 'READY'::"MediaState")
       ORDER BY l."position" ASC`,
      [lessonIds, course.id]
    );
    if (lessons.length !== lessonIds.length) throw new BadRequestException('Every required lesson must have a ready video in this course');
    if (academicDate(new Date(data.deadline)) < data.date) throw new BadRequestException('Deadline precedes the academic date');
    const unit = data.unit || [...new Set(lessons.map(lesson => lesson.unit))].join(', ');
    const requiredActivities = data.requiredActivities || data.objectives;
    return this.db.transaction(async tx => {
      const reqId = randomUUID();
      const row = await tx.queryOne<{
        id: string; courseId: string; date: string; topic: string; objectives: string;
        deadline: Date; unit: string; requiredActivities: string;
      }>(
        `INSERT INTO "Requirement" ("id", "courseId", "date", "unit", "topic", "objectives", "required_activities", "deadline")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING "id", "courseId", "date", "topic", "objectives", "deadline", "unit", "required_activities" AS "requiredActivities"`,
        [reqId, course.id, data.date, unit, data.topic, data.objectives, requiredActivities, new Date(data.deadline)]
      );
      for (const lId of lessonIds) {
        await tx.execute(
          `INSERT INTO "_LessonToRequirement" ("A", "B") VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [lId, reqId]
        );
      }
      return row;
    });
  }

  @Get(['daily-learning/today', 'daily-learning/progress'])
  async today(@Req() req: AuthRequest, @Query('date') date?: string) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const targetDate = date ? input(dateInput, date) : academicDate();

    const rows = await this.db.queryAll<{
      id: string; courseId: string; date: string; unit: string; topic: string;
      objectives: string; requiredActivities: string; deadline: Date;
      courseTitle: string; subjectCode: string;
    }>(
      `SELECT r."id", r."courseId", r."date", r."unit", r."topic", r."objectives",
              r."required_activities" AS "requiredActivities", r."deadline",
              c."title" AS "courseTitle", c."subjectCode"
       FROM "Requirement" r
       JOIN "Course" c ON c."id" = r."courseId"
       WHERE r."date" = $1
         AND c."status" IN ('PUBLISHED'::"CourseStatus", 'ACTIVE'::"CourseStatus", 'COMPLETED'::"CourseStatus")
         AND EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."courseId" = c."id" AND e."userId" = $2)
       ORDER BY r."topic" ASC
       LIMIT 100`,
      [targetDate, actor.id]
    );
    if (!rows.length) return [];

    const reqIds = rows.map(r => r.id);
    const [lessonRows, activityRows, submissionRows] = await Promise.all([
      this.db.queryAll<{
        requirementId: string; id: string; title: string; unit: string; chapter: string;
        duration: number; position: number; progPosition: number | null; progCompleted: boolean | null; progCoverage: unknown;
      }>(
        `SELECT lr."B" AS "requirementId", l."id", l."title", l."unit", l."chapter", l."duration", l."position",
                p."position" AS "progPosition", p."completed" AS "progCompleted", p."coverage" AS "progCoverage"
         FROM "_LessonToRequirement" lr
         JOIN "Lesson" l ON l."id" = lr."A"
         LEFT JOIN "Progress" p ON p."lessonId" = l."id" AND p."userId" = $2
         WHERE lr."B" = ANY($1::text[])
         ORDER BY l."position" ASC`,
        [reqIds, actor.id]
      ),
      this.db.queryAll<{ requirement_id: string; completed_at: Date }>(
        `SELECT "requirement_id", "completed_at" FROM "daily_activity_completions"
         WHERE "student_id" = $2 AND "requirement_id" = ANY($1::text[])`,
        [reqIds, actor.id]
      ),
      this.db.queryAll<{
        id: string; requirement_id: string; student_id: string; course_id: string; academic_date: string;
        status: PhysicalNoteStatus; received_by_id: string | null; received_at: Date | null;
        faculty_id: string | null; verified_at: Date | null; remarks: string | null;
        corrections_required: string | null; created_at: Date; updated_at: Date; submission_status: string;
        facId: string | null; facName: string | null; recId: string | null; recName: string | null;
      }>(
        `SELECT pns.*, fu."id" AS "facId", fu."name" AS "facName", ru."id" AS "recId", ru."name" AS "recName"
         FROM "physical_notes_submissions" pns
         LEFT JOIN "User" fu ON fu."id" = pns."faculty_id"
         LEFT JOIN "User" ru ON ru."id" = pns."received_by_id"
         WHERE pns."student_id" = $2 AND pns."requirement_id" = ANY($1::text[])`,
        [reqIds, actor.id]
      )
    ]);

    const subIds = submissionRows.map(s => s.id);
    const historyRows = subIds.length
      ? await this.db.queryAll<{
          id: string; submission_id: string; faculty_id: string;
          previous_status: PhysicalNoteStatus; new_status: PhysicalNoteStatus;
          academic_date: string; remarks: string | null; corrections_required: string | null;
          created_at: Date; facId: string; facName: string;
        }>(
          `SELECT h.*, fu."id" AS "facId", fu."name" AS "facName"
           FROM "physical_notes_review_history" h
           JOIN "User" fu ON fu."id" = h."faculty_id"
           WHERE h."submission_id" = ANY($1::text[])
           ORDER BY h."created_at" DESC`,
          [subIds]
        )
      : [];

    const lessonsByReq = new Map<string, typeof lessonRows>();
    for (const l of lessonRows) {
      const list = lessonsByReq.get(l.requirementId) ?? [];
      list.push(l);
      lessonsByReq.set(l.requirementId, list);
    }
    const activityByReq = new Map(activityRows.map(a => [a.requirement_id, a.completed_at]));
    const historyBySub = new Map<string, ReturnType<typeof mapSubmissionRow>['history']>();
    for (const h of historyRows) {
      const list = historyBySub.get(h.submission_id) ?? [];
      list.push({
        id: h.id,
        submissionId: h.submission_id,
        facultyId: h.faculty_id,
        previousStatus: h.previous_status,
        newStatus: h.new_status,
        academicDate: h.academic_date,
        remarks: h.remarks,
        correctionsRequired: h.corrections_required,
        createdAt: h.created_at,
        faculty: { id: h.facId, name: h.facName }
      });
      historyBySub.set(h.submission_id, list);
    }
    const subByReq = new Map(submissionRows.map(s => [s.requirement_id, mapSubmissionRow(s, historyBySub.get(s.id) ?? [])]));

    return rows.map(row => {
      const lessons = lessonsByReq.get(row.id) ?? [];
      const lessonShapes = lessons.map(lesson => ({
        duration: lesson.duration,
        progress: lesson.progCompleted === null ? [] : [{ position: lesson.progPosition ?? 0, completed: lesson.progCompleted, coverage: lesson.progCoverage }]
      }));
      const videoComplete = lessonShapes.length > 0 && lessonShapes.every(lesson => lesson.progress.some(p => p.completed));
      const videoPct = videoCompletionPercent(lessonShapes);
      const activityCompletedAt = activityByReq.get(row.id) ?? null;
      const activitiesCompleted = Boolean(activityCompletedAt);
      const submission = subByReq.get(row.id) ?? null;
      return {
        id: row.id,
        courseId: row.courseId,
        course: { title: row.courseTitle, subjectCode: row.subjectCode },
        date: row.date,
        unit: row.unit || [...new Set(lessons.map(lesson => lesson.unit))].join(', '),
        topic: row.topic,
        objectives: row.objectives,
        requiredActivities: row.requiredActivities || row.objectives,
        deadline: row.deadline,
        lessons: lessons.map(lesson => ({
          id: lesson.id,
          title: lesson.title,
          unit: lesson.unit,
          chapter: lesson.chapter,
          duration: lesson.duration,
          position: lesson.position,
          progress: lesson.progPosition === null ? [] : [{ position: lesson.progPosition, completed: Boolean(lesson.progCompleted) }]
        })),
        videoCompletionPercent: videoPct,
        videoComplete,
        activitiesCompleted,
        activityCompletedAt,
        learningComplete: videoComplete && activitiesCompleted,
        learningStatus: learningStatusLabel(videoComplete, activitiesCompleted),
        physicalSubmission: submission,
        physicalStatus: physicalStatusLabel(submission?.status),
        verificationStatus: verificationStatusLabel(submission?.status),
        dailyCompleted: isDailyAcademicCompleted(videoComplete, activitiesCompleted, submission?.status, submission?.receivedAt),
        status: dailyStatus(videoComplete, activitiesCompleted, submission?.status, row.deadline)
      };
    });
  }

  @Post('daily-learning/requirements/:id/complete-activity')
  async completeActivity(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const requirementId = input(identifier, id);
    const requirement = await this.db.queryOne<{ id: string }>(
      `SELECT r."id" FROM "Requirement" r
       JOIN "Course" c ON c."id" = r."courseId"
       WHERE r."id" = $1
         AND c."status" IN ('PUBLISHED'::"CourseStatus", 'ACTIVE'::"CourseStatus", 'COMPLETED'::"CourseStatus")
         AND EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."courseId" = c."id" AND e."userId" = $2)`,
      [requirementId, actor.id]
    );
    if (!requirement) throw new ForbiddenException();
    await this.db.execute(
      `INSERT INTO "daily_activity_completions" ("id", "requirement_id", "student_id")
       VALUES ($1, $2, $3)
       ON CONFLICT ("requirement_id", "student_id") DO NOTHING`,
      [randomUUID(), requirementId, actor.id]
    );
    return this.db.queryOne(
      `SELECT "id", "requirement_id" AS "requirementId", "student_id" AS "studentId", "completed_at" AS "completedAt"
       FROM "daily_activity_completions"
       WHERE "requirement_id" = $1 AND "student_id" = $2`,
      [requirementId, actor.id]
    );
  }

  @Get('daily-learning/notifications')
  async notifications(@Req() req: AuthRequest, @Query('date') date?: string) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const targetDate = date ? input(dateInput, date) : undefined;
    const params: unknown[] = [actor.id];
    const dateFilter = targetDate ? `AND r."date" = $${params.push(targetDate)}` : '';

    const requirements = await this.db.queryAll<{
      id: string; date: string; topic: string; deadline: Date; courseTitle: string;
    }>(
      `SELECT r."id", r."date", r."topic", r."deadline", c."title" AS "courseTitle"
       FROM "Requirement" r
       JOIN "Course" c ON c."id" = r."courseId"
       WHERE c."status" IN ('PUBLISHED'::"CourseStatus", 'ACTIVE'::"CourseStatus", 'COMPLETED'::"CourseStatus")
         AND EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."courseId" = c."id" AND e."userId" = $1)
         ${dateFilter}
       ORDER BY r."date" DESC, r."topic" ASC
       LIMIT 50`,
      params
    );
    if (!requirements.length) return [];
    const reqIds = requirements.map(r => r.id);
    const [lessonRows, activityRows, subRows] = await Promise.all([
      this.db.queryAll<{ requirementId: string; duration: number; progCompleted: boolean | null; progCoverage: unknown }>(
        `SELECT lr."B" AS "requirementId", l."duration", p."completed" AS "progCompleted", p."coverage" AS "progCoverage"
         FROM "_LessonToRequirement" lr
         JOIN "Lesson" l ON l."id" = lr."A"
         LEFT JOIN "Progress" p ON p."lessonId" = l."id" AND p."userId" = $2
         WHERE lr."B" = ANY($1::text[])`,
        [reqIds, actor.id]
      ),
      this.db.queryAll<{ requirement_id: string }>(
        `SELECT "requirement_id" FROM "daily_activity_completions"
         WHERE "student_id" = $2 AND "requirement_id" = ANY($1::text[])`,
        [reqIds, actor.id]
      ),
      this.db.queryAll<{
        id: string; requirement_id: string; status: PhysicalNoteStatus;
        remarks: string | null; corrections_required: string | null;
        verified_at: Date | null; updated_at: Date; facultyName: string | null;
      }>(
        `SELECT pns."id", pns."requirement_id", pns."status", pns."remarks", pns."corrections_required",
                pns."verified_at", pns."updated_at", u."name" AS "facultyName"
         FROM "physical_notes_submissions" pns
         LEFT JOIN "User" u ON u."id" = pns."faculty_id"
         WHERE pns."student_id" = $2 AND pns."requirement_id" = ANY($1::text[])`,
        [reqIds, actor.id]
      )
    ]);

    const lessonsByReq = new Map<string, { duration: number; progress: { completed: boolean }[] }[]>();
    for (const l of lessonRows) {
      const list = lessonsByReq.get(l.requirementId) ?? [];
      list.push({ duration: l.duration, progress: l.progCompleted === null ? [] : [{ completed: l.progCompleted }] });
      lessonsByReq.set(l.requirementId, list);
    }
    const activitySet = new Set(activityRows.map(a => a.requirement_id));
    const subByReq = new Map(subRows.map(s => [s.requirement_id, s]));

    const alerts: { id: string; kind: string; title: string; message: string; course: string; topic: string; date: string; timestamp: Date }[] = [];
    const now = new Date();
    for (const row of requirements) {
      const lessons = lessonsByReq.get(row.id) ?? [];
      const sub = subByReq.get(row.id);
      const videoComplete = lessons.length > 0 && lessons.every(lesson => lesson.progress.some(p => p.completed));
      const activitiesCompleted = activitySet.has(row.id);
      const status = dailyStatus(videoComplete, activitiesCompleted, sub?.status, row.deadline, now);
      if (sub?.status === 'VERIFIED') {
        alerts.push({
          id: sub.id + '-verified',
          kind: 'FACULTY_VERIFIED',
          title: 'Physical notebook verified',
          message: `${row.courseTitle} (${row.topic}): Faculty verified by ${sub.facultyName ?? 'Faculty'}${sub.remarks ? ' — ' + sub.remarks : ''}.`,
          course: row.courseTitle,
          topic: row.topic,
          date: row.date,
          timestamp: sub.verified_at ?? sub.updated_at
        });
      } else if (sub?.status === 'CORRECTIONS_REQUIRED' || sub?.status === 'RESUBMISSION_REQUIRED') {
        alerts.push({
          id: sub.id + '-corrections',
          kind: sub.status,
          title: sub.status === 'RESUBMISSION_REQUIRED' ? 'Notebook resubmission required' : 'Notebook corrections required',
          message: `${row.courseTitle} (${row.topic}): ${sub.corrections_required || sub.remarks || 'Update your physical notebook and submit it to faculty.'}`,
          course: row.courseTitle,
          topic: row.topic,
          date: row.date,
          timestamp: sub.updated_at
        });
      } else if (!sub || sub.status === 'PENDING') {
        alerts.push({
          id: row.id + '-pending',
          kind: status === 'Overdue' ? 'OVERDUE' : 'PENDING_SUBMISSION',
          title: status === 'Overdue' ? 'Physical notebook submission overdue' : 'Physical notebook submission pending',
          message: `${row.courseTitle} (${row.topic}): ${videoComplete && activitiesCompleted ? 'Learning is complete — submit your physical notebook to faculty.' : 'Complete assigned videos & learning activities, then submit your physical notebook.'}`,
          course: row.courseTitle,
          topic: row.topic,
          date: row.date,
          timestamp: row.deadline
        });
      }
    }
    return alerts;
  }

  @Post('learning/progress')
  async progress(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const data = input(z.object({ lessonId: identifier, position: z.number().int().min(0), from: z.number().int().min(0).optional(), to: z.number().int().min(0).optional() }), body);
    const lesson = await this.db.queryOne<{ id: string; duration: number }>(
      `SELECT l."id", l."duration" FROM "Lesson" l
       JOIN "Course" c ON c."id" = l."courseId"
       WHERE l."id" = $1
         AND c."status" IN ('PUBLISHED'::"CourseStatus", 'ACTIVE'::"CourseStatus", 'COMPLETED'::"CourseStatus")
         AND EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."courseId" = c."id" AND e."userId" = $2)`,
      [data.lessonId, actor.id]
    );
    if (!lesson) throw new ForbiddenException();
    return this.db.transaction(async tx => {
      const existing = await tx.queryOne<{ coverage: unknown }>(
        `SELECT "coverage" FROM "Progress" WHERE "lessonId" = $1 AND "userId" = $2`,
        [lesson.id, actor.id]
      );
      const coverage = mergeCoverage(existing?.coverage, data.from, data.to, lesson.duration);
      const completed = coverage.reduce((total, [start, end]) => total + end - start, 0) >= lesson.duration * 0.9;
      const position = Math.min(data.position, lesson.duration);
      return tx.queryOne(
        `INSERT INTO "Progress" ("id", "lessonId", "userId", "position", "coverage", "completed", "updatedAt")
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())
         ON CONFLICT ("lessonId", "userId")
         DO UPDATE SET "position" = EXCLUDED."position", "coverage" = EXCLUDED."coverage", "completed" = EXCLUDED."completed", "updatedAt" = NOW()
         RETURNING "id", "lessonId", "userId", "position", "coverage", "completed", "updatedAt"`,
        [randomUUID(), lesson.id, actor.id, position, JSON.stringify(coverage), completed]
      );
    }, 'SERIALIZABLE');
  }

  @Post('learning/lessons/:id/complete')
  async completeTopic(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const lessonId = input(identifier, id);
    const { completed } = input(z.object({ completed: z.boolean().optional().default(true) }), body ?? {});
    const lesson = await this.db.queryOne<{ id: string; duration: number }>(
      `SELECT l."id", l."duration" FROM "Lesson" l
       JOIN "Course" c ON c."id" = l."courseId"
       WHERE l."id" = $1
         AND c."status" IN ('PUBLISHED'::"CourseStatus", 'ACTIVE'::"CourseStatus", 'COMPLETED'::"CourseStatus")
         AND EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."courseId" = c."id" AND e."userId" = $2)`,
      [lessonId, actor.id]
    );
    if (!lesson) throw new ForbiddenException();

    return this.db.transaction(async tx => {
      const existing = await tx.queryOne<{ coverage: unknown }>(
        `SELECT "coverage" FROM "Progress" WHERE "lessonId" = $1 AND "userId" = $2`,
        [lesson.id, actor.id]
      );
      const coverage = completed
        ? mergeCoverage(existing?.coverage, 0, lesson.duration, lesson.duration)
        : [];
      const position = completed ? lesson.duration : 0;
      const saved = await tx.queryOne(
        `INSERT INTO "Progress" ("id", "lessonId", "userId", "position", "coverage", "completed", "updatedAt")
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())
         ON CONFLICT ("lessonId", "userId")
         DO UPDATE SET "position" = EXCLUDED."position", "coverage" = EXCLUDED."coverage", "completed" = EXCLUDED."completed", "updatedAt" = NOW()
         RETURNING "id", "lessonId", "userId", "position", "coverage", "completed", "updatedAt"`,
        [randomUUID(), lesson.id, actor.id, position, JSON.stringify(coverage), completed]
      );
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, $3, $4)`,
        [randomUUID(), actor.id, completed ? 'TOPIC_COMPLETED' : 'TOPIC_REOPENED', lesson.id]
      );
      return saved;
    }, 'SERIALIZABLE');
  }

  private async applyPhysicalVerification(
    tx: QueryClient,
    actor: ReturnType<typeof userFrom>,
    requirementId: string,
    studentId: string,
    status: VerifyStatus,
    remarks: string,
    correctionsRequired: string
  ) {
    const sc = scopeSql(actor, 'c', 2);
    const requirement = await tx.queryOne<{ id: string; courseId: string; date: string }>(
      `SELECT r."id", r."courseId", r."date"
       FROM "Requirement" r
       JOIN "Course" c ON c."id" = r."courseId"
       WHERE r."id" = $1 AND (${sc.sql})`,
      [requirementId, ...sc.params]
    );
    if (!requirement) throw new ForbiddenException('Requirement is outside your faculty scope');

    const enrolled = await tx.queryOne<{ id: string }>(
      `SELECT "id" FROM "Enrollment" WHERE "courseId" = $1 AND "userId" = $2`,
      [requirement.courseId, studentId]
    );
    if (!enrolled) throw new BadRequestException('Student is not enrolled in this course');

    const lessonRows = await tx.queryAll<{ id: string; duration: number; progCompleted: boolean | null; progCoverage: unknown }>(
      `SELECT l."id", l."duration", p."completed" AS "progCompleted", p."coverage" AS "progCoverage"
       FROM "_LessonToRequirement" lr
       JOIN "Lesson" l ON l."id" = lr."A"
       LEFT JOIN "Progress" p ON p."lessonId" = l."id" AND p."userId" = $2
       WHERE lr."B" = $1`,
      [requirementId, studentId]
    );
    const activityRow = await tx.queryOne<{ id: string }>(
      `SELECT "id" FROM "daily_activity_completions" WHERE "requirement_id" = $1 AND "student_id" = $2`,
      [requirementId, studentId]
    );
    const existing = await tx.queryOne<{
      id: string; status: PhysicalNoteStatus; received_by_id: string | null;
      received_at: Date | null; verified_at: Date | null; corrections_required: string | null;
    }>(
      `SELECT "id", "status", "received_by_id", "received_at", "verified_at", "corrections_required"
       FROM "physical_notes_submissions"
       WHERE "requirement_id" = $1 AND "student_id" = $2`,
      [requirementId, studentId]
    );

    const lessons = lessonRows.map(l => ({
      duration: l.duration,
      progress: l.progCompleted === null ? [] : [{ completed: l.progCompleted, coverage: l.progCoverage }]
    }));
    const videoComplete = lessons.length > 0 && lessons.every(lesson => lesson.progress.some(p => p.completed));
    const videoPct = videoCompletionPercent(lessons);
    const activitiesCompleted = Boolean(activityRow);

    if (status === 'VERIFIED') {
      if (!videoComplete) throw new ConflictException('Required video learning is incomplete');
      if (!activitiesCompleted) throw new ConflictException('Required daily learning activities are incomplete');
      if (!existing?.received_at) throw new ConflictException('Confirm physical notebook receipt before verification');
    }

    const now = new Date();
    const receivedAt = status === 'RECEIVED' ? (existing?.received_at ?? now)
      : status === 'UNDER_VERIFICATION' ? (existing?.received_at ?? now)
        : (existing?.received_at ?? null);
    const receivedById = status === 'RECEIVED' ? (existing?.received_by_id ?? actor.id)
      : status === 'UNDER_VERIFICATION' ? (existing?.received_by_id ?? actor.id)
        : (existing?.received_by_id ?? null);
    const verifiedAt = status === 'VERIFIED' ? now : (status === 'EXEMPTED' ? null : existing?.verified_at ?? null);
    const nextCorrections = (status === 'CORRECTIONS_REQUIRED' || status === 'RESUBMISSION_REQUIRED')
      ? (correctionsRequired || remarks)
      : (status === 'VERIFIED' || status === 'EXEMPTED' ? '' : (correctionsRequired || existing?.corrections_required || ''));

    const submission = await tx.queryOne<{
      id: string; requirementId: string; studentId: string; courseId: string;
      academicDate: string; status: PhysicalNoteStatus; receivedById: string | null;
      receivedAt: Date | null; facultyId: string | null; verifiedAt: Date | null;
      remarks: string | null; correctionsRequired: string | null;
      createdAt: Date; updatedAt: Date;
    }>(
      `INSERT INTO "physical_notes_submissions" (
         "id", "requirement_id", "student_id", "course_id", "academic_date", "status",
         "received_by_id", "received_at", "faculty_id", "verified_at", "remarks",
         "corrections_required", "updated_at"
       ) VALUES ($1, $2, $3, $4, $5, $6::"PhysicalNoteStatus", $7, $8, $9, $10, $11, $12, NOW())
       ON CONFLICT ("requirement_id", "student_id")
       DO UPDATE SET
         "status" = EXCLUDED."status",
         "received_by_id" = EXCLUDED."received_by_id",
         "received_at" = EXCLUDED."received_at",
         "faculty_id" = EXCLUDED."faculty_id",
         "verified_at" = EXCLUDED."verified_at",
         "remarks" = EXCLUDED."remarks",
         "corrections_required" = EXCLUDED."corrections_required",
         "updated_at" = NOW()
       RETURNING
         "id", "requirement_id" AS "requirementId", "student_id" AS "studentId", "course_id" AS "courseId",
         "academic_date" AS "academicDate", "status", "received_by_id" AS "receivedById",
         "received_at" AS "receivedAt", "faculty_id" AS "facultyId", "verified_at" AS "verifiedAt",
         "remarks", "corrections_required" AS "correctionsRequired",
         "created_at" AS "createdAt", "updated_at" AS "updatedAt"`,
      [
        randomUUID(),
        requirementId,
        studentId,
        requirement.courseId,
        requirement.date,
        status,
        receivedById,
        receivedAt,
        actor.id,
        verifiedAt,
        remarks || null,
        nextCorrections || null
      ]
    );
    if (!submission) throw new ConflictException('Unable to save physical notebook submission');

    await tx.execute(
      `INSERT INTO "physical_notes_review_history" (
         "id", "submission_id", "faculty_id", "previous_status", "new_status",
         "academic_date", "remarks", "corrections_required"
       ) VALUES ($1, $2, $3, $4::"PhysicalNoteStatus", $5::"PhysicalNoteStatus", $6, $7, $8)`,
      [
        randomUUID(),
        submission.id,
        actor.id,
        existing?.status ?? 'PENDING',
        status,
        requirement.date,
        remarks || null,
        nextCorrections || null
      ]
    );

    await tx.execute(
      `INSERT INTO "physical_notes_verifications" (
         "id", "submission_id", "faculty_id", "status", "academic_date",
         "remarks", "corrections_required", "video_completion_pct", "activities_completed", "verified_at"
       ) VALUES ($1, $2, $3, $4::"PhysicalNoteStatus", $5, $6, $7, $8, $9, $10)`,
      [
        randomUUID(),
        submission.id,
        actor.id,
        status,
        requirement.date,
        remarks || null,
        nextCorrections || null,
        videoPct,
        activitiesCompleted,
        now
      ]
    );

    await tx.execute(
      `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, $3, $4)`,
      [randomUUID(), actor.id, 'PHYSICAL_NOTES_' + status, submission.id]
    );
    return submission;
  }

  @Post('physical-notes/verify')
  async verify(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL')) throw new ForbiddenException();
    const data = input(verifyInput, body);
    if ((data.status === 'CORRECTIONS_REQUIRED' || data.status === 'RESUBMISSION_REQUIRED') && !data.correctionsRequired && !data.remarks) {
      throw new BadRequestException('Provide corrections required or remarks');
    }
    return this.db.transaction(
      tx => this.applyPhysicalVerification(tx, actor, data.requirementId, data.studentId, data.status, data.remarks ?? '', data.correctionsRequired ?? ''),
      'SERIALIZABLE'
    );
  }

  @Post('physical-notes/bulk-verify')
  async bulkVerify(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL')) throw new ForbiddenException();
    const data = input(bulkVerifyInput, body);
    if ((data.status === 'CORRECTIONS_REQUIRED' || data.status === 'RESUBMISSION_REQUIRED') && !data.correctionsRequired && !data.remarks) {
      throw new BadRequestException('Provide corrections required or remarks');
    }
    return this.db.transaction(async tx => {
      const updated: string[] = [];
      const skipped: { requirementId: string; studentId: string; reason: string }[] = [];
      for (const item of data.items) {
        try {
          const submission = await this.applyPhysicalVerification(tx, actor, item.requirementId, item.studentId, data.status, data.remarks ?? '', data.correctionsRequired ?? '');
          updated.push(submission.id);
        } catch (error) {
          if (error instanceof ForbiddenException) throw error;
          skipped.push({
            requirementId: item.requirementId,
            studentId: item.studentId,
            reason: error instanceof Error ? error.message : 'Skipped'
          });
        }
      }
      if (!updated.length && skipped.length) throw new ConflictException(skipped[0].reason);
      return { updatedCount: updated.length, skipped };
    }, 'SERIALIZABLE');
  }

  async fetchMonitoringRows(date: string, where: SqlCourseFilter, courseId?: string) {
    return queryMonitoringRows(this.db, date, where, courseId);
  }

  @Get('monitoring/courses')
  async monitoringCourses(@Req() req: AuthRequest, @Query('date') date = academicDate(), @Query('courseId') courseId?: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const targetDate = input(dateInput, date);
    const filter = monitoringCourseFilterSql(actor, 'c', 1, true);

    const courses = await this.db.queryAll<{
      id: string; title: string; subjectCode: string; category: string; status: string;
      audienceSectionId: string | null;
      ownerId: string; ownerName: string;
      deptId: string | null; deptCode: string | null; deptName: string | null;
      enrollmentsCount: number; requirementsCount: number;
    }>(
      `SELECT c."id", c."title", c."subjectCode", c."category", c."status", c."audienceSectionId",
              u."id" AS "ownerId", u."name" AS "ownerName",
              d."id" AS "deptId", d."code" AS "deptCode", d."name" AS "deptName",
              (SELECT COUNT(*)::int FROM "Enrollment" e WHERE e."courseId" = c."id") AS "enrollmentsCount",
              (SELECT COUNT(*)::int FROM "Requirement" r WHERE r."courseId" = c."id") AS "requirementsCount"
       FROM "Course" c
       JOIN "User" u ON u."id" = c."ownerId"
       LEFT JOIN "Department" d ON d."id" = c."departmentId"
       WHERE c."status" NOT IN ('DELETED'::"CourseStatus", 'ARCHIVED'::"CourseStatus") AND (${filter.sql})
       ORDER BY c."subjectCode" ASC, c."title" ASC`,
      filter.params
    );

    const courseIds = courses.map(c => c.id);
    const sectionTargetsByCourse = new Map<string, Set<string>>();
    if (courseIds.length) {
      const targetRows = await this.db.queryAll<{ course_id: string; section_id: string }>(
        `SELECT "course_id", "section_id" FROM "course_targets" WHERE "course_id" = ANY($1::text[]) AND "section_id" IS NOT NULL`,
        [courseIds]
      );
      for (const c of courses) {
        const set = new Set<string>();
        if (c.audienceSectionId) set.add(c.audienceSectionId);
        sectionTargetsByCourse.set(c.id, set);
      }
      for (const tr of targetRows) {
        const set = sectionTargetsByCourse.get(tr.course_id);
        if (set) set.add(tr.section_id);
      }
    }

    const activeCourseId = courseId ? input(identifier, courseId) : courses[0]?.id;
    let selectedCourse: {
      id: string;
      title: string;
      subjectCode: string;
      status: string;
      sections: {
        id: string;
        name: string;
        semester: string;
        branchName: string;
        registeredCount: number;
        students: {
          id: string;
          name: string;
          pin: string | null;
          email: string;
          active: boolean;
          lessonsCompleted: number;
          totalLessons: number;
          videoPct: number;
          physicalSubmission: {
            id: string;
            status: PhysicalNoteStatus;
            submissionStatus: string;
            academicDate: string;
            receivedAt: Date | null;
            verifiedAt: Date | null;
            remarks: string | null;
            correctionsRequired: string | null;
          } | null;
        }[];
      }[];
    } | null = null;

    const courseRow = activeCourseId ? courses.find(c => c.id === activeCourseId) : undefined;
    if (courseRow) {
      const [lessons, enrollments, physicalSubmissions] = await Promise.all([
        this.db.queryAll<{ id: string; duration: number }>(
          `SELECT "id", "duration" FROM "Lesson" WHERE "courseId" = $1`,
          [courseRow.id]
        ),
        this.db.queryAll<{
          id: string; name: string; pin: string | null; email: string; active: boolean;
          sectionId: string | null; secId: string | null; secName: string | null; secSemester: string | null; branchName: string | null;
        }>(
          `SELECT u."id", u."name", u."pin", u."email", u."active", u."sectionId",
                  s."id" AS "secId", s."name" AS "secName", s."semester" AS "secSemester", b."name" AS "branchName"
           FROM "Enrollment" e
           JOIN "User" u ON u."id" = e."userId"
           LEFT JOIN "AcademicSection" s ON s."id" = u."sectionId"
           LEFT JOIN "Branch" b ON b."id" = s."branchId"
           WHERE e."courseId" = $1`,
          [courseRow.id]
        ),
        this.db.queryAll<{
          id: string; student_id: string; status: PhysicalNoteStatus; submission_status: string;
          academic_date: string; received_at: Date | null; verified_at: Date | null;
          remarks: string | null; corrections_required: string | null;
        }>(
          `SELECT "id", "student_id", "status", "submission_status", "academic_date", "received_at", "verified_at", "remarks", "corrections_required"
           FROM "physical_notes_submissions"
           WHERE "course_id" = $1 AND "academic_date" = $2
           ORDER BY "updated_at" DESC`,
          [courseRow.id, targetDate]
        )
      ]);

      const targetIds = [...(sectionTargetsByCourse.get(courseRow.id) ?? [])];
      const enrolledIds = enrollments.map(e => e.id);
      const lessonIds = lessons.map(l => l.id);

      const [facultySections, progressRows] = await Promise.all([
        this.db.queryAll<{ id: string; name: string; semester: string; branchName: string }>(
          `SELECT DISTINCT s."id", s."name", s."semester", b."name" AS "branchName"
           FROM "AcademicSection" s
           JOIN "Branch" b ON b."id" = s."branchId"
           WHERE s."id" = ANY($1::text[])
              OR EXISTS (SELECT 1 FROM "subject_faculty_assignments" sfa WHERE sfa."section_id" = s."id" AND sfa."faculty_id" = $2 AND sfa."active" = TRUE)
              OR EXISTS (SELECT 1 FROM "class_teacher_assignments" cta WHERE cta."section_id" = s."id" AND cta."lecturer_id" = $2 AND cta."active" = TRUE)
              OR EXISTS (SELECT 1 FROM "laboratory_technician_assignments" lta WHERE lta."section_id" = s."id" AND lta."technician_id" = $2 AND lta."active" = TRUE)
           ORDER BY s."semester" ASC, s."name" ASC`,
          [targetIds, actor.id]
        ),
        enrolledIds.length && lessonIds.length
          ? this.db.queryAll<{ userId: string; lessonId: string; completed: boolean; coverage: unknown }>(
              `SELECT "userId", "lessonId", "completed", "coverage" FROM "Progress"
               WHERE "userId" = ANY($1::text[]) AND "lessonId" = ANY($2::text[])`,
              [enrolledIds, lessonIds]
            )
          : []
      ]);

      const progressByUserLesson = new Map<string, { completed: boolean; coverage: unknown }>();
      for (const p of progressRows) {
        progressByUserLesson.set(`${p.userId}:${p.lessonId}`, { completed: p.completed, coverage: p.coverage });
      }
      const submissionByStudent = new Map<string, (typeof physicalSubmissions)[number]>();
      for (const sub of physicalSubmissions) {
        if (!submissionByStudent.has(sub.student_id)) submissionByStudent.set(sub.student_id, sub);
      }

      type MonitoringStudentEntry = {
        id: string; name: string; pin: string | null; email: string; active: boolean;
        lessonsCompleted: number; totalLessons: number; videoPct: number;
        physicalSubmission: {
          id: string; status: PhysicalNoteStatus; submissionStatus: string; academicDate: string;
          receivedAt: Date | null; verifiedAt: Date | null; remarks: string | null; correctionsRequired: string | null;
        } | null;
      };
      type MonitoringSectionBucket = {
        id: string; name: string; semester: string; branchName: string;
        registeredCount: number; students: MonitoringStudentEntry[];
      };

      const sectionMap = new Map<string, MonitoringSectionBucket>();
      const ensureSection = (sec: { id: string; name: string; semester: string; branchName: string } | null) => {
        const key = sec?.id ?? 'unassigned';
        if (!sectionMap.has(key)) {
          sectionMap.set(key, {
            id: key,
            name: sec?.name ?? 'Unassigned Section',
            semester: sec?.semester ?? '—',
            branchName: sec?.branchName ?? 'General',
            registeredCount: 0,
            students: []
          });
        }
        return sectionMap.get(key)!;
      };

      for (const fs of facultySections) ensureSection(fs);

      for (const user of enrollments) {
        const bucket = ensureSection(user.secId && user.secName ? {
          id: user.secId,
          name: user.secName,
          semester: user.secSemester ?? '—',
          branchName: user.branchName ?? 'General'
        } : null);
        let lessonsCompleted = 0;
        const studentLessons = lessons.map(l => {
          const prog = progressByUserLesson.get(`${user.id}:${l.id}`);
          if (prog?.completed) lessonsCompleted += 1;
          return { duration: l.duration, progress: prog ? [prog] : [] };
        });
        const videoPct = videoCompletionPercent(studentLessons);
        const sub = submissionByStudent.get(user.id) ?? null;
        bucket.students.push({
          id: user.id,
          name: user.name,
          pin: user.pin,
          email: user.email,
          active: user.active,
          lessonsCompleted,
          totalLessons: lessons.length,
          videoPct,
          physicalSubmission: sub
            ? {
                id: sub.id,
                status: sub.status,
                submissionStatus: sub.submission_status,
                academicDate: sub.academic_date,
                receivedAt: sub.received_at,
                verifiedAt: sub.verified_at,
                remarks: sub.remarks,
                correctionsRequired: sub.corrections_required
              }
            : null
        });
        bucket.registeredCount += 1;
      }

      const sections = [...sectionMap.values()].map(sec => ({
        ...sec,
        students: sec.students.sort((a, b) => (a.pin ?? '').localeCompare(b.pin ?? '', undefined, { numeric: true, sensitivity: 'base' }) || a.name.localeCompare(b.name))
      }));

      selectedCourse = {
        id: courseRow.id,
        title: courseRow.title,
        subjectCode: courseRow.subjectCode,
        status: courseRow.status,
        sections
      };
    }

    return {
      courses: courses.map(c => ({
        id: c.id,
        title: c.title,
        subjectCode: c.subjectCode,
        category: c.category,
        status: c.status,
        owner: { id: c.ownerId, name: c.ownerName },
        department: c.deptId ? { id: c.deptId, code: c.deptCode!, name: c.deptName! } : null,
        sectionsCount: sectionTargetsByCourse.get(c.id)?.size ?? 0,
        registeredCount: c.enrollmentsCount,
        requirementsCount: c.requirementsCount
      })),
      selectedCourse
    };
  }

  @Get('monitoring/faculty')
  faculty(@Req() req: AuthRequest, @Query('date') date = academicDate(), @Query('courseId') courseId?: string) {
    const actor = userFrom(req);
    const filter = monitoringCourseFilterSql(actor, 'c', 1, false);
    return this.fetchMonitoringRows(date, filter, courseId);
  }

  @Get('monitoring/department')
  department(@Req() req: AuthRequest, @Query('date') date = academicDate()) {
    const actor = userFrom(req);
    if (!has(actor, 'HOD') || !actor.departmentId) throw new ForbiddenException();
    return this.fetchMonitoringRows(date, { sql: 'c."departmentId" = $1', params: [actor.departmentId] });
  }

  @Get('monitoring/institution')
  campus(@Req() req: AuthRequest, @Query('date') date = academicDate()) {
    const actor = userFrom(req);
    if (!institution(actor)) throw new ForbiddenException();
    return this.fetchMonitoringRows(date, { sql: 'TRUE', params: [] });
  }

  @Get('monitoring/summary')
  async summary(@Req() req: AuthRequest, @Query('date') date = academicDate()) {
    const actor = userFrom(req);
    const filter = monitoringCourseFilterSql(actor, 'c', 1, false);
    const rows = await queryMonitoringSummaryRows(this.db, date, filter);
    const total = rows.length;
    const isSubmitted = (status: string) => ['Physical Notes Received', 'Under Verification', 'Corrections Required', 'Resubmission Required', 'Faculty Verified'].includes(status);
    const learningCompletedCount = rows.filter(r => r.learningComplete).length;
    const physicalSubmittedCount = rows.filter(r => isSubmitted(r.status)).length;
    const pendingSubmissionsCount = rows.filter(r => ['Learning Pending', 'Physical Notes Pending', 'Overdue'].includes(r.status)).length;
    const pendingVerificationCount = rows.filter(r => ['Physical Notes Received', 'Under Verification'].includes(r.status)).length;
    const verifiedCount = rows.filter(r => r.status === 'Faculty Verified').length;
    const correctionsAndResubmissionsCount = rows.filter(r => ['Corrections Required', 'Resubmission Required'].includes(r.status)).length;
    const exemptedCount = rows.filter(r => r.status === 'Exempted').length;
    const overdueCount = rows.filter(r => r.status === 'Overdue').length;
    const dailyCompletedCount = rows.filter(r => r.dailyCompleted).length;

    const deptMap = new Map<string, {
      departmentId: string; code: string; name: string; total: number; learningCompleted: number;
      submitted: number; pendingSubmissions: number; pendingVerification: number; verified: number;
      correctionsAndResubmissions: number;
    }>();
    for (const row of rows) {
      const deptId = row.department?.id ?? 'unassigned';
      const current = deptMap.get(deptId) ?? {
        departmentId: deptId,
        code: row.department?.code ?? 'INST',
        name: row.department?.name ?? 'Institution-wide',
        total: 0,
        learningCompleted: 0,
        submitted: 0,
        pendingSubmissions: 0,
        pendingVerification: 0,
        verified: 0,
        correctionsAndResubmissions: 0
      };
      current.total += 1;
      if (row.learningComplete) current.learningCompleted += 1;
      if (isSubmitted(row.status)) current.submitted += 1;
      if (['Learning Pending', 'Physical Notes Pending', 'Overdue'].includes(row.status)) current.pendingSubmissions += 1;
      if (['Physical Notes Received', 'Under Verification'].includes(row.status)) current.pendingVerification += 1;
      if (row.status === 'Faculty Verified') current.verified += 1;
      if (['Corrections Required', 'Resubmission Required'].includes(row.status)) current.correctionsAndResubmissions += 1;
      deptMap.set(deptId, current);
    }

    const departments = [...deptMap.values()].map(dept => ({
      ...dept,
      learningCompletionRate: dept.total ? Math.round((dept.learningCompleted / dept.total) * 100) : 0,
      submissionRate: dept.total ? Math.round((dept.submitted / dept.total) * 100) : 0,
      verificationRate: dept.total ? Math.round((dept.verified / dept.total) * 100) : 0
    }));

    return {
      date: input(dateInput, date),
      totalRecords: total,
      learningCompletedCount,
      learningCompletionRate: total ? Math.round((learningCompletedCount / total) * 100) : 0,
      physicalSubmittedCount,
      physicalSubmissionRate: total ? Math.round((physicalSubmittedCount / total) * 100) : 0,
      pendingSubmissionsCount,
      pendingVerificationCount,
      verifiedCount,
      correctionsAndResubmissionsCount,
      exemptedCount,
      overdueCount,
      dailyCompletedCount,
      departments
    };
  }

  @Get('reports/daily')
  async report(@Req() req: AuthRequest, @Query('date') date = academicDate(), @Res({ passthrough: true }) res: Response) {
    const actor = userFrom(req);
    const rows = await this.fetchMonitoringRows(date, scopeSql(actor, 'c', 1));
    res.type('text/csv').attachment('nexus-daily-' + date + '.csv');
    return [
      [
        'Student', 'PIN', 'Department', 'Course', 'Unit', 'Topic', 'Academic date',
        'Video completion %', 'Required activities', 'Activities completed', 'Learning status',
        'Physical submission status', 'Faculty verification status', 'Verification timestamp',
        'Verified by', 'Faculty remarks', 'Corrections required', 'Daily academic completed', 'Overall status'
      ],
      ...rows.map(row => [
        row.student.name,
        row.student.pin ?? '',
        row.department?.name ?? '',
        row.course,
        row.unit,
        row.topic,
        row.date,
        row.videoCompletionPercent + '%',
        row.requiredActivities,
        row.activitiesCompleted,
        row.learningStatus,
        row.physicalStatus,
        row.verificationStatus,
        row.physicalSubmission?.verifiedAt ? row.physicalSubmission.verifiedAt.toISOString() : '',
        row.physicalSubmission?.faculty?.name ?? '',
        row.physicalSubmission?.remarks ?? '',
        row.physicalSubmission?.correctionsRequired ?? '',
        row.dailyCompleted,
        row.status
      ])
    ].map(row => row.map(csvCell).join(',')).join('\r\n');
  }
}

export async function queryMonitoringSummaryRows(db: Db, date: string, courseFilter: SqlCourseFilter) {
  const academicDay = input(dateInput, date);
  const dayParam = `$${courseFilter.params.length + 1}`;
  const requirements = await db.queryAll<{
    id: string; deadline: Date; courseId: string;
    deptId: string | null; deptCode: string | null; deptName: string | null;
  }>(
    `SELECT r."id", r."deadline", r."courseId",
            d."id" AS "deptId", d."code" AS "deptCode", d."name" AS "deptName"
     FROM "Requirement" r
     JOIN "Course" c ON c."id" = r."courseId"
     LEFT JOIN "Department" d ON d."id" = c."departmentId"
     WHERE (${courseFilter.sql}) AND r."date" = ${dayParam}`,
    [...courseFilter.params, academicDay]
  );
  if (!requirements.length) return [];

  const reqIds = requirements.map(r => r.id);
  const courseIds = [...new Set(requirements.map(r => r.courseId))];
  const [enrollmentRows, lessonProgressRows, activityRows, subRows] = await Promise.all([
    db.queryAll<{ courseId: string; userId: string }>(
      `SELECT "courseId", "userId" FROM "Enrollment" WHERE "courseId" = ANY($1::text[])`,
      [courseIds]
    ),
    db.queryAll<{ requirementId: string; lessonId: string; userId: string | null }>(
      `SELECT lr."B" AS "requirementId", lr."A" AS "lessonId", p."userId"
       FROM "_LessonToRequirement" lr
       LEFT JOIN "Progress" p ON p."lessonId" = lr."A" AND p."completed" = TRUE
       WHERE lr."B" = ANY($1::text[])`,
      [reqIds]
    ),
    db.queryAll<{ requirement_id: string; student_id: string }>(
      `SELECT "requirement_id", "student_id" FROM "daily_activity_completions" WHERE "requirement_id" = ANY($1::text[])`,
      [reqIds]
    ),
    db.queryAll<{ requirement_id: string; student_id: string; status: PhysicalNoteStatus; received_at: Date | null }>(
      `SELECT "requirement_id", "student_id", "status", "received_at" FROM "physical_notes_submissions" WHERE "requirement_id" = ANY($1::text[])`,
      [reqIds]
    )
  ]);

  const enrollmentsByCourse = new Map<string, string[]>();
  for (const e of enrollmentRows) {
    const list = enrollmentsByCourse.get(e.courseId) ?? [];
    list.push(e.userId);
    enrollmentsByCourse.set(e.courseId, list);
  }
  const lessonsByReq = new Map<string, Set<string>>();
  const completedCountByReqUser = new Map<string, number>();
  for (const lp of lessonProgressRows) {
    let set = lessonsByReq.get(lp.requirementId);
    if (!set) {
      set = new Set();
      lessonsByReq.set(lp.requirementId, set);
    }
    set.add(lp.lessonId);
    if (lp.userId) {
      const key = `${lp.requirementId}:${lp.userId}`;
      completedCountByReqUser.set(key, (completedCountByReqUser.get(key) ?? 0) + 1);
    }
  }
  const activityByReq = new Map<string, Set<string>>();
  for (const a of activityRows) {
    let set = activityByReq.get(a.requirement_id);
    if (!set) {
      set = new Set();
      activityByReq.set(a.requirement_id, set);
    }
    set.add(a.student_id);
  }
  const subByReqStudent = new Map(subRows.map(s => [`${s.requirement_id}:${s.student_id}`, s]));

  const now = new Date();
  return requirements.flatMap(row => {
    const lessonCount = lessonsByReq.get(row.id)?.size ?? 0;
    const activityUsers = activityByReq.get(row.id);
    const enrolledUsers = enrollmentsByCourse.get(row.courseId) ?? [];
    const department = row.deptId ? { id: row.deptId, code: row.deptCode!, name: row.deptName! } : null;

    return enrolledUsers.map(userId => {
      const videoComplete = lessonCount > 0 && (completedCountByReqUser.get(`${row.id}:${userId}`) ?? 0) === lessonCount;
      const activitiesCompleted = Boolean(activityUsers?.has(userId));
      const submission = subByReqStudent.get(`${row.id}:${userId}`);
      const status = dailyStatus(videoComplete, activitiesCompleted, submission?.status, row.deadline, now);
      return {
        department,
        learningComplete: videoComplete && activitiesCompleted,
        dailyCompleted: isDailyAcademicCompleted(videoComplete, activitiesCompleted, submission?.status, submission?.received_at),
        status
      };
    });
  });
}

export async function queryMonitoringRows(db: Db, date: string, courseFilter: SqlCourseFilter, courseId?: string) {
  const academicDay = input(dateInput, date);
  const params = [...courseFilter.params, academicDay];
  const courseClause = courseId ? `AND c."id" = $${params.push(input(identifier, courseId))}` : '';
  const requirements = await db.queryAll<{
    id: string; courseId: string; unit: string; topic: string; objectives: string;
    requiredActivities: string; deadline: Date;
    courseTitle: string; subjectCode: string;
    deptId: string | null; deptCode: string | null; deptName: string | null;
  }>(
    `SELECT r."id", r."courseId", r."unit", r."topic", r."objectives", r."required_activities" AS "requiredActivities", r."deadline",
            c."title" AS "courseTitle", c."subjectCode",
            d."id" AS "deptId", d."code" AS "deptCode", d."name" AS "deptName"
     FROM "Requirement" r
     JOIN "Course" c ON c."id" = r."courseId"
     LEFT JOIN "Department" d ON d."id" = c."departmentId"
     WHERE (${courseFilter.sql}) AND r."date" = $${courseFilter.params.length + 1} ${courseClause}
     ORDER BY r."courseId" ASC`,
    params
  );
  if (!requirements.length) return [];

  const reqIds = requirements.map(r => r.id);
  const courseIds = [...new Set(requirements.map(r => r.courseId))];
  const [enrollmentRows, lessonRows, progressRows, activityRows, subRows] = await Promise.all([
    db.queryAll<{
      courseId: string; userId: string; userName: string; userPin: string | null; sectionId: string | null;
      secId: string | null; secName: string | null; secSemester: string | null; branchName: string | null;
    }>(
      `SELECT e."courseId", u."id" AS "userId", u."name" AS "userName", u."pin" AS "userPin", u."sectionId",
              s."id" AS "secId", s."name" AS "secName", s."semester" AS "secSemester", b."name" AS "branchName"
       FROM "Enrollment" e
       JOIN "User" u ON u."id" = e."userId"
       LEFT JOIN "AcademicSection" s ON s."id" = u."sectionId"
       LEFT JOIN "Branch" b ON b."id" = s."branchId"
       WHERE e."courseId" = ANY($1::text[])
       ORDER BY u."name" ASC`,
      [courseIds]
    ),
    db.queryAll<{ requirementId: string; id: string; title: string; unit: string; duration: number }>(
      `SELECT lr."B" AS "requirementId", l."id", l."title", l."unit", l."duration"
       FROM "_LessonToRequirement" lr
       JOIN "Lesson" l ON l."id" = lr."A"
       WHERE lr."B" = ANY($1::text[])
       ORDER BY l."position" ASC`,
      [reqIds]
    ),
    db.queryAll<{ userId: string; lessonId: string; completed: boolean; position: number; coverage: unknown }>(
      `SELECT DISTINCT p."userId", p."lessonId", p."completed", p."position", p."coverage"
       FROM "Progress" p
       JOIN "_LessonToRequirement" lr ON lr."A" = p."lessonId"
       WHERE lr."B" = ANY($1::text[])`,
      [reqIds]
    ),
    db.queryAll<{ requirement_id: string; student_id: string; completed_at: Date }>(
      `SELECT "requirement_id", "student_id", "completed_at" FROM "daily_activity_completions" WHERE "requirement_id" = ANY($1::text[])`,
      [reqIds]
    ),
    db.queryAll<{
      id: string; requirement_id: string; student_id: string; course_id: string; academic_date: string;
      status: PhysicalNoteStatus; received_by_id: string | null; received_at: Date | null;
      faculty_id: string | null; verified_at: Date | null; remarks: string | null;
      corrections_required: string | null; created_at: Date; updated_at: Date; submission_status: string;
      facId: string | null; facName: string | null; recId: string | null; recName: string | null;
    }>(
      `SELECT pns.*, fu."id" AS "facId", fu."name" AS "facName", ru."id" AS "recId", ru."name" AS "recName"
       FROM "physical_notes_submissions" pns
       LEFT JOIN "User" fu ON fu."id" = pns."faculty_id"
       LEFT JOIN "User" ru ON ru."id" = pns."received_by_id"
       WHERE pns."requirement_id" = ANY($1::text[])`,
      [reqIds]
    )
  ]);

  const subIds = subRows.map(s => s.id);
  const historyRows = subIds.length
    ? await db.queryAll<{
        id: string; submission_id: string; faculty_id: string;
        previous_status: PhysicalNoteStatus; new_status: PhysicalNoteStatus;
        academic_date: string; remarks: string | null; corrections_required: string | null;
        created_at: Date; facId: string; facName: string;
      }>(
        `SELECT h.*, fu."id" AS "facId", fu."name" AS "facName"
         FROM "physical_notes_review_history" h
         JOIN "User" fu ON fu."id" = h."faculty_id"
         WHERE h."submission_id" = ANY($1::text[])
         ORDER BY h."created_at" DESC`,
        [subIds]
      )
    : [];

  const enrolledByCourse = new Map<string, typeof enrollmentRows>();
  for (const e of enrollmentRows) {
    const list = enrolledByCourse.get(e.courseId) ?? [];
    list.push(e);
    enrolledByCourse.set(e.courseId, list);
  }
  const lessonsByReq = new Map<string, typeof lessonRows>();
  for (const l of lessonRows) {
    const list = lessonsByReq.get(l.requirementId) ?? [];
    list.push(l);
    lessonsByReq.set(l.requirementId, list);
  }
  const progressByUserLesson = new Map<string, { userId: string; completed: boolean; position: number; coverage: unknown }>();
  for (const p of progressRows) {
    progressByUserLesson.set(`${p.userId}:${p.lessonId}`, p);
  }
  const activityByReq = new Map<string, Set<string>>();
  for (const a of activityRows) {
    let set = activityByReq.get(a.requirement_id);
    if (!set) {
      set = new Set();
      activityByReq.set(a.requirement_id, set);
    }
    set.add(a.student_id);
  }
  const historyBySub = new Map<string, ReturnType<typeof mapSubmissionRow>['history']>();
  for (const h of historyRows) {
    const list = historyBySub.get(h.submission_id) ?? [];
    list.push({
      id: h.id,
      submissionId: h.submission_id,
      facultyId: h.faculty_id,
      previousStatus: h.previous_status,
      newStatus: h.new_status,
      academicDate: h.academic_date,
      remarks: h.remarks,
      correctionsRequired: h.corrections_required,
      createdAt: h.created_at,
      faculty: { id: h.facId, name: h.facName }
    });
    historyBySub.set(h.submission_id, list);
  }
  const subByReqStudent = new Map(subRows.map(s => [`${s.requirement_id}:${s.student_id}`, mapSubmissionRow(s, historyBySub.get(s.id) ?? [])]));

  const now = new Date();
  return requirements.flatMap(row => {
    const lessons = lessonsByReq.get(row.id) ?? [];
    const unit = row.unit || [...new Set(lessons.map(lesson => lesson.unit))].join(', ');
    const requiredActivities = row.requiredActivities || row.objectives;
    const activityUsers = activityByReq.get(row.id);
    const enrolled = enrolledByCourse.get(row.courseId) ?? [];
    const department = row.deptId ? { id: row.deptId, code: row.deptCode!, name: row.deptName! } : null;

    return enrolled.map(user => {
      const studentLessons = lessons.map(lesson => {
        const prog = progressByUserLesson.get(`${user.userId}:${lesson.id}`);
        return { duration: lesson.duration, progress: prog ? [prog] : [] };
      });
      const videoPct = videoCompletionPercent(studentLessons);
      const videoComplete = studentLessons.length > 0 && studentLessons.every(lesson => lesson.progress.length > 0 && lesson.progress[0].completed);
      const activitiesCompleted = Boolean(activityUsers?.has(user.userId));
      const submission = subByReqStudent.get(`${row.id}:${user.userId}`) ?? null;
      const status = dailyStatus(videoComplete, activitiesCompleted, submission?.status, row.deadline, now);
      return {
        requirementId: row.id,
        courseId: row.courseId,
        student: { id: user.userId, name: user.userName, pin: user.userPin },
        section: user.secId && user.secName
          ? { id: user.secId, name: user.secName, semester: user.secSemester!, branch: { name: user.branchName! } }
          : null,
        course: row.courseTitle,
        subjectCode: row.subjectCode,
        department,
        unit,
        topic: row.topic,
        date: academicDay,
        deadline: row.deadline,
        requiredActivities,
        videoCompletionPercent: videoPct,
        videoComplete,
        activitiesCompleted,
        learningComplete: videoComplete && activitiesCompleted,
        learningStatus: learningStatusLabel(videoComplete, activitiesCompleted),
        physicalSubmission: submission,
        physicalStatus: physicalStatusLabel(submission?.status),
        verificationStatus: verificationStatusLabel(submission?.status),
        dailyCompleted: isDailyAcademicCompleted(videoComplete, activitiesCompleted, submission?.status, submission?.receivedAt),
        status
      };
    });
  });
}
