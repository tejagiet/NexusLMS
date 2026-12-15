import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, Module, NotFoundException, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AcademicsModule } from './academics.module';
import { AcademicScopeService, comparePin } from './academic-scope.service';
import { AuthGuard, AuthRequest } from './auth';
import { academicDate, Db, has, identifier, input, institution, type QueryClient, userFrom } from './core';
import { buildSimplePdf, calculateCohortRankings, calculateSubjectEvaluation, round2, validateMarkRange, validateSchemeWeights } from './evaluation-engine';
import { csvCell, videoCompletionPercent } from './rules';
import { NOTEBOOK_SUBMISSION_STATUSES, type NotebookSubmissionStatus, type PhysicalNoteSchedule, type PhysicalNoteStatus, RANK_SCOPE_TYPES, type RankScopeType, type ResultCorrectionStatus, type ResultStatus } from './types';

function mapNotebookToLegacyStatus(status: NotebookSubmissionStatus): PhysicalNoteStatus {
  switch (status) {
    case 'RECEIVED':
    case 'RESUBMITTED':
      return 'RECEIVED';
    case 'UNDER_EVALUATION':
      return 'UNDER_VERIFICATION';
    case 'CORRECTIONS_REQUIRED':
      return 'CORRECTIONS_REQUIRED';
    case 'RESUBMISSION_PENDING':
      return 'RESUBMISSION_REQUIRED';
    case 'EVALUATED':
    case 'VERIFIED':
      return 'VERIFIED';
    case 'EXEMPTED':
      return 'EXEMPTED';
    default:
      return 'PENDING';
  }
}

type SchemeWithComponents = {
  id: string;
  name: string;
  subjectId: string | null;
  courseId: string | null;
  sectionId: string | null;
  evaluationPeriodId: string | null;
  version: number;
  active: boolean;
  isDefault: boolean;
  createdAt: Date;
  subject?: { id: string; code: string; name: string } | null;
  components: {
    id: string;
    schemeId: string;
    categoryId: string;
    weight: number;
    maxMarks: number;
    required: boolean;
    category: { id: string; code: string; name: string };
  }[];
};

async function loadActiveSchemes(client: QueryClient): Promise<SchemeWithComponents[]> {
  const schemes = await client.queryAll<{
    id: string; name: string; subjectId: string | null; courseId: string | null; sectionId: string | null;
    evaluationPeriodId: string | null; version: number; active: boolean; isDefault: boolean; createdAt: Date;
    subId: string | null; subCode: string | null; subName: string | null;
  }>(
    `SELECT es."id", es."name", es."subject_id" AS "subjectId", es."course_id" AS "courseId",
            es."section_id" AS "sectionId", es."evaluation_period_id" AS "evaluationPeriodId",
            es."version", es."active", es."is_default" AS "isDefault", es."created_at" AS "createdAt",
            sub."id" AS "subId", sub."code" AS "subCode", sub."name" AS "subName"
     FROM "evaluation_schemes" es
     LEFT JOIN "subjects" sub ON sub."id" = es."subject_id"
     WHERE es."active" = TRUE
     ORDER BY es."is_default" DESC, es."created_at" DESC`
  );
  const components = await client.queryAll<{
    id: string; schemeId: string; categoryId: string; weight: number; maxMarks: number; required: boolean;
    catId: string; catCode: string; catName: string;
  }>(
    `SELECT esc."id", esc."scheme_id" AS "schemeId", esc."category_id" AS "categoryId", esc."weight",
            esc."max_marks" AS "maxMarks", esc."required",
            ec."id" AS "catId", ec."code" AS "catCode", ec."name" AS "catName"
     FROM "evaluation_scheme_components" esc
     JOIN "evaluation_categories" ec ON ec."id" = esc."category_id"`
  );
  const compByScheme = new Map<string, SchemeWithComponents['components']>();
  for (const c of components) {
    const list = compByScheme.get(c.schemeId) ?? [];
    list.push({
      id: c.id,
      schemeId: c.schemeId,
      categoryId: c.categoryId,
      weight: c.weight,
      maxMarks: c.maxMarks,
      required: c.required,
      category: { id: c.catId, code: c.catCode, name: c.catName }
    });
    compByScheme.set(c.schemeId, list);
  }
  return schemes.map(s => ({
    id: s.id,
    name: s.name,
    subjectId: s.subjectId,
    courseId: s.courseId,
    sectionId: s.sectionId,
    evaluationPeriodId: s.evaluationPeriodId,
    version: s.version,
    active: s.active,
    isDefault: s.isDefault,
    createdAt: s.createdAt,
    subject: s.subId ? { id: s.subId, code: s.subCode!, name: s.subName! } : null,
    components: compByScheme.get(s.id) ?? []
  }));
}

@Controller()
@UseGuards(AuthGuard)
export class EvaluationController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AcademicScopeService) private readonly scopeService: AcademicScopeService
  ) {}

  @Get('physical-notes/rubrics')
  rubrics(@Query('subjectId') subjectId?: string) {
    if (subjectId) {
      return this.db.queryAll(
        `SELECT "id", "name", "subject_id" AS "subjectId", "course_id" AS "courseId", "evaluation_period_id" AS "evaluationPeriodId",
                "max_marks" AS "maxMarks", "criteria", "created_by_id" AS "createdById", "created_at" AS "createdAt"
         FROM "evaluation_rubrics"
         WHERE "subject_id" = $1 OR "subject_id" IS NULL
         ORDER BY "created_at" DESC`,
        [input(identifier, subjectId)]
      );
    }
    return this.db.queryAll(
      `SELECT "id", "name", "subject_id" AS "subjectId", "course_id" AS "courseId", "evaluation_period_id" AS "evaluationPeriodId",
              "max_marks" AS "maxMarks", "criteria", "created_by_id" AS "createdById", "created_at" AS "createdAt"
       FROM "evaluation_rubrics"
       ORDER BY "created_at" DESC`
    );
  }

  @Post('physical-notes/rubrics')
  async createRubric(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    if (!has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN')) throw new ForbiddenException();
    throw new BadRequestException('Physical notes are verification-only and cannot be scored with rubrics');
  }

  @Get('sections/:id/physical-notes')
  async sectionPhysicalNotes(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Query('subjectId') subjectId?: string,
    @Query('courseId') courseId?: string,
    @Query('evaluationPeriodId') evaluationPeriodId?: string,
    @Query('date') date = academicDate()
  ) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    await this.scopeService.assertSectionAccess(actor, sectionId);
    const studentViewer = has(actor, 'STUDENT') && !has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN');

    const placementParams: unknown[] = [sectionId];
    const studentFilter = studentViewer ? `AND ssa."student_id" = $${placementParams.push(actor.id)}` : '';

    const [sectionMeta, placements, assignedSectionSubjects, periods] = await Promise.all([
      this.db.queryOne<{
        id: string; semester: string; branchId: string; semesterId: string | null; departmentId: string;
      }>(
        `SELECT s."id", s."semester", s."branchId", s."semester_id" AS "semesterId", b."departmentId"
         FROM "AcademicSection" s
         JOIN "Branch" b ON b."id" = s."branchId"
         WHERE s."id" = $1`,
        [sectionId]
      ),
      this.db.queryAll<{ id: string; name: string; pin: string | null; email: string }>(
        `SELECT u."id", u."name", u."pin", u."email"
         FROM "student_section_assignments" ssa
         JOIN "User" u ON u."id" = ssa."student_id"
         WHERE ssa."section_id" = $1 AND ssa."active" = TRUE ${studentFilter}`,
        placementParams
      ),
      this.db.queryAll<{
        subjectId: string; id: string; code: string; name: string; subjectType: string;
        departmentId: string; branchId: string | null; semesterId: string | null; semesterLabel: string;
        curriculumVersion: string; unitsSummary: string; maxMarks: number; evaluationPolicy: string;
      }>(
        `SELECT ss."subject_id" AS "subjectId", sub."id", sub."code", sub."name", sub."subject_type" AS "subjectType",
                sub."department_id" AS "departmentId", sub."branch_id" AS "branchId", sub."semester_id" AS "semesterId",
                sub."semester_label" AS "semesterLabel", sub."curriculum_version" AS "curriculumVersion",
                sub."units_summary" AS "unitsSummary", sub."max_marks" AS "maxMarks", sub."evaluation_policy" AS "evaluationPolicy"
         FROM "section_subjects" ss
         JOIN "subjects" sub ON sub."id" = ss."subject_id"
         WHERE ss."section_id" = $1 AND ss."active" = TRUE
         ORDER BY sub."code" ASC, sub."name" ASC`,
        [sectionId]
      ),
      this.db.queryAll<{
        id: string; academicYearId: string | null; semesterId: string | null; sectionId: string | null;
        academicPeriodId: string | null; name: string; scheduleType: PhysicalNoteSchedule;
        startDate: Date; endDate: Date; expectedDate: Date | null; isPublished: boolean; locked: boolean; createdAt: Date;
      }>(
        `SELECT "id", "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId", "section_id" AS "sectionId",
                "academic_period_id" AS "academicPeriodId", "name", "schedule_type" AS "scheduleType",
                "start_date" AS "startDate", "end_date" AS "endDate", "expected_date" AS "expectedDate",
                "is_published" AS "isPublished", "locked", "created_at" AS "createdAt"
         FROM "evaluation_periods"
         ORDER BY "start_date" DESC, "name" ASC`
      )
    ]);

    const sectionSubjectsRaw = assignedSectionSubjects.length || !sectionMeta
      ? assignedSectionSubjects
      : await this.db.queryAll<{
          subjectId: string; id: string; code: string; name: string; subjectType: string;
          departmentId: string; branchId: string | null; semesterId: string | null; semesterLabel: string;
          curriculumVersion: string; unitsSummary: string; maxMarks: number; evaluationPolicy: string;
        }>(
          `SELECT sub."id" AS "subjectId", sub."id", sub."code", sub."name", sub."subject_type" AS "subjectType",
                  sub."department_id" AS "departmentId", sub."branch_id" AS "branchId", sub."semester_id" AS "semesterId",
                  sub."semester_label" AS "semesterLabel", sub."curriculum_version" AS "curriculumVersion",
                  sub."units_summary" AS "unitsSummary", sub."max_marks" AS "maxMarks", sub."evaluation_policy" AS "evaluationPolicy"
           FROM "subjects" sub
           WHERE sub."department_id" = $1
             AND (sub."branch_id" IS NULL OR sub."branch_id" = $2)
           ORDER BY (CASE WHEN sub."branch_id" = $2 THEN 0 ELSE 1 END), sub."code" ASC, sub."name" ASC`,
          [sectionMeta.departmentId, sectionMeta.branchId]
        );

    const secSubjectIds = sectionSubjectsRaw.map(ss => ss.subjectId);
    const courseMappingsRaw = secSubjectIds.length
      ? await this.db.queryAll<{
          subjectId: string; courseId: string; title: string; subjectCode: string; status: string;
        }>(
          `SELECT cs."subject_id" AS "subjectId", c."id" AS "courseId", c."title", c."subjectCode", c."status"
           FROM "course_subjects" cs
           JOIN "Course" c ON c."id" = cs."course_id"
           WHERE cs."subject_id" = ANY($1::text[])`,
          [secSubjectIds]
        )
      : [];
    const mappedCourseIds = [...new Set(courseMappingsRaw.map(cm => cm.courseId))];
    const mappedCourseLessons = mappedCourseIds.length
      ? await this.db.queryAll<{ id: string; courseId: string; title: string; unit: string; duration: number }>(
          `SELECT "id", "courseId", "title", "unit", "duration" FROM "Lesson" WHERE "courseId" = ANY($1::text[])`,
          [mappedCourseIds]
        )
      : [];
    const lessonsByCourseId = new Map<string, { id: string; title: string; unit: string; duration: number }[]>();
    for (const l of mappedCourseLessons) {
      const list = lessonsByCourseId.get(l.courseId) ?? [];
      list.push({ id: l.id, title: l.title, unit: l.unit, duration: l.duration });
      lessonsByCourseId.set(l.courseId, list);
    }

    const requestedSubjectId = subjectId ? input(identifier, subjectId) : undefined;
    const activeSubject = (requestedSubjectId
      ? sectionSubjectsRaw.find(ss => ss.subjectId === requestedSubjectId)
      : undefined) ?? sectionSubjectsRaw[0] ?? null;
    const activeSubjectCourses = courseMappingsRaw.filter(cm => cm.subjectId === activeSubject?.id);
    const matchedCourseRow = courseId
      ? activeSubjectCourses.find(cm => cm.courseId === courseId)
      : activeSubjectCourses[0];
    const matchedCourse = matchedCourseRow
      ? {
          id: matchedCourseRow.courseId,
          title: matchedCourseRow.title,
          subjectCode: matchedCourseRow.subjectCode,
          status: matchedCourseRow.status,
          lessons: lessonsByCourseId.get(matchedCourseRow.courseId) ?? []
        }
      : undefined;
    const activePeriod = (evaluationPeriodId ? periods.find(p => p.id === evaluationPeriodId) : periods[0]) ?? null;

    const reqCourseIds = new Set<string>();
    if (courseId) reqCourseIds.add(input(identifier, courseId));
    else if (matchedCourse) reqCourseIds.add(matchedCourse.id);
    else {
      for (const cm of courseMappingsRaw) reqCourseIds.add(cm.courseId);
    }

    const reqParams: unknown[] = [];
    const reqClauses: string[] = [];
    if (courseId) reqClauses.push(`r."courseId" = $${reqParams.push(input(identifier, courseId))}`);
    else if (reqCourseIds.size) reqClauses.push(`r."courseId" = ANY($${reqParams.push([...reqCourseIds])}::text[])`);
    if (subjectId) reqClauses.push(`r."subject_id" = $${reqParams.push(input(identifier, subjectId))}`);
    if (evaluationPeriodId) reqClauses.push(`r."evaluation_period_id" = $${reqParams.push(input(identifier, evaluationPeriodId))}`);

    const requirements = reqClauses.length
      ? await this.db.queryAll<{
          id: string; courseId: string; date: string; unit: string; topic: string; deadline: Date;
          evaluationPeriodId: string | null; scheduleType: PhysicalNoteSchedule; maxMarks: number; rubricId: string | null;
          cId: string; cTitle: string; cSubjectCode: string; cSubjectId: string | null;
          sId: string | null; sCode: string | null; sName: string | null;
          rubName: string | null; rubMaxMarks: number | null; rubCriteria: unknown;
        }>(
          `SELECT r."id", r."courseId", r."date", r."unit", r."topic", r."deadline",
                  r."evaluation_period_id" AS "evaluationPeriodId", r."schedule_type" AS "scheduleType",
                  r."max_marks" AS "maxMarks", r."rubric_id" AS "rubricId",
                  c."id" AS "cId", c."title" AS "cTitle", c."subjectCode" AS "cSubjectCode", c."subject_id" AS "cSubjectId",
                  sub."id" AS "sId", sub."code" AS "sCode", sub."name" AS "sName",
                  rub."name" AS "rubName", rub."max_marks" AS "rubMaxMarks", rub."criteria" AS "rubCriteria"
           FROM "Requirement" r
           JOIN "Course" c ON c."id" = r."courseId"
           LEFT JOIN "subjects" sub ON sub."id" = r."subject_id"
           LEFT JOIN "evaluation_rubrics" rub ON rub."id" = r."rubric_id"
           WHERE ${reqClauses.join(' AND ')}
           ORDER BY r."date" DESC
           LIMIT 50`,
          reqParams
        )
      : [];

    const matchedReq = requirements.find(r =>
      (courseId ? r.courseId === courseId : !matchedCourse || r.courseId === matchedCourse.id) &&
      (evaluationPeriodId ? r.evaluationPeriodId === evaluationPeriodId || !r.evaluationPeriodId : true) &&
      (!date || r.date === date || requirements.length > 0)
    ) ?? requirements[0] ?? null;

    const reqLessons = matchedReq
      ? await this.db.queryAll<{ id: string; title: string; unit: string; duration: number }>(
          `SELECT l."id", l."title", l."unit", l."duration"
           FROM "_LessonToRequirement" lr JOIN "Lesson" l ON l."id" = lr."A"
           WHERE lr."B" = $1`,
          [matchedReq.id]
        )
      : [];

    const studentIds = placements.map(p => p.id);
    const neededLessons = reqLessons.length ? reqLessons : (matchedCourse?.lessons ?? []);
    const neededLessonIds = neededLessons.map(l => l.id);

    const [submissions, progressRows] = await Promise.all([
      matchedReq && studentIds.length
        ? this.db.queryAll<{
            id: string; studentId: string; submissionStatus: NotebookSubmissionStatus;
            maxMarks: number; awardedMarks: number | null; correctionsRequired: string | null;
            remarks: string | null; isDraft: boolean; publishedAt: Date | null; verifiedAt: Date | null;
            expectedDate: Date | null; actualSubmissionDate: Date | null; receivedAt: Date | null;
            facId: string | null; facName: string | null; facEmpId: string | null;
          }>(
            `SELECT pns."id", pns."student_id" AS "studentId", pns."submission_status" AS "submissionStatus",
                    pns."max_marks" AS "maxMarks", pns."awarded_marks" AS "awardedMarks",
                    pns."corrections_required" AS "correctionsRequired", pns."remarks", pns."is_draft" AS "isDraft",
                    pns."published_at" AS "publishedAt", pns."verified_at" AS "verifiedAt",
                    pns."expected_date" AS "expectedDate", pns."actual_submission_date" AS "actualSubmissionDate", pns."received_at" AS "receivedAt",
                    fu."id" AS "facId", fu."name" AS "facName", fu."employeeId" AS "facEmpId"
             FROM "physical_notes_submissions" pns
             LEFT JOIN "User" fu ON fu."id" = pns."faculty_id"
             WHERE pns."requirement_id" = $1 AND pns."student_id" = ANY($2::text[])`,
            [matchedReq.id, studentIds]
          )
        : Promise.resolve([]),
      studentIds.length && neededLessonIds.length
        ? this.db.queryAll<{ userId: string; lessonId: string; completed: boolean; coverage: unknown }>(
            `SELECT "userId", "lessonId", "completed", "coverage" FROM "Progress"
             WHERE "userId" = ANY($1::text[]) AND "lessonId" = ANY($2::text[])`,
            [studentIds, neededLessonIds]
          )
        : Promise.resolve([])
    ]);

    const subIds = submissions.map(s => s.id);
    const [rubricScoresRows, evaluationsRows, historyRows] = subIds.length
      ? await Promise.all([
          this.db.queryAll<{ id: string; submissionId: string; rubricId: string; criterionName: string; maxMarks: number; awardedMarks: number }>(
            `SELECT "id", "submission_id" AS "submissionId", "rubric_id" AS "rubricId", "criterion_name" AS "criterionName",
                    "max_marks" AS "maxMarks", "awarded_marks" AS "awardedMarks"
             FROM "evaluation_rubric_scores" WHERE "submission_id" = ANY($1::text[])`,
            [subIds]
          ),
          this.db.queryAll<{
            id: string; submissionId: string; maxMarks: number; awardedMarks: number | null;
            submissionStatus: NotebookSubmissionStatus; remarks: string | null; isDraft: boolean; createdAt: Date;
            evaluatorName: string;
          }>(
            `SELECT pne."id", pne."submission_id" AS "submissionId", pne."max_marks" AS "maxMarks",
                    pne."awarded_marks" AS "awardedMarks", pne."submission_status" AS "submissionStatus",
                    pne."remarks", pne."is_draft" AS "isDraft", pne."created_at" AS "createdAt", u."name" AS "evaluatorName"
             FROM "physical_notes_evaluations" pne
             JOIN "User" u ON u."id" = pne."evaluator_id"
             WHERE pne."submission_id" = ANY($1::text[])
             ORDER BY pne."created_at" DESC`,
            [subIds]
          ),
          this.db.queryAll<{
            id: string; submissionId: string; previousStatus: PhysicalNoteStatus; newStatus: PhysicalNoteStatus;
            academicDate: string; remarks: string | null; correctionsRequired: string | null; createdAt: Date; facultyName: string;
          }>(
            `SELECT h."id", h."submission_id" AS "submissionId", h."previous_status" AS "previousStatus", h."new_status" AS "newStatus",
                    h."academic_date" AS "academicDate", h."remarks", h."corrections_required" AS "correctionsRequired",
                    h."created_at" AS "createdAt", u."name" AS "facultyName"
             FROM "physical_notes_review_history" h
             JOIN "User" u ON u."id" = h."faculty_id"
             WHERE h."submission_id" = ANY($1::text[])
             ORDER BY h."created_at" DESC`,
            [subIds]
          )
        ])
      : [[], [], []];

    const scoresBySub = new Map<string, typeof rubricScoresRows>();
    for (const r of rubricScoresRows) {
      const list = scoresBySub.get(r.submissionId) ?? [];
      list.push(r);
      scoresBySub.set(r.submissionId, list);
    }
    const evalsBySub = new Map<string, unknown[]>();
    for (const e of evaluationsRows) {
      const list = evalsBySub.get(e.submissionId) ?? [];
      if (list.length < 10) {
        list.push({ ...e, evaluator: { name: e.evaluatorName } });
      }
      evalsBySub.set(e.submissionId, list);
    }
    const histBySub = new Map<string, unknown[]>();
    for (const h of historyRows) {
      const list = histBySub.get(h.submissionId) ?? [];
      if (list.length < 15) {
        list.push({ ...h, faculty: { name: h.facultyName } });
      }
      histBySub.set(h.submissionId, list);
    }

    const subByStudent = new Map(submissions.map(s => [s.studentId, s]));
    const progressByUserLesson = new Map<string, { completed: boolean; coverage: unknown }>();
    for (const p of progressRows) {
      progressByUserLesson.set(`${p.userId}:${p.lessonId}`, { completed: p.completed, coverage: p.coverage });
    }

    const sortedPlacements = [...placements].sort((a, b) => comparePin(a.pin, b.pin) || a.name.localeCompare(b.name));
    const registerRows = sortedPlacements.map((student, idx) => {
      const sub = subByStudent.get(student.id) ?? null;
      const lessons = neededLessons.map(l => {
        const prog = progressByUserLesson.get(`${student.id}:${l.id}`);
        return { duration: l.duration, progress: prog ? [prog] : [] };
      });
      const learningProgressPct = videoCompletionPercent(lessons);
      return {
        serialNumber: idx + 1,
        studentId: student.id,
        pin: student.pin ?? '',
        studentName: student.name,
        requirementId: matchedReq?.id ?? null,
        subjectId: activeSubject?.id ?? null,
        subjectCode: activeSubject?.code ?? matchedCourse?.subjectCode ?? '',
        subjectName: activeSubject?.name ?? matchedCourse?.title ?? '',
        courseId: matchedReq?.courseId ?? matchedCourse?.id ?? null,
        courseTitle: matchedReq?.cTitle ?? matchedCourse?.title ?? '',
        unit: matchedReq?.unit || lessons[0]?.duration ? (matchedReq?.unit || 'Unit 1') : 'Unit 1',
        topic: matchedReq?.topic ?? 'Section notebook evaluation',
        academicDate: matchedReq?.date ?? date,
        evaluationPeriodId: activePeriod?.id ?? matchedReq?.evaluationPeriodId ?? null,
        evaluationPeriodName: activePeriod?.name ?? 'Default Evaluation Period',
        scheduleType: matchedReq?.scheduleType ?? activePeriod?.scheduleType ?? 'DAILY',
        expectedDate: sub?.expectedDate ?? matchedReq?.deadline ?? activePeriod?.expectedDate ?? null,
        actualSubmissionDate: sub?.actualSubmissionDate ?? sub?.receivedAt ?? null,
        learningProgressPct,
        submissionId: sub?.id ?? null,
        submissionStatus: sub?.submissionStatus ?? 'NOT_SUBMITTED',
        maxMarks: sub?.maxMarks ?? matchedReq?.maxMarks ?? 20,
        awardedMarks: sub?.awardedMarks ?? null,
        correctionsRequired: sub?.correctionsRequired ?? '',
        remarks: sub?.remarks ?? '',
        isDraft: sub?.isDraft ?? true,
        publishedAt: sub?.publishedAt ?? null,
        verifiedAt: sub?.verifiedAt ?? null,
        evaluator: sub?.facId ? { id: sub.facId, name: sub.facName!, employeeId: sub.facEmpId } : null,
        rubricScores: sub ? (scoresBySub.get(sub.id) ?? []) : [],
        history: sub ? (histBySub.get(sub.id) ?? []) : [],
        evaluations: sub ? (evalsBySub.get(sub.id) ?? []) : []
      };
    });

    return {
      sectionId,
      subject: activeSubject ? { id: activeSubject.id, code: activeSubject.code, name: activeSubject.name } : null,
      course: matchedCourse ? { id: matchedCourse.id, title: matchedCourse.title, subjectCode: matchedCourse.subjectCode } : null,
      evaluationPeriod: activePeriod,
      requirement: matchedReq
        ? {
            id: matchedReq.id,
            topic: matchedReq.topic,
            unit: matchedReq.unit,
            date: matchedReq.date,
            maxMarks: matchedReq.maxMarks,
            rubric: matchedReq.rubricId
              ? { id: matchedReq.rubricId, name: matchedReq.rubName!, maxMarks: matchedReq.rubMaxMarks!, criteria: matchedReq.rubCriteria }
              : null
          }
        : null,
      subjects: sectionSubjectsRaw.map(ss => ({
        id: ss.id,
        code: ss.code,
        name: ss.name,
        subjectType: ss.subjectType,
        departmentId: ss.departmentId,
        branchId: ss.branchId,
        semesterId: ss.semesterId,
        semesterLabel: ss.semesterLabel,
        curriculumVersion: ss.curriculumVersion,
        unitsSummary: ss.unitsSummary,
        maxMarks: ss.maxMarks,
        evaluationPolicy: ss.evaluationPolicy
      })),
      periods,
      rows: registerRows
    };
  }

  private async upsertPhysicalEvaluationRecord(
    tx: QueryClient,
    actor: ReturnType<typeof userFrom>,
    params: {
      sectionId: string;
      subjectId: string;
      studentId: string;
      courseId?: string | null;
      requirementId?: string | null;
      evaluationPeriodId?: string | null;
      academicDate: string;
      submissionStatus: NotebookSubmissionStatus;
      maxMarks?: number;
      awardedMarks?: number | null;
      remarks?: string;
      correctionsRequired?: string;
      isDraft: boolean;
      publish: boolean;
      unit?: string;
      topic?: string;
      rubricScores?: { rubricId: string; criterionName: string; maxMarks: number; awardedMarks: number }[];
    }
  ) {
    if ((params.awardedMarks !== undefined && params.awardedMarks !== null) || (params.rubricScores && params.rubricScores.length > 0)) {
      throw new BadRequestException('Physical notes are verification-only and cannot be given marks');
    }

    const rewriteRejected = params.submissionStatus === 'CORRECTIONS_REQUIRED' || params.submissionStatus === 'RESUBMISSION_PENDING';
    if (rewriteRejected && !params.correctionsRequired?.trim() && !params.remarks?.trim()) {
      throw new BadRequestException('Provide rewrite or correction instructions when rejecting physical notes');
    }

    let reqId = params.requirementId ?? null;
    if (!reqId) {
      let courseId = params.courseId ?? null;
      if (!courseId) {
        const mapped = await tx.queryOne<{ courseId: string }>(
          `SELECT "course_id" AS "courseId" FROM "course_subjects" WHERE "subject_id" = $1 LIMIT 1`,
          [params.subjectId]
        );
        courseId = mapped?.courseId ?? null;
      }
      if (!courseId) {
        const sub = await tx.queryOne<{ id: string; code: string; name: string }>(
          `SELECT "id", "code", "name" FROM "subjects" WHERE "id" = $1`,
          [params.subjectId]
        );
        const sec = await tx.queryOne<{ semester: string; branchName: string; departmentId: string }>(
          `SELECT s."semester", b."name" AS "branchName", b."departmentId"
           FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" WHERE s."id" = $1`,
          [params.sectionId]
        );
        if (!sub || !sec) throw new NotFoundException('Subject or Section not found');
        courseId = randomUUID();
        await tx.execute(
          `INSERT INTO "Course" (
             "id", "title", "description", "subjectCode", "semester", "branch", "category", "status",
             "ownerId", "departmentId", "audienceSectionId", "subject_id"
           ) VALUES ($1, $2, $3, $4, $5, $6, 'MANDATORY'::"Category", 'PUBLISHED'::"CourseStatus", $7, $8, $9, $10)`,
          [courseId, sub.name, `${sub.name} coursework`, sub.code, sec.semester, sec.branchName, actor.id, sec.departmentId, params.sectionId, params.subjectId]
        );
        await tx.execute(
          `INSERT INTO "course_subjects" ("id", "course_id", "subject_id") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [randomUUID(), courseId, params.subjectId]
        );
      }

      const existingReq = await tx.queryOne<{ id: string }>(
        `SELECT "id" FROM "Requirement" WHERE "courseId" = $1 AND "date" = $2`,
        [courseId, params.academicDate]
      );
      if (existingReq) reqId = existingReq.id;
      else {
        reqId = randomUUID();
        await tx.execute(
          `INSERT INTO "Requirement" (
             "id", "courseId", "section_id", "subject_id", "evaluation_period_id", "date", "unit", "topic",
             "objectives", "required_activities", "max_marks", "deadline"
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            reqId,
            courseId,
            params.sectionId,
            params.subjectId,
            params.evaluationPeriodId ?? null,
            params.academicDate,
            params.unit ?? 'Unit 1',
            params.topic ?? 'Physical Notebook Verification',
            'Prepare handwritten physical notebook for faculty verification.',
            'Physical notebook submission',
            0,
            new Date(params.academicDate + 'T23:59:00+05:30')
          ]
        );
      }
    }

    const reqRow = await tx.queryOne<{
      id: string; courseId: string; evaluationPeriodId: string | null; deadline: Date; topic: string;
    }>(
      `SELECT "id", "courseId", "evaluation_period_id" AS "evaluationPeriodId", "deadline", "topic"
       FROM "Requirement" WHERE "id" = $1`,
      [reqId]
    );
    if (!reqRow) throw new NotFoundException('Requirement not found');

    const existing = await tx.queryOne<{
      id: string;
      status: PhysicalNoteStatus;
      isDraft: boolean;
      actualSubmissionDate: Date | null;
      verifiedAt: Date | null;
      publishedAt: Date | null;
      receivedById: string | null;
      remarks: string | null;
      correctionsRequired: string | null;
    }>(
      `SELECT "id", "status", "is_draft" AS "isDraft", "actual_submission_date" AS "actualSubmissionDate", "verified_at" AS "verifiedAt",
              "published_at" AS "publishedAt", "received_by_id" AS "receivedById",
              "remarks", "corrections_required" AS "correctionsRequired"
       FROM "physical_notes_submissions" WHERE "requirement_id" = $1 AND "student_id" = $2`,
      [reqId, params.studentId]
    );
    if (existing && !existing.isDraft && existing.publishedAt) {
      throw new ConflictException('Verified physical notebook record is already finalized.');
    }

    const evalPeriodId = params.evaluationPeriodId ?? reqRow.evaluationPeriodId ?? null;
    if (evalPeriodId) {
      const publishedResult = await tx.queryOne<{ resultStatus: string }>(
        `SELECT "result_status"::text AS "resultStatus"
         FROM "student_academic_results"
         WHERE "student_id" = $1 AND "section_id" = $2 AND "evaluation_period_id" = $3`,
        [params.studentId, params.sectionId, evalPeriodId]
      );
      if (publishedResult?.resultStatus === 'PUBLISHED') {
        throw new ConflictException('Published academic results cannot be modified. Submit a result correction request.');
      }
    }

    const now = new Date();
    const legacyStatus = mapNotebookToLegacyStatus(params.submissionStatus);
    const receivedStatuses: NotebookSubmissionStatus[] = ['RECEIVED', 'UNDER_EVALUATION', 'CORRECTIONS_REQUIRED', 'RESUBMISSION_PENDING', 'RESUBMITTED', 'VERIFIED'];
    const actualSubmissionDate = receivedStatuses.includes(params.submissionStatus)
      ? (existing?.actualSubmissionDate ?? now)
      : existing?.actualSubmissionDate ?? null;
    const isFinalStatus = params.submissionStatus === 'VERIFIED' || params.submissionStatus === 'EXEMPTED';
    const verifiedAt = params.submissionStatus === 'VERIFIED' ? now : (rewriteRejected || params.submissionStatus === 'EXEMPTED' ? null : existing?.verifiedAt ?? null);
    const isDraft = rewriteRejected ? true : (isFinalStatus || params.publish ? false : params.isDraft);
    const publishedAt = isDraft ? null : (existing?.publishedAt ?? now);

    const nextRemarks = params.remarks !== undefined ? (params.remarks || null) : (existing?.remarks ?? null);
    const nextCorrections = isFinalStatus
      ? null
      : (params.correctionsRequired !== undefined ? (params.correctionsRequired || null) : (existing?.correctionsRequired ?? null));
    const submission = await tx.queryOne<{
      id: string; requirementId: string; studentId: string; courseId: string;
      sectionId: string | null; subjectId: string | null; evaluationPeriodId: string | null;
      academicDate: string; status: PhysicalNoteStatus; submissionStatus: NotebookSubmissionStatus;
      isDraft: boolean; publishedAt: Date | null; verifiedAt: Date | null;
      remarks: string | null; correctionsRequired: string | null;
    }>(
      `INSERT INTO "physical_notes_submissions" (
         "id", "requirement_id", "student_id", "course_id", "section_id", "subject_id", "evaluation_period_id",
         "academic_date", "expected_date", "actual_submission_date", "status", "submission_status",
         "max_marks", "awarded_marks", "is_draft", "published_at", "received_by_id", "received_at",
         "faculty_id", "verified_at", "remarks", "corrections_required", "updated_at"
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::"PhysicalNoteStatus", $12::"NotebookSubmissionStatus",
         0, NULL, $13, $14, $15, $16, $17, $18, $19, $20, NOW()
       )
       ON CONFLICT ("requirement_id", "student_id")
       DO UPDATE SET
         "section_id" = EXCLUDED."section_id",
         "subject_id" = EXCLUDED."subject_id",
         "evaluation_period_id" = EXCLUDED."evaluation_period_id",
         "actual_submission_date" = EXCLUDED."actual_submission_date",
         "status" = EXCLUDED."status",
         "submission_status" = EXCLUDED."submission_status",
         "max_marks" = 0,
         "awarded_marks" = NULL,
         "is_draft" = EXCLUDED."is_draft",
         "published_at" = EXCLUDED."published_at",
         "received_by_id" = $21,
         "received_at" = EXCLUDED."received_at",
         "faculty_id" = EXCLUDED."faculty_id",
         "verified_at" = EXCLUDED."verified_at",
         "remarks" = $22,
         "corrections_required" = $23,
         "updated_at" = NOW()
       RETURNING
         "id", "requirement_id" AS "requirementId", "student_id" AS "studentId", "course_id" AS "courseId",
         "section_id" AS "sectionId", "subject_id" AS "subjectId", "evaluation_period_id" AS "evaluationPeriodId",
         "academic_date" AS "academicDate", "status", "submission_status" AS "submissionStatus",
         "is_draft" AS "isDraft", "published_at" AS "publishedAt", "verified_at" AS "verifiedAt",
         "remarks", "corrections_required" AS "correctionsRequired"`,
      [
        randomUUID(),
        reqId,
        params.studentId,
        reqRow.courseId,
        params.sectionId,
        params.subjectId,
        evalPeriodId,
        params.academicDate,
        reqRow.deadline,
        actualSubmissionDate,
        legacyStatus,
        params.submissionStatus,
        isDraft,
        publishedAt,
        actualSubmissionDate ? actor.id : null,
        actualSubmissionDate,
        actor.id,
        verifiedAt,
        nextRemarks,
        nextCorrections,
        actualSubmissionDate ? (existing?.receivedById ?? actor.id) : null,
        nextRemarks,
        nextCorrections
      ]
    );
    if (!submission) throw new ConflictException('Unable to save submission');

    await tx.execute(
      `INSERT INTO "physical_notes_evaluations" (
         "id", "submission_id", "evaluator_id", "evaluation_period_id", "max_marks", "awarded_marks",
         "submission_status", "remarks", "corrections_required", "is_draft", "verified_at", "published_at"
       ) VALUES ($1, $2, $3, $4, 0, NULL, $5::"NotebookSubmissionStatus", $6, $7, $8, $9, $10)`,
      [
        randomUUID(),
        submission.id,
        actor.id,
        evalPeriodId,
        params.submissionStatus,
        nextRemarks,
        nextCorrections,
        isDraft,
        verifiedAt,
        publishedAt
      ]
    );

    await tx.execute(
      `INSERT INTO "physical_notes_review_history" (
         "id", "submission_id", "faculty_id", "previous_status", "new_status", "academic_date", "remarks", "corrections_required"
       ) VALUES ($1, $2, $3, $4::"PhysicalNoteStatus", $5::"PhysicalNoteStatus", $6, $7, $8)`,
      [
        randomUUID(),
        submission.id,
        actor.id,
        existing?.status ?? 'PENDING',
        legacyStatus,
        params.academicDate,
        nextRemarks,
        nextCorrections
      ]
    );

    if (rewriteRejected || params.submissionStatus === 'VERIFIED') {
      await tx.execute(
        `INSERT INTO "notifications" ("id", "user_id", "kind", "title", "message", "link")
         VALUES ($1, $2, $3, $4, $5, '/daily')`,
        [
          randomUUID(),
          params.studentId,
          params.submissionStatus,
          params.submissionStatus === 'VERIFIED' ? 'Physical notebook approved & verified' : 'Physical notebook rejected for rewrite',
          params.submissionStatus === 'VERIFIED'
            ? `Your physical notebook for ${reqRow.topic} has been approved and verified.`
            : `Rewrite required for ${reqRow.topic}: ${nextCorrections || nextRemarks || 'Review faculty remarks and rewrite your notebook.'}`
        ]
      );
    }

    await tx.execute(
      `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, $3, $4)`,
      [randomUUID(), actor.id, 'PHYSICAL_NOTE_VERIFY_' + params.submissionStatus, submission.id]
    );
    return submission;
  }

  private async resolvePhysicalNoteSubjectId(
    actor: ReturnType<typeof userFrom>,
    sectionId: string,
    requestedSubjectId?: string | null
  ): Promise<string> {
    if (requestedSubjectId) {
      await this.scopeService.assertSubjectFacultyGradingAuthority(actor, sectionId, requestedSubjectId);
      return requestedSubjectId;
    }

    const sec = await this.db.queryOne<{
      id: string; branchId: string; semester: string; semesterId: string | null; departmentId: string;
    }>(
      `SELECT s."id", s."branchId", s."semester", s."semester_id" AS "semesterId", b."departmentId"
       FROM "AcademicSection" s
       JOIN "Branch" b ON b."id" = s."branchId"
       WHERE s."id" = $1`,
      [sectionId]
    );
    if (!sec) throw new NotFoundException('Section not found');

    const canAutoAssign =
      has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL')
      || (has(actor, 'HOD') && actor.departmentId === sec.departmentId);
    if (!canAutoAssign) {
      throw new ForbiddenException('Select an assigned subject before verifying physical notes');
    }

    const existingSectionSub = await this.db.queryOne<{ subjectId: string }>(
      `SELECT "subject_id" AS "subjectId" FROM "section_subjects" WHERE "section_id" = $1 AND "active" = TRUE LIMIT 1`,
      [sectionId]
    );
    if (existingSectionSub) return existingSectionSub.subjectId;

    const deptSub = await this.db.queryOne<{ id: string }>(
      `SELECT "id" FROM "subjects"
       WHERE "department_id" = $1 AND ("branch_id" IS NULL OR "branch_id" = $2)
       ORDER BY (CASE WHEN "branch_id" = $2 THEN 0 ELSE 1 END), "code" ASC
       LIMIT 1`,
      [sec.departmentId, sec.branchId]
    );
    if (deptSub) {
      await this.db.execute(
        `INSERT INTO "section_subjects" ("id", "section_id", "subject_id", "notebook_required", "active")
         VALUES ($1, $2, $3, TRUE, TRUE)
         ON CONFLICT ("section_id", "subject_id") DO NOTHING`,
        [randomUUID(), sectionId, deptSub.id]
      );
      return deptSub.id;
    }

    const existingVerifySub = await this.db.queryOne<{ id: string }>(
      `SELECT "id" FROM "subjects" WHERE "department_id" = $1 AND "code" = 'NB-VERIFY' LIMIT 1`,
      [sec.departmentId]
    );
    const subjectId = existingVerifySub?.id ?? (await this.db.queryOne<{ id: string }>(
      `INSERT INTO "subjects" (
         "id", "code", "name", "subject_type", "department_id", "branch_id", "semester_id", "semester_label", "max_marks"
       ) VALUES ($1, 'NB-VERIFY', 'Physical Notebook Verification', 'THEORY'::"SubjectType", $2, $3, $4, $5, 0)
       RETURNING "id"`,
      [randomUUID(), sec.departmentId, sec.branchId, sec.semesterId, sec.semester]
    ))!.id;

    await this.db.execute(
      `INSERT INTO "section_subjects" ("id", "section_id", "subject_id", "notebook_required", "active")
       VALUES ($1, $2, $3, TRUE, TRUE)
       ON CONFLICT ("section_id", "subject_id") DO NOTHING`,
      [randomUUID(), sectionId, subjectId]
    );
    return subjectId;
  }

  @Post('physical-notes/evaluations')
  async evaluatePhysicalNote(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      sectionId: identifier,
      subjectId: z.union([identifier, z.literal('')]).optional().nullable(),
      studentId: identifier,
      courseId: identifier.optional().nullable(),
      requirementId: identifier.optional().nullable(),
      evaluationPeriodId: identifier.optional().nullable(),
      academicDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().default(academicDate()),
      submissionStatus: z.enum(NOTEBOOK_SUBMISSION_STATUSES),
      maxMarks: z.number().int().min(0).max(1000).optional(),
      awardedMarks: z.number().min(0).max(1000).nullable().optional(),
      remarks: z.string().trim().max(5000).optional().default(''),
      correctionsRequired: z.string().trim().max(5000).optional().default(''),
      isDraft: z.boolean().optional().default(true),
      publish: z.boolean().optional().default(false),
      unit: z.string().trim().max(120).optional(),
      topic: z.string().trim().max(160).optional(),
      rubricScores: z.array(z.object({
        rubricId: identifier,
        criterionName: z.string().trim().min(1).max(120),
        maxMarks: z.number().int().min(1).max(1000),
        awardedMarks: z.number().min(0).max(1000)
      })).optional()
    }), body);

    const subjectId = await this.resolvePhysicalNoteSubjectId(actor, data.sectionId, data.subjectId);

    return this.db.transaction(
      tx => this.upsertPhysicalEvaluationRecord(tx, actor, {
        ...data,
        subjectId,
        academicDate: data.academicDate ?? academicDate(),
        isDraft: data.isDraft ?? true,
        publish: data.publish ?? false
      }),
      'SERIALIZABLE'
    );
  }

  @Post('physical-notes/evaluations/bulk')
  async bulkEvaluatePhysicalNotes(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      sectionId: identifier,
      subjectId: z.union([identifier, z.literal('')]).optional().nullable(),
      courseId: identifier.optional().nullable(),
      requirementId: identifier.optional().nullable(),
      evaluationPeriodId: identifier.optional().nullable(),
      academicDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().default(academicDate()),
      confirm: z.literal(true),
      items: z.array(z.object({
        studentId: identifier,
        submissionStatus: z.enum(NOTEBOOK_SUBMISSION_STATUSES),
        maxMarks: z.number().int().min(0).max(1000).optional(),
        awardedMarks: z.number().min(0).max(1000).nullable().optional(),
        remarks: z.string().trim().max(5000).optional(),
        correctionsRequired: z.string().trim().max(5000).optional()
      })).min(1).max(200),
      isDraft: z.boolean().optional().default(true),
      publish: z.boolean().optional().default(false)
    }), body);

    const subjectId = await this.resolvePhysicalNoteSubjectId(actor, data.sectionId, data.subjectId);

    return this.db.transaction(async tx => {
      const saved: string[] = [];
      for (const item of data.items) {
        const sub = await this.upsertPhysicalEvaluationRecord(tx, actor, {
          sectionId: data.sectionId,
          subjectId,
          studentId: item.studentId,
          courseId: data.courseId,
          requirementId: data.requirementId,
          evaluationPeriodId: data.evaluationPeriodId,
          academicDate: data.academicDate ?? academicDate(),
          submissionStatus: item.submissionStatus,
          awardedMarks: item.awardedMarks,
          remarks: item.remarks ?? '',
          correctionsRequired: item.correctionsRequired ?? '',
          isDraft: data.isDraft ?? true,
          publish: data.publish ?? false
        });
        saved.push(sub.id);
      }
      return { updatedCount: saved.length, ids: saved };
    }, 'SERIALIZABLE');
  }

  @Get('evaluation/schemes')
  schemes() {
    return loadActiveSchemes(this.db);
  }

  @Post('evaluation/schemes')
  async createScheme(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD')) throw new ForbiddenException();
    const data = input(z.object({
      name: z.string().trim().min(2).max(160),
      subjectId: identifier.optional(),
      courseId: identifier.optional(),
      sectionId: identifier.optional(),
      evaluationPeriodId: identifier.optional(),
      isDefault: z.boolean().optional().default(false),
      components: z.array(z.object({
        categoryId: identifier,
        weight: z.number().positive().max(100),
        maxMarks: z.number().positive().max(1000),
        required: z.boolean().optional().default(true)
      })).min(1).max(12)
    }), body);
    try {
      validateSchemeWeights(data.components);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Invalid weights');
    }

    const schemeId = randomUUID();
    const scheme = await this.db.transaction(async tx => {
      const inserted = await tx.queryOne<{
        id: string; name: string; subjectId: string | null; courseId: string | null; sectionId: string | null;
        evaluationPeriodId: string | null; version: number; active: boolean; isDefault: boolean; createdAt: Date;
      }>(
        `INSERT INTO "evaluation_schemes" (
           "id", "name", "subject_id", "course_id", "section_id", "evaluation_period_id", "is_default"
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING "id", "name", "subject_id" AS "subjectId", "course_id" AS "courseId",
                   "section_id" AS "sectionId", "evaluation_period_id" AS "evaluationPeriodId",
                   "version", "active", "is_default" AS "isDefault", "created_at" AS "createdAt"`,
        [schemeId, data.name, data.subjectId ?? null, data.courseId ?? null, data.sectionId ?? null, data.evaluationPeriodId ?? null, data.isDefault]
      );
      for (const c of data.components) {
        await tx.execute(
          `INSERT INTO "evaluation_scheme_components" ("id", "scheme_id", "category_id", "weight", "max_marks", "required")
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [randomUUID(), schemeId, c.categoryId, c.weight, c.maxMarks, c.required ?? true]
        );
      }
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CREATE_EVALUATION_SCHEME', $3)`,
        [randomUUID(), actor.id, schemeId]
      );
      return inserted;
    });
    const compRows = await this.db.queryAll<{
      id: string; schemeId: string; categoryId: string; weight: number; maxMarks: number; required: boolean;
      catId: string; catCode: string; catName: string;
    }>(
      `SELECT esc."id", esc."scheme_id" AS "schemeId", esc."category_id" AS "categoryId", esc."weight",
              esc."max_marks" AS "maxMarks", esc."required",
              ec."id" AS "catId", ec."code" AS "catCode", ec."name" AS "catName"
       FROM "evaluation_scheme_components" esc
       JOIN "evaluation_categories" ec ON ec."id" = esc."category_id"
       WHERE esc."scheme_id" = $1`,
      [schemeId]
    );
    return {
      ...scheme,
      components: compRows.map(c => ({
        id: c.id,
        schemeId: c.schemeId,
        categoryId: c.categoryId,
        weight: c.weight,
        maxMarks: c.maxMarks,
        required: c.required,
        category: { id: c.catId, code: c.catCode, name: c.catName }
      }))
    };
  }

  @Get('sections/:id/marks-register')
  async marksRegister(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Query('subjectId') subjectId?: string,
    @Query('evaluationPeriodId') evaluationPeriodId?: string
  ) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    await this.scopeService.assertSectionAccess(actor, sectionId);
    const studentViewer = has(actor, 'STUDENT') && !has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN');

    const placementParams: unknown[] = [sectionId];
    const studentFilter = studentViewer ? `AND ssa."student_id" = $${placementParams.push(actor.id)}` : '';
    const secSubParams: unknown[] = [sectionId];
    const subFilter = subjectId ? `AND ss."subject_id" = $${secSubParams.push(input(identifier, subjectId))}` : '';

    const [placements, sectionSubjects, categories, periods, schemes] = await Promise.all([
      this.db.queryAll<{ id: string; pin: string | null; name: string }>(
        `SELECT u."id", u."pin", u."name"
         FROM "student_section_assignments" ssa JOIN "User" u ON u."id" = ssa."student_id"
         WHERE ssa."section_id" = $1 AND ssa."active" = TRUE ${studentFilter}`,
        placementParams
      ),
      this.db.queryAll<{
        id: string; code: string; name: string; subjectType: string; departmentId: string; maxMarks: number;
      }>(
        `SELECT sub."id", sub."code", sub."name", sub."subject_type" AS "subjectType", sub."department_id" AS "departmentId", sub."max_marks" AS "maxMarks"
         FROM "section_subjects" ss JOIN "subjects" sub ON sub."id" = ss."subject_id"
         WHERE ss."section_id" = $1 AND ss."active" = TRUE ${subFilter}`,
        secSubParams
      ),
      this.db.queryAll<{ id: string; code: string; name: string }>(
        `SELECT "id", "code", "name" FROM "evaluation_categories" ORDER BY "name" ASC`
      ),
      this.db.queryAll<{
        id: string; academicYearId: string | null; semesterId: string | null; sectionId: string | null;
        academicPeriodId: string | null; name: string; scheduleType: PhysicalNoteSchedule;
        startDate: Date; endDate: Date; isPublished: boolean; locked: boolean; createdAt: Date;
      }>(
        `SELECT "id", "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId", "section_id" AS "sectionId",
                "academic_period_id" AS "academicPeriodId", "name", "schedule_type" AS "scheduleType",
                "start_date" AS "startDate", "end_date" AS "endDate", "is_published" AS "isPublished", "locked", "created_at" AS "createdAt"
         FROM "evaluation_periods" ORDER BY "start_date" DESC, "name" ASC`
      ),
      loadActiveSchemes(this.db)
    ]);

    const periodId = evaluationPeriodId ? input(identifier, evaluationPeriodId) : periods[0]?.id;
    const studentIds = placements.map(p => p.id);
    const subjectIds = sectionSubjects.map(s => s.id);

    const [records, subjectMarks, results, rankings] = await Promise.all([
      periodId && subjectIds.length && studentIds.length
        ? this.db.queryAll<{
            id: string; studentId: string; sectionId: string; subjectId: string; courseId: string | null;
            categoryId: string; evaluationPeriodId: string; title: string; maxMarks: number; obtainedMarks: number | null;
            exempted: boolean; isDraft: boolean; publishedAt: Date | null; evaluatorId: string; remarks: string | null;
            catId: string; catCode: string; catName: string;
          }>(
            `SELECT er."id", er."student_id" AS "studentId", er."section_id" AS "sectionId", er."subject_id" AS "subjectId",
                    er."course_id" AS "courseId", er."category_id" AS "categoryId", er."evaluation_period_id" AS "evaluationPeriodId",
                    er."title", er."max_marks" AS "maxMarks", er."obtained_marks" AS "obtainedMarks", er."exempted",
                    er."is_draft" AS "isDraft", er."published_at" AS "publishedAt", er."evaluator_id" AS "evaluatorId", er."remarks",
                    ec."id" AS "catId", ec."code" AS "catCode", ec."name" AS "catName"
             FROM "evaluation_records" er
             JOIN "evaluation_categories" ec ON ec."id" = er."category_id"
             WHERE er."student_id" = ANY($1::text[]) AND er."subject_id" = ANY($2::text[]) AND er."evaluation_period_id" = $3`,
            [studentIds, subjectIds, periodId]
          )
        : Promise.resolve([]),
      periodId && subjectIds.length && studentIds.length
        ? this.db.queryAll<{
            id: string; studentId: string; sectionId: string; subjectId: string; evaluationPeriodId: string;
            schemeId: string; schemeVersion: number; maxMarks: number; obtainedMarks: number; percentage: number;
            componentBreakdown: unknown; status: ResultStatus; publishedAt: Date | null;
          }>(
            `SELECT "id", "student_id" AS "studentId", "section_id" AS "sectionId", "subject_id" AS "subjectId",
                    "evaluation_period_id" AS "evaluationPeriodId", "scheme_id" AS "schemeId", "scheme_version" AS "schemeVersion",
                    "max_marks" AS "maxMarks", "obtained_marks" AS "obtainedMarks", "percentage",
                    "component_breakdown" AS "componentBreakdown", "status", "published_at" AS "publishedAt"
             FROM "student_subject_marks"
             WHERE "student_id" = ANY($1::text[]) AND "subject_id" = ANY($2::text[]) AND "evaluation_period_id" = $3`,
            [studentIds, subjectIds, periodId]
          )
        : Promise.resolve([]),
      periodId && studentIds.length
        ? this.db.queryAll<{
            id: string; studentId: string; totalMaxMarks: number; totalObtainedMarks: number;
            percentage: number; resultStatus: ResultStatus; publishedAt: Date | null;
          }>(
            `SELECT "id", "student_id" AS "studentId", "total_max_marks" AS "totalMaxMarks",
                    "total_obtained_marks" AS "totalObtainedMarks", "percentage",
                    "result_status" AS "resultStatus", "published_at" AS "publishedAt"
             FROM "student_academic_results"
             WHERE "student_id" = ANY($1::text[]) AND "section_id" = $2 AND "evaluation_period_id" = $3`,
            [studentIds, sectionId, periodId]
          )
        : Promise.resolve([]),
      periodId && studentIds.length
        ? this.db.queryAll<{ studentId: string; rank: number | null }>(
            `SELECT "student_id" AS "studentId", "rank"
             FROM "student_rank_snapshots"
             WHERE "student_id" = ANY($1::text[]) AND "scope_type" = 'SECTION'::"RankScopeType"
               AND "scope_id" = $2 AND "evaluation_period_id" = $3`,
            [studentIds, sectionId, periodId]
          )
        : Promise.resolve([])
    ]);

    const recordsByStudent = new Map<string, unknown[]>();
    for (const r of records) {
      const list = recordsByStudent.get(r.studentId) ?? [];
      list.push({
        id: r.id,
        studentId: r.studentId,
        sectionId: r.sectionId,
        subjectId: r.subjectId,
        courseId: r.courseId,
        categoryId: r.categoryId,
        evaluationPeriodId: r.evaluationPeriodId,
        title: r.title,
        maxMarks: r.maxMarks,
        obtainedMarks: r.obtainedMarks,
        exempted: r.exempted,
        isDraft: r.isDraft,
        publishedAt: r.publishedAt,
        evaluatorId: r.evaluatorId,
        remarks: r.remarks,
        category: { id: r.catId, code: r.catCode, name: r.catName }
      });
      recordsByStudent.set(r.studentId, list);
    }
    const marksByStudent = new Map<string, typeof subjectMarks>();
    for (const m of subjectMarks) {
      const list = marksByStudent.get(m.studentId) ?? [];
      list.push(m);
      marksByStudent.set(m.studentId, list);
    }
    const resultByStudent = new Map(results.map(r => [r.studentId, r]));
    const rankByStudent = new Map(rankings.map(r => [r.studentId, r]));

    const sortedPlacements = [...placements].sort((a, b) => comparePin(a.pin, b.pin));
    const rows = sortedPlacements.map(student => {
      const studentResult = resultByStudent.get(student.id) ?? null;
      const studentRank = rankByStudent.get(student.id) ?? null;
      return {
        studentId: student.id,
        pin: student.pin ?? '',
        name: student.name,
        records: recordsByStudent.get(student.id) ?? [],
        subjectMarks: marksByStudent.get(student.id) ?? [],
        totalMaxMarks: studentResult?.totalMaxMarks ?? null,
        totalObtainedMarks: studentResult?.totalObtainedMarks ?? null,
        academicPercentage: studentResult?.percentage ?? null,
        resultStatus: studentResult?.resultStatus ?? 'PENDING_RESULT',
        publishedAt: studentResult?.publishedAt ?? null,
        sectionRank: studentRank?.rank ?? null
      };
    });

    return {
      sectionId,
      evaluationPeriodId: periodId ?? null,
      periods,
      subjects: sectionSubjects,
      categories,
      schemes,
      rows
    };
  }

  @Post('evaluation/records')
  async saveEvaluationRecord(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      studentId: identifier,
      sectionId: identifier,
      subjectId: identifier,
      courseId: identifier.optional().nullable(),
      categoryId: identifier,
      evaluationPeriodId: identifier,
      title: z.string().trim().min(1).max(160),
      maxMarks: z.number().positive().max(1000),
      obtainedMarks: z.number().min(0).max(1000).nullable().optional(),
      exempted: z.boolean().optional().default(false),
      isDraft: z.boolean().optional().default(true),
      remarks: z.string().trim().max(2000).optional().default('')
    }), body);

    await this.scopeService.assertSubjectFacultyGradingAuthority(actor, data.sectionId, data.subjectId);
    if (!data.exempted && data.obtainedMarks !== undefined && data.obtainedMarks !== null) {
      if (data.obtainedMarks < 0 || data.obtainedMarks > data.maxMarks) {
        throw new BadRequestException(`Marks must be between 0 and ${data.maxMarks}`);
      }
    }

    const existing = await this.db.queryOne<{ id: string; isDraft: boolean; publishedAt: Date | null }>(
      `SELECT "id", "is_draft" AS "isDraft", "published_at" AS "publishedAt"
       FROM "evaluation_records"
       WHERE "student_id" = $1 AND "subject_id" = $2 AND "category_id" = $3 AND "evaluation_period_id" = $4 AND "title" = $5`,
      [data.studentId, data.subjectId, data.categoryId, data.evaluationPeriodId, data.title]
    );
    if (existing && !existing.isDraft && existing.publishedAt) {
      throw new ConflictException('Published evaluation marks cannot be silently overwritten. Submit a result correction request.');
    }

    const publishedResult = await this.db.queryOne<{ resultStatus: string }>(
      `SELECT "result_status"::text AS "resultStatus"
       FROM "student_academic_results"
       WHERE "student_id" = $1 AND "section_id" = $2 AND "evaluation_period_id" = $3`,
      [data.studentId, data.sectionId, data.evaluationPeriodId]
    );
    if (publishedResult?.resultStatus === 'PUBLISHED') {
      throw new ConflictException('Published academic results cannot be modified. Submit a result correction request.');
    }

    const now = data.isDraft ? null : new Date();
    const record = await this.db.queryOne<{ id: string }>(
      `INSERT INTO "evaluation_records" (
         "id", "student_id", "section_id", "subject_id", "course_id", "category_id", "evaluation_period_id",
         "title", "max_marks", "obtained_marks", "exempted", "is_draft", "published_at", "evaluator_id", "remarks", "updated_at"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, NOW())
       ON CONFLICT ("student_id", "subject_id", "category_id", "evaluation_period_id", "title")
       DO UPDATE SET
         "max_marks" = EXCLUDED."max_marks",
         "obtained_marks" = EXCLUDED."obtained_marks",
         "exempted" = EXCLUDED."exempted",
         "is_draft" = EXCLUDED."is_draft",
         "published_at" = EXCLUDED."published_at",
         "evaluator_id" = EXCLUDED."evaluator_id",
         "remarks" = EXCLUDED."remarks",
         "updated_at" = NOW()
       RETURNING "id", "student_id" AS "studentId", "section_id" AS "sectionId", "subject_id" AS "subjectId",
                 "course_id" AS "courseId", "category_id" AS "categoryId", "evaluation_period_id" AS "evaluationPeriodId",
                 "title", "max_marks" AS "maxMarks", "obtained_marks" AS "obtainedMarks", "exempted",
                 "is_draft" AS "isDraft", "published_at" AS "publishedAt", "evaluator_id" AS "evaluatorId", "remarks"`,
      [
        randomUUID(),
        data.studentId,
        data.sectionId,
        data.subjectId,
        data.courseId ?? null,
        data.categoryId,
        data.evaluationPeriodId,
        data.title,
        data.maxMarks,
        data.exempted ? null : (data.obtainedMarks ?? null),
        data.exempted,
        data.isDraft,
        now,
        actor.id,
        data.remarks || null
      ]
    );
    if (record) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'EVALUATION_RECORD_SAVED', $3)`,
        [randomUUID(), actor.id, record.id]
      );
    }
    return record;
  }

  @Post('evaluations/publish')
  async publishEvaluations(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      sectionId: identifier,
      subjectId: identifier,
      evaluationPeriodId: identifier
    }), body);
    await this.scopeService.assertSubjectFacultyGradingAuthority(actor, data.sectionId, data.subjectId);
    const now = new Date();
    const count = await this.db.execute(
      `UPDATE "evaluation_records" SET "is_draft" = FALSE, "published_at" = $4, "updated_at" = NOW()
       WHERE "section_id" = $1 AND "subject_id" = $2 AND "evaluation_period_id" = $3 AND "is_draft" = TRUE`,
      [data.sectionId, data.subjectId, data.evaluationPeriodId, now]
    );
    await this.db.execute(
      `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'PUBLISH_SUBJECT_EVALUATIONS', $3)`,
      [randomUUID(), actor.id, `${data.sectionId}:${data.subjectId}`]
    );
    return { publishedCount: count };
  }

  private async resolveSchemeForSubject(
    sectionId: string,
    subjectId: string,
    evaluationPeriodId: string,
    explicitSchemeId?: string,
    client: QueryClient = this.db
  ) {
    const allSchemes = await loadActiveSchemes(client);
    if (explicitSchemeId) {
      const found = allSchemes.find(s => s.id === explicitSchemeId);
      if (!found) throw new NotFoundException('Evaluation scheme not found');
      return found;
    }
    const sorted = [...allSchemes].sort((a, b) => Number(a.isDefault) - Number(b.isDefault) || b.version - a.version);
    const match =
      sorted.find(s => s.subjectId === subjectId && s.sectionId === sectionId && s.evaluationPeriodId === evaluationPeriodId) ??
      sorted.find(s => s.subjectId === subjectId && s.evaluationPeriodId === evaluationPeriodId) ??
      sorted.find(s => s.subjectId === subjectId) ??
      sorted.find(s => s.isDefault);
    if (!match) throw new BadRequestException('No active evaluation scheme found');
    return match;
  }

  @Post('results/calculate')
  async calculateResults(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      sectionId: identifier,
      evaluationPeriodId: identifier,
      subjectId: identifier.optional(),
      schemeId: identifier.optional()
    }), body);

    const section = await this.db.queryOne<{
      id: string; academicYearId: string | null; semesterId: string | null;
    }>(
      `SELECT "id", "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId" FROM "AcademicSection" WHERE "id" = $1`,
      [data.sectionId]
    );
    if (!section) throw new NotFoundException('Section not found');
    await this.scopeService.assertSectionAccess(actor, data.sectionId);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER')) throw new ForbiddenException();

    const secSubParams: unknown[] = [data.sectionId];
    const secSubFilter = data.subjectId ? `AND "subject_id" = $${secSubParams.push(data.subjectId)}` : '';

    const [placements, sectionSubjects, allCategories] = await Promise.all([
      this.db.queryAll<{ studentId: string }>(
        `SELECT "student_id" AS "studentId" FROM "student_section_assignments" WHERE "section_id" = $1 AND "active" = TRUE`,
        [data.sectionId]
      ),
      this.db.queryAll<{ subjectId: string }>(
        `SELECT "subject_id" AS "subjectId" FROM "section_subjects" WHERE "section_id" = $1 AND "active" = TRUE ${secSubFilter}`,
        secSubParams
      ),
      this.db.queryAll<{ id: string; code: string; name: string }>(`SELECT "id", "code", "name" FROM "evaluation_categories"`)
    ]);

    const studentIds = placements.map(p => p.studentId);
    if (!studentIds.length) {
      return { subjectMarksCount: 0, academicResults: [] };
    }

    const recParams: unknown[] = [studentIds, data.evaluationPeriodId];
    const recSubFilter = data.subjectId ? `AND "subject_id" = $${recParams.push(data.subjectId)}` : '';
    const smParams: unknown[] = [studentIds, data.evaluationPeriodId];
    const smSubFilter = data.subjectId ? `AND "subject_id" = $${smParams.push(data.subjectId)}` : '';

    const [records, submissions, practicals, allActiveSchemes, existingSubjectMarks, existingAcademicResults] = await Promise.all([
      this.db.queryAll<{
        studentId: string; subjectId: string; categoryId: string; maxMarks: number;
        obtainedMarks: number | null; exempted: boolean; isDraft: boolean;
      }>(
        `SELECT "student_id" AS "studentId", "subject_id" AS "subjectId", "category_id" AS "categoryId",
                "max_marks" AS "maxMarks", "obtained_marks" AS "obtainedMarks", "exempted", "is_draft" AS "isDraft"
         FROM "evaluation_records"
         WHERE "student_id" = ANY($1::text[]) AND "evaluation_period_id" = $2 ${recSubFilter}`,
        recParams
      ),
      this.db.queryAll<{ userId: string; score: number | null; subjectId: string | null; maxMarks: number }>(
        `SELECT s."userId", s."score", a."subject_id" AS "subjectId", a."max_marks" AS "maxMarks"
         FROM "Submission" s JOIN "Assignment" a ON a."id" = s."assignmentId"
         WHERE s."userId" = ANY($1::text[]) AND s."score" IS NOT NULL`,
        [studentIds]
      ),
      this.db.queryAll<{ studentId: string; subjectId: string | null; marks: number | null; maxMarks: number }>(
        `SELECT "studentId", "subject_id" AS "subjectId", "marks", "max_marks" AS "maxMarks"
         FROM "PracticalRecord"
         WHERE "studentId" = ANY($1::text[]) AND "section_id" = $2 AND "marks" IS NOT NULL`,
        [studentIds, data.sectionId]
      ),
      loadActiveSchemes(this.db),
      this.db.queryAll<{
        id: string; studentId: string; sectionId: string; subjectId: string; evaluationPeriodId: string;
        schemeId: string; schemeVersion: number; maxMarks: number; obtainedMarks: number; percentage: number;
        componentBreakdown: unknown; status: ResultStatus;
      }>(
        `SELECT "id", "student_id" AS "studentId", "section_id" AS "sectionId", "subject_id" AS "subjectId",
                "evaluation_period_id" AS "evaluationPeriodId", "scheme_id" AS "schemeId", "scheme_version" AS "schemeVersion",
                "max_marks" AS "maxMarks", "obtained_marks" AS "obtainedMarks", "percentage",
                "component_breakdown" AS "componentBreakdown", "status"
         FROM "student_subject_marks"
         WHERE "student_id" = ANY($1::text[]) AND "evaluation_period_id" = $2 ${smSubFilter}`,
        smParams
      ),
      this.db.queryAll<{
        id: string; studentId: string; resultStatus: ResultStatus; resultVersion: number;
      }>(
        `SELECT "id", "student_id" AS "studentId", "result_status" AS "resultStatus", "result_version" AS "resultVersion"
         FROM "student_academic_results"
         WHERE "student_id" = ANY($1::text[]) AND "section_id" = $2 AND "evaluation_period_id" = $3`,
        [studentIds, data.sectionId, data.evaluationPeriodId]
      )
    ]);

    const sortedSchemes = [...allActiveSchemes].sort((a, b) => Number(a.isDefault) - Number(b.isDefault) || b.version - a.version);
    const resolveCachedScheme = (subjectId: string) => {
      if (data.schemeId) {
        const found = sortedSchemes.find(s => s.id === data.schemeId);
        if (!found) throw new BadRequestException('Selected evaluation scheme not found');
        return found;
      }
      const match =
        sortedSchemes.find(s => s.subjectId === subjectId && s.sectionId === data.sectionId && s.evaluationPeriodId === data.evaluationPeriodId) ??
        sortedSchemes.find(s => s.subjectId === subjectId && s.evaluationPeriodId === data.evaluationPeriodId) ??
        sortedSchemes.find(s => s.subjectId === subjectId) ??
        sortedSchemes.find(s => s.isDefault);
      if (!match) throw new BadRequestException('No active evaluation scheme found');
      return match;
    };

    const catByCode = Object.fromEntries(allCategories.map(c => [c.code, c]));
    const pushMap = <T>(map: Map<string, T[]>, key: string, value: T) => {
      const list = map.get(key);
      if (list) list.push(value);
      else map.set(key, [value]);
    };
    const recordsMap = new Map<string, typeof records>();
    for (const r of records) pushMap(recordsMap, `${r.studentId}:${r.subjectId}`, r);
    const submissionsMap = new Map<string, typeof submissions>();
    for (const s of submissions) if (s.subjectId) pushMap(submissionsMap, `${s.userId}:${s.subjectId}`, s);
    const practicalsMap = new Map<string, typeof practicals>();
    for (const p of practicals) if (p.subjectId) pushMap(practicalsMap, `${p.studentId}:${p.subjectId}`, p);
    const existingSmMap = new Map(existingSubjectMarks.map(sm => [`${sm.studentId}:${sm.subjectId}`, sm]));
    const existingResMap = new Map(existingAcademicResults.map(res => [res.studentId, res]));

    return this.db.transaction(async tx => {
      const subjectMarkResults: {
        id: string; studentId: string; subjectId: string; schemeId: string; schemeVersion: number;
        maxMarks: number; obtainedMarks: number; percentage: number; status: ResultStatus;
      }[] = [];

      for (const ss of sectionSubjects) {
        const scheme = resolveCachedScheme(ss.subjectId);
        const specs = scheme.components.map(c => ({
          categoryId: c.categoryId,
          categoryCode: c.category.code,
          categoryName: c.category.name,
          weight: c.weight,
          maxMarks: c.maxMarks,
          required: c.required
        }));

        for (const studentId of studentIds) {
          const key = `${studentId}:${ss.subjectId}`;
          const explicit = (recordsMap.get(key) ?? []).map(r => ({
            categoryId: r.categoryId,
            maxMarks: r.maxMarks,
            obtainedMarks: r.obtainedMarks,
            exempted: r.exempted,
            published: !r.isDraft
          }));

          const hasAssignments = explicit.some(e => e.categoryId === catByCode.ASSIGNMENT?.id);
          if (!hasAssignments && catByCode.ASSIGNMENT) {
            for (const sub of submissionsMap.get(key) ?? []) {
              explicit.push({
                categoryId: catByCode.ASSIGNMENT.id,
                maxMarks: sub.maxMarks,
                obtainedMarks: sub.score,
                exempted: false,
                published: true
              });
            }
          }
          const hasPracticals = explicit.some(e => e.categoryId === catByCode.PRACTICAL?.id);
          if (!hasPracticals && catByCode.PRACTICAL) {
            for (const pr of practicalsMap.get(key) ?? []) {
              explicit.push({
                categoryId: catByCode.PRACTICAL.id,
                maxMarks: pr.maxMarks,
                obtainedMarks: pr.marks,
                exempted: false,
                published: true
              });
            }
          }

          const calc = calculateSubjectEvaluation(specs, explicit, true);
          const existingSm = existingSmMap.get(key);
          if (existingSm?.status === 'PUBLISHED') {
            subjectMarkResults.push(existingSm);
            continue;
          }
          if (existingSm) {
            const updatedSm = await tx.queryOne<{
              id: string; studentId: string; subjectId: string; schemeId: string; schemeVersion: number;
              maxMarks: number; obtainedMarks: number; percentage: number; status: ResultStatus;
            }>(
              `UPDATE "student_subject_marks" SET
                 "scheme_id" = $2, "scheme_version" = $3, "max_marks" = $4, "obtained_marks" = $5,
                 "percentage" = $6, "component_breakdown" = $7::jsonb, "status" = $8::"ResultStatus", "updated_at" = NOW()
               WHERE "id" = $1
               RETURNING "id", "student_id" AS "studentId", "subject_id" AS "subjectId", "scheme_id" AS "schemeId",
                         "scheme_version" AS "schemeVersion", "max_marks" AS "maxMarks", "obtained_marks" AS "obtainedMarks",
                         "percentage", "status"`,
              [existingSm.id, scheme.id, scheme.version, calc.maxMarks, calc.obtainedMarks, calc.percentage, JSON.stringify(calc.breakdown), calc.status]
            );
            if (updatedSm) subjectMarkResults.push(updatedSm);
          } else {
            const createdSm = await tx.queryOne<{
              id: string; studentId: string; subjectId: string; schemeId: string; schemeVersion: number;
              maxMarks: number; obtainedMarks: number; percentage: number; status: ResultStatus;
            }>(
              `INSERT INTO "student_subject_marks" (
                 "id", "student_id", "section_id", "subject_id", "evaluation_period_id", "scheme_id",
                 "scheme_version", "max_marks", "obtained_marks", "percentage", "component_breakdown", "status", "updated_at"
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::"ResultStatus", NOW())
               RETURNING "id", "student_id" AS "studentId", "subject_id" AS "subjectId", "scheme_id" AS "schemeId",
                         "scheme_version" AS "schemeVersion", "max_marks" AS "maxMarks", "obtained_marks" AS "obtainedMarks",
                         "percentage", "status"`,
              [
                randomUUID(),
                studentId,
                data.sectionId,
                ss.subjectId,
                data.evaluationPeriodId,
                scheme.id,
                scheme.version,
                calc.maxMarks,
                calc.obtainedMarks,
                calc.percentage,
                JSON.stringify(calc.breakdown),
                calc.status
              ]
            );
            if (createdSm) subjectMarkResults.push(createdSm);
          }
        }
      }

      const allSectionSubjectMarks = data.subjectId
        ? await tx.queryAll<{
            id: string; studentId: string; subjectId: string; schemeId: string; schemeVersion: number;
            maxMarks: number; obtainedMarks: number; percentage: number; status: ResultStatus;
          }>(
            `SELECT "id", "student_id" AS "studentId", "subject_id" AS "subjectId", "scheme_id" AS "schemeId",
                    "scheme_version" AS "schemeVersion", "max_marks" AS "maxMarks", "obtained_marks" AS "obtainedMarks",
                    "percentage", "status"
             FROM "student_subject_marks"
             WHERE "section_id" = $1 AND "evaluation_period_id" = $2 AND "student_id" = ANY($3::text[])`,
            [data.sectionId, data.evaluationPeriodId, studentIds]
          )
        : subjectMarkResults;

      const smByStudent = new Map<string, typeof allSectionSubjectMarks>();
      for (const m of allSectionSubjectMarks) pushMap(smByStudent, m.studentId, m);

      const academicResults: unknown[] = [];
      for (const studentId of studentIds) {
        const existingRes = existingResMap.get(studentId);
        if (existingRes?.resultStatus === 'PUBLISHED') {
          academicResults.push(existingRes);
          continue;
        }
        const marks = smByStudent.get(studentId) ?? [];
        const totalMax = round2(marks.reduce((s, m) => s + m.maxMarks, 0));
        const totalObtained = round2(marks.reduce((s, m) => s + m.obtainedMarks, 0));
        const incomplete = !marks.length || marks.some(m => m.status === 'INCOMPLETE' || m.status === 'PENDING_RESULT') || (sectionSubjects.length > 0 && marks.length < sectionSubjects.length);
        const pct = totalMax > 0 ? round2((totalObtained / totalMax) * 100) : 0;
        const resultStatus: ResultStatus = incomplete ? 'INCOMPLETE' : 'FINALIZED';
        const snapshot = { subjects: marks.map(m => ({ subjectId: m.subjectId, obtainedMarks: m.obtainedMarks, maxMarks: m.maxMarks, percentage: m.percentage, status: m.status })) };

        if (existingRes) {
          const updatedRes = await tx.queryOne(
            `UPDATE "student_academic_results" SET
               "total_max_marks" = $2, "total_obtained_marks" = $3, "percentage" = $4,
               "result_status" = $5::"ResultStatus", "snapshot" = $6::jsonb, "updated_at" = NOW()
             WHERE "id" = $1
             RETURNING "id", "student_id" AS "studentId", "section_id" AS "sectionId", "total_max_marks" AS "totalMaxMarks",
                       "total_obtained_marks" AS "totalObtainedMarks", "percentage", "result_status" AS "resultStatus", "result_version" AS "resultVersion"`,
            [existingRes.id, totalMax, totalObtained, pct, resultStatus, JSON.stringify(snapshot)]
          );
          if (updatedRes) academicResults.push(updatedRes);
        } else {
          const createdRes = await tx.queryOne(
            `INSERT INTO "student_academic_results" (
               "id", "student_id", "section_id", "academic_year_id", "semester_id", "evaluation_period_id",
               "scheme_id", "scheme_version", "total_max_marks", "total_obtained_marks", "percentage",
               "result_status", "snapshot", "updated_at"
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::"ResultStatus", $13::jsonb, NOW())
             RETURNING "id", "student_id" AS "studentId", "section_id" AS "sectionId", "total_max_marks" AS "totalMaxMarks",
                       "total_obtained_marks" AS "totalObtainedMarks", "percentage", "result_status" AS "resultStatus", "result_version" AS "resultVersion"`,
            [
              randomUUID(),
              studentId,
              data.sectionId,
              section.academicYearId,
              section.semesterId,
              data.evaluationPeriodId,
              marks[0]?.schemeId ?? null,
              marks[0]?.schemeVersion ?? 1,
              totalMax,
              totalObtained,
              pct,
              resultStatus,
              JSON.stringify(snapshot)
            ]
          );
          if (createdRes) academicResults.push(createdRes);
        }
      }

      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CALCULATE_RESULTS', $3)`,
        [randomUUID(), actor.id, `${data.sectionId}:${data.evaluationPeriodId}`]
      );
      return { subjectMarksCount: subjectMarkResults.length, academicResults };
    });
  }

  @Post('results/publish')
  async publishResults(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      sectionId: identifier,
      evaluationPeriodId: identifier,
      title: z.string().trim().min(2).max(160).optional().default('Academic Evaluation Results'),
      includeIncomplete: z.boolean().optional().default(false)
    }), body);
    const section = await this.db.queryOne<{ id: string; departmentId: string }>(
      `SELECT s."id", b."departmentId" FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" WHERE s."id" = $1`,
      [data.sectionId]
    );
    if (!section) throw new NotFoundException('Section not found');
    await this.scopeService.assertDepartmentAuthority(actor, section.departmentId);

    const resultTitle = data.title ?? 'Academic Evaluation Results';
    const targetStatuses = data.includeIncomplete ? ['FINALIZED', 'INCOMPLETE'] : ['FINALIZED'];

    return this.db.transaction(async tx => {
      const incompleteRow = await tx.queryOne<{ count: number }>(
        `SELECT COUNT(*)::int AS "count" FROM "student_academic_results"
         WHERE "section_id" = $1 AND "evaluation_period_id" = $2 AND "result_status" = 'INCOMPLETE'::"ResultStatus"`,
        [data.sectionId, data.evaluationPeriodId]
      );
      const incompleteStudents = incompleteRow?.count ?? 0;

      const publishedRow = await tx.queryOne<{ count: number }>(
        `SELECT COUNT(*)::int AS "count" FROM "student_academic_results"
         WHERE "section_id" = $1 AND "evaluation_period_id" = $2 AND "result_status" = 'PUBLISHED'::"ResultStatus"`,
        [data.sectionId, data.evaluationPeriodId]
      );
      const alreadyPublished = publishedRow?.count ?? 0;

      const toPublish = await tx.queryAll<{
        studentId: string; totalObtainedMarks: number; totalMaxMarks: number; percentage: number;
      }>(
        `SELECT "student_id" AS "studentId", "total_obtained_marks" AS "totalObtainedMarks",
                "total_max_marks" AS "totalMaxMarks", "percentage"
         FROM "student_academic_results"
         WHERE "section_id" = $1 AND "evaluation_period_id" = $2 AND "result_status"::text = ANY($3::text[])`,
        [data.sectionId, data.evaluationPeriodId, targetStatuses]
      );

      if (!toPublish.length) {
        if (alreadyPublished > 0) {
          throw new ConflictException('Results for this section and evaluation period are already published and locked.');
        }
        return { publication: null, publishedStudents: 0, incompleteStudents };
      }

      const now = new Date();
      const pubId = randomUUID();
      const pub = await tx.queryOne<{ id: string }>(
        `INSERT INTO "result_publications" (
           "id", "section_id", "evaluation_period_id", "title", "published_by_id", "published_at", "status"
         ) VALUES ($1, $2, $3, $4, $5, $6, 'PUBLISHED'::"ResultStatus")
         RETURNING "id", "section_id" AS "sectionId", "evaluation_period_id" AS "evaluationPeriodId", "title",
                   "published_by_id" AS "publishedById", "published_at" AS "publishedAt", "status"`,
        [pubId, data.sectionId, data.evaluationPeriodId, resultTitle, actor.id, now]
      );

      await tx.execute(
        `UPDATE "student_subject_marks"
         SET "status" = 'PUBLISHED'::"ResultStatus", "published_at" = $3, "publication_id" = $4, "updated_at" = NOW()
         WHERE "section_id" = $1 AND "evaluation_period_id" = $2 AND "status"::text = ANY($5::text[])`,
        [data.sectionId, data.evaluationPeriodId, now, pubId, targetStatuses]
      );

      await tx.execute(
        `UPDATE "student_academic_results"
         SET "result_status" = 'PUBLISHED'::"ResultStatus", "published_at" = $3, "publication_id" = $4, "updated_at" = NOW()
         WHERE "section_id" = $1 AND "evaluation_period_id" = $2 AND "result_status"::text = ANY($5::text[])`,
        [data.sectionId, data.evaluationPeriodId, now, pubId, targetStatuses]
      );

      for (const res of toPublish) {
        await tx.execute(
          `INSERT INTO "notifications" ("id", "user_id", "kind", "title", "message", "link")
           VALUES ($1, $2, 'RESULT_PUBLISHED', 'Academic results published', $3, '/rankings')`,
          [randomUUID(), res.studentId, `${resultTitle}: Total ${res.totalObtainedMarks} / ${res.totalMaxMarks} (${res.percentage}%).`]
        );
      }

      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'PUBLISH_RESULTS', $3)`,
        [randomUUID(), actor.id, pubId]
      );
      return { publication: pub, publishedStudents: toPublish.length, incompleteStudents };
    });
  }

  @Get('results/corrections')
  async listCorrections(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER')) throw new ForbiddenException();
    const params: unknown[] = [];
    const filterSql = institution(actor)
      ? ''
      : has(actor, 'HOD') && actor.departmentId
        ? `WHERE st."departmentId" = $${params.push(actor.departmentId)}`
        : `WHERE rc."requested_by_id" = $${params.push(actor.id)}`;

    const rows = await this.db.queryAll<{
      id: string; evaluationRecordId: string | null; studentId: string; subjectId: string;
      previousMarks: number | null; revisedMarks: number; reason: string; status: ResultCorrectionStatus;
      resultVersion: number; createdAt: Date; approvedAt: Date | null;
      stName: string; stPin: string | null;
      reqId: string; reqName: string;
      appId: string | null; appName: string | null;
    }>(
      `SELECT rc."id", rc."evaluation_record_id" AS "evaluationRecordId", rc."student_id" AS "studentId",
              rc."subject_id" AS "subjectId", rc."previous_marks" AS "previousMarks", rc."revised_marks" AS "revisedMarks",
              rc."reason", rc."status", rc."result_version" AS "resultVersion", rc."created_at" AS "createdAt",
              rc."approved_at" AS "approvedAt",
              st."name" AS "stName", st."pin" AS "stPin",
              req."id" AS "reqId", req."name" AS "reqName",
              app."id" AS "appId", app."name" AS "appName"
       FROM "result_corrections" rc
       JOIN "User" st ON st."id" = rc."student_id"
       JOIN "User" req ON req."id" = rc."requested_by_id"
       LEFT JOIN "User" app ON app."id" = rc."approved_by_id"
       ${filterSql}
       ORDER BY rc."created_at" DESC
       LIMIT 100`,
      params
    );
    return rows.map(r => ({
      id: r.id,
      evaluationRecordId: r.evaluationRecordId,
      studentId: r.studentId,
      subjectId: r.subjectId,
      previousMarks: r.previousMarks,
      revisedMarks: r.revisedMarks,
      reason: r.reason,
      status: r.status,
      resultVersion: r.resultVersion,
      createdAt: r.createdAt,
      approvedAt: r.approvedAt,
      student: { id: r.studentId, name: r.stName, pin: r.stPin },
      requestedBy: { id: r.reqId, name: r.reqName },
      approvedBy: r.appId ? { id: r.appId, name: r.appName! } : null
    }));
  }

  @Post('results/corrections')
  async requestCorrection(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL')) throw new ForbiddenException();
    const data = input(z.object({
      evaluationRecordId: identifier,
      revisedMarks: z.number().min(0).max(1000),
      reason: z.string().trim().min(3).max(2000)
    }), body);
    const rec = await this.db.queryOne<{
      id: string; studentId: string; sectionId: string | null; subjectId: string; obtainedMarks: number | null; maxMarks: number;
    }>(
      `SELECT "id", "student_id" AS "studentId", "section_id" AS "sectionId", "subject_id" AS "subjectId",
              "obtained_marks" AS "obtainedMarks", "max_marks" AS "maxMarks"
       FROM "evaluation_records" WHERE "id" = $1`,
      [data.evaluationRecordId]
    );
    if (!rec || !rec.sectionId) throw new NotFoundException('Evaluation record not found');
    await this.scopeService.assertSubjectFacultyGradingAuthority(actor, rec.sectionId, rec.subjectId);
    if (data.revisedMarks > rec.maxMarks) throw new BadRequestException(`Revised marks cannot exceed ${rec.maxMarks}`);

    const correction = await this.db.queryOne<{ id: string }>(
      `INSERT INTO "result_corrections" (
         "id", "evaluation_record_id", "student_id", "subject_id", "previous_marks", "revised_marks",
         "reason", "requested_by_id", "status"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING_APPROVAL'::"CorrectionStatus")
       RETURNING "id", "evaluation_record_id" AS "evaluationRecordId", "student_id" AS "studentId", "subject_id" AS "subjectId",
                 "previous_marks" AS "previousMarks", "revised_marks" AS "revisedMarks", "reason", "status", "created_at" AS "createdAt"`,
      [randomUUID(), rec.id, rec.studentId, rec.subjectId, rec.obtainedMarks, data.revisedMarks, data.reason, actor.id]
    );
    if (correction) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'REQUEST_RESULT_CORRECTION', $3)`,
        [randomUUID(), actor.id, correction.id]
      );
    }
    return correction;
  }

  @Post('results/corrections/:id/approve')
  async approveCorrection(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL')) throw new ForbiddenException('Only HOD or institutional leadership can approve published result corrections');
    const corrId = input(identifier, id);
    const { approve } = input(z.object({ approve: z.boolean().default(true) }), body ?? {});

    const correction = await this.db.queryOne<{
      id: string; studentId: string; status: ResultCorrectionStatus; previousMarks: number | null; revisedMarks: number; reason: string;
      studentDepartmentId: string | null;
      recId: string | null; recSectionId: string | null; recSubjectId: string | null; recPeriodId: string | null; recStudentId: string | null;
    }>(
      `SELECT rc."id", rc."student_id" AS "studentId", rc."status", rc."previous_marks" AS "previousMarks",
              rc."revised_marks" AS "revisedMarks", rc."reason",
              u."departmentId" AS "studentDepartmentId",
              er."id" AS "recId", er."section_id" AS "recSectionId", er."subject_id" AS "recSubjectId",
              er."evaluation_period_id" AS "recPeriodId", er."student_id" AS "recStudentId"
       FROM "result_corrections" rc
       JOIN "User" u ON u."id" = rc."student_id"
       LEFT JOIN "evaluation_records" er ON er."id" = rc."evaluation_record_id"
       WHERE rc."id" = $1`,
      [corrId]
    );
    if (!correction) throw new NotFoundException('Correction request not found');
    if (has(actor, 'HOD') && !institution(actor) && correction.studentDepartmentId !== actor.departmentId) {
      throw new ForbiddenException();
    }
    if (correction.status !== 'PENDING_APPROVAL') throw new ConflictException('Correction already processed');

    if (!approve) {
      return this.db.queryOne(
        `UPDATE "result_corrections"
         SET "status" = 'REJECTED'::"CorrectionStatus", "approved_by_id" = $2, "approved_at" = NOW()
         WHERE "id" = $1
         RETURNING "id", "status", "approved_by_id" AS "approvedById", "approved_at" AS "approvedAt"`,
        [corrId, actor.id]
      );
    }

    return this.db.transaction(async tx => {
      if (correction.recId) {
        await tx.execute(
          `UPDATE "evaluation_records"
           SET "obtained_marks" = $2, "exempted" = FALSE, "is_draft" = FALSE, "published_at" = NOW(), "updated_at" = NOW()
           WHERE "id" = $1`,
          [correction.recId, correction.revisedMarks]
        );
      }

      if (correction.recSectionId && correction.recSubjectId && correction.recPeriodId && correction.recStudentId) {
        const scheme = await this.resolveSchemeForSubject(correction.recSectionId, correction.recSubjectId, correction.recPeriodId, undefined, tx);
        const allRecs = await tx.queryAll<{
          categoryId: string; maxMarks: number; obtainedMarks: number | null; exempted: boolean; isDraft: boolean;
        }>(
          `SELECT "category_id" AS "categoryId", "max_marks" AS "maxMarks", "obtained_marks" AS "obtainedMarks", "exempted", "is_draft" AS "isDraft"
           FROM "evaluation_records"
           WHERE "student_id" = $1 AND "subject_id" = $2 AND "evaluation_period_id" = $3`,
          [correction.recStudentId, correction.recSubjectId, correction.recPeriodId]
        );
        const calc = calculateSubjectEvaluation(
          scheme.components.map(c => ({
            categoryId: c.categoryId, categoryCode: c.category.code, categoryName: c.category.name,
            weight: c.weight, maxMarks: c.maxMarks, required: c.required
          })),
          allRecs.map(r => ({
            categoryId: r.categoryId, maxMarks: r.maxMarks, obtainedMarks: r.obtainedMarks, exempted: r.exempted, published: !r.isDraft
          })),
          true
        );

        const nextStatus: ResultStatus = calc.status === 'FINALIZED' ? 'PUBLISHED' : calc.status;
        await tx.execute(
          `UPDATE "student_subject_marks" SET
             "max_marks" = $4, "obtained_marks" = $5, "percentage" = $6, "component_breakdown" = $7::jsonb,
             "status" = $8::"ResultStatus", "updated_at" = NOW()
           WHERE "student_id" = $1 AND "subject_id" = $2 AND "evaluation_period_id" = $3`,
          [correction.recStudentId, correction.recSubjectId, correction.recPeriodId, calc.maxMarks, calc.obtainedMarks, calc.percentage, JSON.stringify(calc.breakdown), nextStatus]
        );

        const studentMarks = await tx.queryAll<{
          subjectId: string; obtainedMarks: number; maxMarks: number; percentage: number; status: ResultStatus;
        }>(
          `SELECT "subject_id" AS "subjectId", "obtained_marks" AS "obtainedMarks", "max_marks" AS "maxMarks", "percentage", "status"
           FROM "student_subject_marks"
           WHERE "student_id" = $1 AND "section_id" = $2 AND "evaluation_period_id" = $3`,
          [correction.recStudentId, correction.recSectionId, correction.recPeriodId]
        );
        const totalMax = round2(studentMarks.reduce((s, m) => s + m.maxMarks, 0));
        const totalObtained = round2(studentMarks.reduce((s, m) => s + m.obtainedMarks, 0));
        const pct = totalMax > 0 ? round2((totalObtained / totalMax) * 100) : 0;

        const existingRes = await tx.queryOne<{ id: string; resultVersion: number }>(
          `SELECT "id", "result_version" AS "resultVersion" FROM "student_academic_results"
           WHERE "student_id" = $1 AND "section_id" = $2 AND "evaluation_period_id" = $3`,
          [correction.recStudentId, correction.recSectionId, correction.recPeriodId]
        );
        if (existingRes) {
          const snapshot = { subjects: studentMarks.map(m => ({ subjectId: m.subjectId, obtainedMarks: m.obtainedMarks, maxMarks: m.maxMarks, percentage: m.percentage, status: m.status })) };
          await tx.execute(
            `UPDATE "student_academic_results" SET
               "total_max_marks" = $2, "total_obtained_marks" = $3, "percentage" = $4,
               "result_version" = $5, "snapshot" = $6::jsonb, "updated_at" = NOW()
             WHERE "id" = $1`,
            [existingRes.id, totalMax, totalObtained, pct, existingRes.resultVersion + 1, JSON.stringify(snapshot)]
          );
        }
      }

      const updated = await tx.queryOne(
        `UPDATE "result_corrections"
         SET "status" = 'APPROVED'::"CorrectionStatus", "approved_by_id" = $2, "approved_at" = NOW()
         WHERE "id" = $1
         RETURNING "id", "status", "approved_by_id" AS "approvedById", "approved_at" AS "approvedAt",
                   "previous_marks" AS "previousMarks", "revised_marks" AS "revisedMarks", "reason"`,
        [corrId, actor.id]
      );

      await tx.execute(
        `INSERT INTO "notifications" ("id", "user_id", "kind", "title", "message", "link")
         VALUES ($1, $2, 'RESULT_CORRECTED', 'Academic evaluation corrected', $3, '/rankings')`,
        [randomUUID(), correction.studentId, `Approved correction applied (${correction.previousMarks ?? '—'} -> ${correction.revisedMarks}): ${correction.reason}`]
      );
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'APPROVE_RESULT_CORRECTION', $3)`,
        [randomUUID(), actor.id, corrId]
      );
      return updated;
    });
  }

  @Post('rankings/calculate')
  async calculateRankings(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER')) throw new ForbiddenException();
    const data = input(z.object({
      evaluationPeriodId: identifier,
      scopeType: z.enum(RANK_SCOPE_TYPES).optional(),
      scopeId: identifier.optional(),
      sectionId: identifier.optional(),
      branchId: identifier.optional(),
      departmentId: identifier.optional(),
      subjectId: identifier.optional(),
      name: z.string().trim().min(2).max(120).optional().default('Official Competition Ranking')
    }), body);

    const effectiveSectionId = data.sectionId ?? (data.scopeType === 'SECTION' || data.scopeType === 'CLASS' ? data.scopeId : undefined);
    const effectiveBranchId = data.branchId ?? (data.scopeType === 'BRANCH' ? data.scopeId : undefined);
    const effectiveDepartmentId = data.departmentId ?? (data.scopeType === 'DEPARTMENT' ? data.scopeId : undefined);

    const config = await this.db.queryOne<{ id: string; method: 'COMPETITION' | 'DENSE'; requireComparableScheme: boolean }>(
      `SELECT "id", "method", "require_comparable_scheme" AS "requireComparableScheme"
       FROM "ranking_configurations" WHERE "active" = TRUE ORDER BY "created_at" ASC LIMIT 1`
    );
    const method = config?.method ?? 'COMPETITION';
    const requireComparable = config?.requireComparableScheme ?? true;

    const resParams: unknown[] = [data.evaluationPeriodId];
    const resClauses: string[] = [`r."evaluation_period_id" = $1`];
    if (effectiveSectionId) resClauses.push(`r."section_id" = $${resParams.push(effectiveSectionId)}`);
    if (effectiveBranchId) resClauses.push(`s."branchId" = $${resParams.push(effectiveBranchId)}`);
    if (effectiveDepartmentId) resClauses.push(`b."departmentId" = $${resParams.push(effectiveDepartmentId)}`);

    const [results] = await Promise.all([
      this.db.queryAll<{
        id: string; studentId: string; sectionId: string; academicYearId: string | null; semesterId: string | null;
        schemeId: string | null; totalMaxMarks: number; totalObtainedMarks: number; percentage: number;
        resultStatus: ResultStatus; resultVersion: number;
        secSemester: string; branchId: string; departmentId: string;
      }>(
        `SELECT r."id", r."student_id" AS "studentId", r."section_id" AS "sectionId",
                r."academic_year_id" AS "academicYearId", r."semester_id" AS "semesterId",
                r."scheme_id" AS "schemeId", r."total_max_marks" AS "totalMaxMarks",
                r."total_obtained_marks" AS "totalObtainedMarks", r."percentage",
                r."result_status" AS "resultStatus", r."result_version" AS "resultVersion",
                s."semester" AS "secSemester", s."branchId", b."departmentId"
         FROM "student_academic_results" r
         JOIN "AcademicSection" s ON s."id" = r."section_id"
         JOIN "Branch" b ON b."id" = s."branchId"
         WHERE ${resClauses.join(' AND ')}`,
        resParams
      ),
      this.db.queryAll(
        `SELECT "student_id", "percentage", RANK() OVER (PARTITION BY "section_id" ORDER BY "percentage" DESC, "total_obtained_marks" DESC)::int AS "window_rank"
         FROM "student_academic_results"
         WHERE "evaluation_period_id" = $1 AND "result_status" IN ('PUBLISHED'::"ResultStatus", 'FINALIZED'::"ResultStatus")`,
        [data.evaluationPeriodId]
      )
    ]);

    const rankingName = data.name ?? 'Official Competition Ranking';
    const period = await this.db.queryOne<{
      id: string; evaluationPeriodId: string; configurationId: string | null; name: string; calculatedAt: Date;
    }>(
      `INSERT INTO "ranking_periods" ("id", "evaluation_period_id", "configuration_id", "name", "calculated_at")
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT ("evaluation_period_id", "name")
       DO UPDATE SET "calculated_at" = NOW()
       RETURNING "id", "evaluation_period_id" AS "evaluationPeriodId", "configuration_id" AS "configurationId",
                 "name", "calculated_at" AS "calculatedAt"`,
      [randomUUID(), data.evaluationPeriodId, config?.id ?? null, rankingName]
    );
    if (!period) throw new ConflictException('Unable to save ranking period');

    type SnapshotInsertRow = {
      rankingPeriodId: string; evaluationPeriodId: string; studentId: string;
      scopeType: RankScopeType; scopeId: string; subjectId: string | null;
      sectionId: string | null; branchId: string | null; departmentId: string | null;
      semesterId: string | null; academicYearId: string | null;
      obtainedMarks: number; maxMarks: number; percentage: number; rank: number | null;
      resultStatus: ResultStatus; resultVersion: number; calculatedAt: Date;
    };

    const cohortsToWrite: { scopeType: RankScopeType; scopeId: string; comparable: boolean; rows: SnapshotInsertRow[] }[] = [];
    const buildCohort = (scopeType: RankScopeType, scopeId: string, items: typeof results) => {
      const { comparable, entries } = calculateCohortRankings(
        items.map(r => ({
          studentId: r.studentId,
          obtainedMarks: r.totalObtainedMarks,
          maxMarks: r.totalMaxMarks,
          percentage: r.percentage,
          schemeId: r.schemeId,
          status: r.resultStatus
        })),
        method,
        requireComparable
      );
      const itemMap = new Map(items.map(r => [r.studentId, r]));
      const calculatedAt = new Date();
      const rows: SnapshotInsertRow[] = entries.map(entry => {
        const src = itemMap.get(entry.studentId)!;
        return {
          rankingPeriodId: period.id,
          evaluationPeriodId: data.evaluationPeriodId,
          studentId: entry.studentId,
          scopeType,
          scopeId,
          subjectId: null,
          sectionId: src.sectionId,
          branchId: src.branchId,
          departmentId: src.departmentId,
          semesterId: src.semesterId,
          academicYearId: src.academicYearId,
          obtainedMarks: entry.obtainedMarks,
          maxMarks: entry.maxMarks,
          percentage: entry.percentage,
          rank: comparable ? entry.rank : null,
          resultStatus: entry.resultStatus,
          resultVersion: src.resultVersion,
          calculatedAt
        };
      });
      cohortsToWrite.push({ scopeType, scopeId, comparable, rows });
      return { scopeType, scopeId, comparable, count: entries.length };
    };

    const summary: { scopeType: RankScopeType; scopeId: string; comparable: boolean; count: number }[] = [];
    const bySection = new Map<string, typeof results>();
    const classGroups = new Map<string, typeof results>();
    const byBranch = new Map<string, typeof results>();
    const byDept = new Map<string, typeof results>();
    for (const r of results) {
      bySection.set(r.sectionId, [...(bySection.get(r.sectionId) ?? []), r]);
      const classKey = `${r.branchId}:${r.semesterId ?? r.secSemester}`;
      classGroups.set(classKey, [...(classGroups.get(classKey) ?? []), r]);
      byBranch.set(r.branchId, [...(byBranch.get(r.branchId) ?? []), r]);
      byDept.set(r.departmentId, [...(byDept.get(r.departmentId) ?? []), r]);
    }
    for (const [secId, items] of bySection) summary.push(buildCohort('SECTION', secId, items));
    for (const [classKey, items] of classGroups) summary.push(buildCohort('CLASS', classKey, items));
    for (const [branchId, items] of byBranch) summary.push(buildCohort('BRANCH', branchId, items));
    for (const [deptId, items] of byDept) summary.push(buildCohort('DEPARTMENT', deptId, items));

    if (data.subjectId) {
      const subMarks = await this.db.queryAll<{
        studentId: string; sectionId: string; schemeId: string;
        obtainedMarks: number; maxMarks: number; percentage: number; status: ResultStatus;
        branchId: string; departmentId: string;
      }>(
        `SELECT sm."student_id" AS "studentId", sm."section_id" AS "sectionId", sm."scheme_id" AS "schemeId",
                sm."obtained_marks" AS "obtainedMarks", sm."max_marks" AS "maxMarks", sm."percentage", sm."status",
                s."branchId", b."departmentId"
         FROM "student_subject_marks" sm
         JOIN "AcademicSection" s ON s."id" = sm."section_id"
         JOIN "Branch" b ON b."id" = s."branchId"
         WHERE sm."subject_id" = $1 AND sm."evaluation_period_id" = $2`,
        [data.subjectId, data.evaluationPeriodId]
      );
      const { comparable, entries } = calculateCohortRankings(
        subMarks.map(m => ({ studentId: m.studentId, obtainedMarks: m.obtainedMarks, maxMarks: m.maxMarks, percentage: m.percentage, schemeId: m.schemeId, status: m.status })),
        method,
        requireComparable
      );
      const subMap = new Map(subMarks.map(m => [m.studentId, m]));
      const calculatedAt = new Date();
      cohortsToWrite.push({
        scopeType: 'SUBJECT',
        scopeId: data.subjectId,
        comparable,
        rows: entries.map(entry => {
          const src = subMap.get(entry.studentId)!;
          return {
            rankingPeriodId: period.id,
            evaluationPeriodId: data.evaluationPeriodId,
            studentId: entry.studentId,
            scopeType: 'SUBJECT',
            scopeId: data.subjectId!,
            subjectId: data.subjectId!,
            sectionId: src.sectionId,
            branchId: src.branchId,
            departmentId: src.departmentId,
            semesterId: null,
            academicYearId: null,
            obtainedMarks: entry.obtainedMarks,
            maxMarks: entry.maxMarks,
            percentage: entry.percentage,
            rank: comparable ? entry.rank : null,
            resultStatus: entry.resultStatus,
            resultVersion: 1,
            calculatedAt
          };
        })
      });
    }

    const allSnapshotRows = cohortsToWrite.flatMap(c => c.rows);
    await this.db.transaction(async tx => {
      if (cohortsToWrite.length) {
        const keys = cohortsToWrite.map(c => `${c.scopeType}:${c.scopeId}`);
        await tx.execute(
          `DELETE FROM "student_rank_snapshots"
           WHERE "ranking_period_id" = $1 AND ("scope_type"::text || ':' || "scope_id") = ANY($2::text[])`,
          [period.id, keys]
        );
      }
      for (const r of allSnapshotRows) {
        await tx.execute(
          `INSERT INTO "student_rank_snapshots" (
             "id", "ranking_period_id", "evaluation_period_id", "student_id", "scope_type", "scope_id",
             "subject_id", "section_id", "branch_id", "department_id", "semester_id", "academic_year_id",
             "obtained_marks", "max_marks", "percentage", "rank", "result_status", "result_version", "calculated_at"
           ) VALUES (
             $1, $2, $3, $4, $5::"RankScopeType", $6, $7, $8, $9, $10, $11, $12,
             $13, $14, $15, $16, $17::"ResultStatus", $18, $19
           )`,
          [
            randomUUID(), r.rankingPeriodId, r.evaluationPeriodId, r.studentId, r.scopeType, r.scopeId,
            r.subjectId, r.sectionId, r.branchId, r.departmentId, r.semesterId, r.academicYearId,
            r.obtainedMarks, r.maxMarks, r.percentage, r.rank, r.resultStatus, r.resultVersion, r.calculatedAt
          ]
        );
      }
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CALCULATE_RANKINGS', $3)`,
        [randomUUID(), actor.id, period.id]
      );
    });

    const requestedScope = data.scopeType ?? 'SECTION';
    const snapParams: unknown[] = [period.id, requestedScope];
    const scopeIdFilter = data.scopeId ? `AND "scope_id" = $${snapParams.push(data.scopeId)}` : '';
    const requestedSnapshots = await this.db.queryAll(
      `SELECT "id", "ranking_period_id" AS "rankingPeriodId", "evaluation_period_id" AS "evaluationPeriodId",
              "student_id" AS "studentId", "scope_type" AS "scopeType", "scope_id" AS "scopeId",
              "obtained_marks" AS "obtainedMarks", "max_marks" AS "maxMarks", "percentage", "rank",
              "result_status" AS "resultStatus", "result_version" AS "resultVersion", "calculated_at" AS "calculatedAt"
       FROM "student_rank_snapshots"
       WHERE "ranking_period_id" = $1 AND "scope_type" = $2::"RankScopeType" ${scopeIdFilter}
       ORDER BY "rank" ASC NULLS LAST, "percentage" DESC`,
      snapParams
    );
    const cohortMatch = summary.find(c => c.scopeType === requestedScope && (!data.scopeId || c.scopeId === data.scopeId)) ?? summary[0];
    return {
      comparable: cohortMatch ? cohortMatch.comparable : true,
      snapshots: requestedSnapshots,
      rankingPeriod: period,
      cohorts: summary
    };
  }

  private async fetchScopedRankings(
    actor: ReturnType<typeof userFrom>,
    scopeType: RankScopeType,
    scopeId: string,
    evaluationPeriodId?: string
  ) {
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER')) {
      throw new ForbiddenException('Detailed academic ranking registers are restricted to authorized academic staff');
    }
    const params: unknown[] = [scopeType, scopeId];
    const clauses: string[] = [`srs."scope_type" = $1::"RankScopeType"`, `srs."scope_id" = $2`];
    if (evaluationPeriodId) clauses.push(`srs."evaluation_period_id" = $${params.push(input(identifier, evaluationPeriodId))}`);
    if (has(actor, 'HOD') && !institution(actor) && actor.departmentId) {
      clauses.push(`srs."department_id" = $${params.push(actor.departmentId)}`);
    }

    const rows = await this.db.queryAll<{
      id: string; rankingPeriodId: string; evaluationPeriodId: string; studentId: string;
      scopeType: RankScopeType; scopeId: string; obtainedMarks: number; maxMarks: number;
      percentage: number; rank: number | null; resultStatus: ResultStatus; calculatedAt: Date;
      stName: string; stPin: string | null;
      secId: string | null; secName: string | null; secSem: string | null;
      brId: string | null; brName: string | null;
      depId: string | null; depCode: string | null; depName: string | null;
      epName: string | null;
    }>(
      `SELECT srs."id", srs."ranking_period_id" AS "rankingPeriodId", srs."evaluation_period_id" AS "evaluationPeriodId",
              srs."student_id" AS "studentId", srs."scope_type" AS "scopeType", srs."scope_id" AS "scopeId",
              srs."obtained_marks" AS "obtainedMarks", srs."max_marks" AS "maxMarks", srs."percentage",
              srs."rank", srs."result_status" AS "resultStatus", srs."calculated_at" AS "calculatedAt",
              u."name" AS "stName", u."pin" AS "stPin",
              sec."id" AS "secId", sec."name" AS "secName", sec."semester" AS "secSem",
              br."id" AS "brId", br."name" AS "brName",
              dep."id" AS "depId", dep."code" AS "depCode", dep."name" AS "depName",
              ep."name" AS "epName"
       FROM "student_rank_snapshots" srs
       JOIN "User" u ON u."id" = srs."student_id"
       LEFT JOIN "AcademicSection" sec ON sec."id" = srs."section_id"
       LEFT JOIN "Branch" br ON br."id" = srs."branch_id"
       LEFT JOIN "Department" dep ON dep."id" = srs."department_id"
       LEFT JOIN "evaluation_periods" ep ON ep."id" = srs."evaluation_period_id"
       WHERE ${clauses.join(' AND ')}
       ORDER BY srs."rank" ASC NULLS LAST, srs."percentage" DESC, u."pin" ASC`,
      params
    );
    return rows.map(r => ({
      id: r.id,
      rankingPeriodId: r.rankingPeriodId,
      evaluationPeriodId: r.evaluationPeriodId,
      studentId: r.studentId,
      scopeType: r.scopeType,
      scopeId: r.scopeId,
      obtainedMarks: r.obtainedMarks,
      maxMarks: r.maxMarks,
      percentage: r.percentage,
      rank: r.rank,
      resultStatus: r.resultStatus,
      calculatedAt: r.calculatedAt,
      student: { id: r.studentId, name: r.stName, pin: r.stPin },
      section: r.secId ? { id: r.secId, name: r.secName!, semester: r.secSem! } : null,
      branch: r.brId ? { id: r.brId, name: r.brName! } : null,
      department: r.depId ? { id: r.depId, code: r.depCode!, name: r.depName! } : null,
      evaluationPeriod: r.epName ? { id: r.evaluationPeriodId, name: r.epName } : null
    }));
  }

  @Get('rankings/section/:id')
  sectionRankings(@Req() req: AuthRequest, @Param('id') id: string, @Query('evaluationPeriodId') evaluationPeriodId?: string) {
    return this.fetchScopedRankings(userFrom(req), 'SECTION', input(identifier, id), evaluationPeriodId);
  }

  @Get('rankings/class/:id')
  classRankings(@Req() req: AuthRequest, @Param('id') id: string, @Query('evaluationPeriodId') evaluationPeriodId?: string) {
    return this.fetchScopedRankings(userFrom(req), 'CLASS', id, evaluationPeriodId);
  }

  @Get('rankings/branch/:id')
  branchRankings(@Req() req: AuthRequest, @Param('id') id: string, @Query('evaluationPeriodId') evaluationPeriodId?: string) {
    return this.fetchScopedRankings(userFrom(req), 'BRANCH', input(identifier, id), evaluationPeriodId);
  }

  @Get('rankings/department/:id')
  departmentRankings(@Req() req: AuthRequest, @Param('id') id: string, @Query('evaluationPeriodId') evaluationPeriodId?: string) {
    return this.fetchScopedRankings(userFrom(req), 'DEPARTMENT', input(identifier, id), evaluationPeriodId);
  }

  @Get('rankings/register')
  async rankingRegister(
    @Req() req: AuthRequest,
    @Query('scopeType') scopeType: RankScopeType = 'SECTION',
    @Query('scopeId') scopeId?: string,
    @Query('evaluationPeriodId') evaluationPeriodId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
    @Query('sectionId') sectionId?: string
  ) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER')) throw new ForbiddenException();

    const params: unknown[] = [scopeType];
    const clauses: string[] = [`srs."scope_type" = $1::"RankScopeType"`];
    if (scopeId) clauses.push(`srs."scope_id" = $${params.push(scopeId)}`);
    if (evaluationPeriodId) clauses.push(`srs."evaluation_period_id" = $${params.push(input(identifier, evaluationPeriodId))}`);
    if (departmentId) clauses.push(`srs."department_id" = $${params.push(input(identifier, departmentId))}`);
    if (branchId) clauses.push(`srs."branch_id" = $${params.push(input(identifier, branchId))}`);
    if (sectionId) clauses.push(`srs."section_id" = $${params.push(input(identifier, sectionId))}`);
    if (has(actor, 'HOD') && !institution(actor) && actor.departmentId) {
      clauses.push(`srs."department_id" = $${params.push(actor.departmentId)}`);
    }

    const rows = await this.db.queryAll<{
      id: string; rankingPeriodId: string; evaluationPeriodId: string; studentId: string;
      scopeType: RankScopeType; scopeId: string; obtainedMarks: number; maxMarks: number;
      percentage: number; rank: number | null; resultStatus: ResultStatus; calculatedAt: Date;
      stName: string; stPin: string | null;
      secId: string | null; secName: string | null; secSem: string | null;
      brId: string | null; brName: string | null;
      depId: string | null; depCode: string | null; depName: string | null;
      epName: string | null;
    }>(
      `SELECT srs."id", srs."ranking_period_id" AS "rankingPeriodId", srs."evaluation_period_id" AS "evaluationPeriodId",
              srs."student_id" AS "studentId", srs."scope_type" AS "scopeType", srs."scope_id" AS "scopeId",
              srs."obtained_marks" AS "obtainedMarks", srs."max_marks" AS "maxMarks", srs."percentage",
              srs."rank", srs."result_status" AS "resultStatus", srs."calculated_at" AS "calculatedAt",
              u."name" AS "stName", u."pin" AS "stPin",
              sec."id" AS "secId", sec."name" AS "secName", sec."semester" AS "secSem",
              br."id" AS "brId", br."name" AS "brName",
              dep."id" AS "depId", dep."code" AS "depCode", dep."name" AS "depName",
              ep."name" AS "epName"
       FROM "student_rank_snapshots" srs
       JOIN "User" u ON u."id" = srs."student_id"
       LEFT JOIN "AcademicSection" sec ON sec."id" = srs."section_id"
       LEFT JOIN "Branch" br ON br."id" = srs."branch_id"
       LEFT JOIN "Department" dep ON dep."id" = srs."department_id"
       LEFT JOIN "evaluation_periods" ep ON ep."id" = srs."evaluation_period_id"
       WHERE ${clauses.join(' AND ')}
       ORDER BY srs."rank" ASC NULLS LAST, srs."percentage" DESC`,
      params
    );
    return rows.map(r => ({
      id: r.id,
      rankingPeriodId: r.rankingPeriodId,
      evaluationPeriodId: r.evaluationPeriodId,
      studentId: r.studentId,
      scopeType: r.scopeType,
      scopeId: r.scopeId,
      obtainedMarks: r.obtainedMarks,
      maxMarks: r.maxMarks,
      percentage: r.percentage,
      rank: r.rank,
      resultStatus: r.resultStatus,
      calculatedAt: r.calculatedAt,
      student: { id: r.studentId, name: r.stName, pin: r.stPin },
      section: r.secId ? { id: r.secId, name: r.secName!, semester: r.secSem! } : null,
      branch: r.brId ? { id: r.brId, name: r.brName! } : null,
      department: r.depId ? { id: r.depId, code: r.depCode!, name: r.depName! } : null,
      evaluationPeriod: r.epName ? { id: r.evaluationPeriodId, name: r.epName } : null
    }));
  }

  @Get('students/me/results')
  async myResults(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const [subjectMarks, academicResults, physicalSubmissions, submissions, practicals, certificates] = await Promise.all([
      this.db.queryAll<{
        id: string; subjectId: string; evaluationPeriodId: string; maxMarks: number; obtainedMarks: number;
        percentage: number; status: ResultStatus; publishedAt: Date | null;
        subCode: string; subName: string; epName: string;
      }>(
        `SELECT sm."id", sm."subject_id" AS "subjectId", sm."evaluation_period_id" AS "evaluationPeriodId",
                sm."max_marks" AS "maxMarks", sm."obtained_marks" AS "obtainedMarks", sm."percentage",
                sm."status", sm."published_at" AS "publishedAt",
                sub."code" AS "subCode", sub."name" AS "subName", ep."name" AS "epName"
         FROM "student_subject_marks" sm
         JOIN "subjects" sub ON sub."id" = sm."subject_id"
         JOIN "evaluation_periods" ep ON ep."id" = sm."evaluation_period_id"
         WHERE sm."student_id" = $1 AND sm."status" = 'PUBLISHED'::"ResultStatus"
         ORDER BY sm."published_at" DESC`,
        [actor.id]
      ),
      this.db.queryAll<{
        id: string; evaluationPeriodId: string; totalMaxMarks: number; totalObtainedMarks: number;
        percentage: number; resultStatus: ResultStatus; updatedAt: Date; publishedAt: Date | null;
        epName: string; secName: string; secSem: string;
      }>(
        `SELECT r."id", r."evaluation_period_id" AS "evaluationPeriodId", r."total_max_marks" AS "totalMaxMarks",
                r."total_obtained_marks" AS "totalObtainedMarks", r."percentage", r."result_status" AS "resultStatus",
                r."updated_at" AS "updatedAt", r."published_at" AS "publishedAt",
                ep."name" AS "epName", sec."name" AS "secName", sec."semester" AS "secSem"
         FROM "student_academic_results" r
         JOIN "evaluation_periods" ep ON ep."id" = r."evaluation_period_id"
         JOIN "AcademicSection" sec ON sec."id" = r."section_id"
         WHERE r."student_id" = $1
         ORDER BY r."updated_at" DESC`,
        [actor.id]
      ),
      this.db.queryAll<{
        id: string; academicDate: string; submissionStatus: NotebookSubmissionStatus;
        remarks: string | null; correctionsRequired: string | null;
        subCode: string | null; subName: string | null; cTitle: string; facName: string | null;
      }>(
        `SELECT pns."id", pns."academic_date" AS "academicDate", pns."submission_status" AS "submissionStatus",
                pns."remarks", pns."corrections_required" AS "correctionsRequired",
                sub."code" AS "subCode", sub."name" AS "subName", c."title" AS "cTitle", u."name" AS "facName"
         FROM "physical_notes_submissions" pns
         JOIN "Course" c ON c."id" = pns."course_id"
         LEFT JOIN "subjects" sub ON sub."id" = pns."subject_id"
         LEFT JOIN "User" u ON u."id" = pns."faculty_id"
         WHERE pns."student_id" = $1
         ORDER BY pns."academic_date" DESC
         LIMIT 30`,
        [actor.id]
      ),
      this.db.queryAll<{
        id: string; score: number | null; feedback: string | null; submittedAt: Date;
        aTitle: string; aMaxMarks: number; cTitle: string;
      }>(
        `SELECT s."id", s."score", s."feedback", s."submittedAt",
                a."title" AS "aTitle", a."max_marks" AS "aMaxMarks", c."title" AS "cTitle"
         FROM "Submission" s
         JOIN "Assignment" a ON a."id" = s."assignmentId"
         JOIN "Course" c ON c."id" = a."courseId"
         WHERE s."userId" = $1
         ORDER BY s."submittedAt" DESC`,
        [actor.id]
      ),
      this.db.queryAll<{
        id: string; topic: string; date: string; marks: number | null; maxMarks: number; verifiedAt: Date | null;
        subCode: string | null; subName: string | null; cTitle: string;
      }>(
        `SELECT pr."id", pr."topic", pr."date", pr."marks", pr."max_marks" AS "maxMarks", pr."verifiedAt",
                sub."code" AS "subCode", sub."name" AS "subName", c."title" AS "cTitle"
         FROM "PracticalRecord" pr
         JOIN "Course" c ON c."id" = pr."courseId"
         LEFT JOIN "subjects" sub ON sub."id" = pr."subject_id"
         WHERE pr."studentId" = $1
         ORDER BY pr."date" DESC`,
        [actor.id]
      ),
      this.db.queryAll<{
        id: string; certificateNumber: string; status: string; issuedAt: Date; cTitle: string; cSubjectCode: string;
      }>(
        `SELECT cc."id", cc."certificate_number" AS "certificateNumber", cc."status", cc."issued_at" AS "issuedAt",
                c."title" AS "cTitle", c."subjectCode" AS "cSubjectCode"
         FROM "course_certificates" cc JOIN "Course" c ON c."id" = cc."course_id"
         WHERE cc."student_id" = $1
         ORDER BY cc."issued_at" DESC`,
        [actor.id]
      )
    ]);

    return {
      subjectMarks: subjectMarks.map(sm => ({
        ...sm,
        subject: { id: sm.subjectId, code: sm.subCode, name: sm.subName },
        evaluationPeriod: { id: sm.evaluationPeriodId, name: sm.epName }
      })),
      academicResults: academicResults.map(ar => ({
        ...ar,
        evaluationPeriod: { id: ar.evaluationPeriodId, name: ar.epName },
        section: { name: ar.secName, semester: ar.secSem }
      })),
      physicalSubmissions: physicalSubmissions.map(p => ({
        ...p,
        subject: p.subCode ? { code: p.subCode, name: p.subName! } : null,
        course: { title: p.cTitle },
        faculty: p.facName ? { name: p.facName } : null
      })),
      assignments: submissions.map(s => ({
        ...s,
        assignment: { title: s.aTitle, maxMarks: s.aMaxMarks, course: { title: s.cTitle } }
      })),
      practicals: practicals.map(p => ({
        ...p,
        subject: p.subCode ? { code: p.subCode, name: p.subName! } : null,
        course: { title: p.cTitle }
      })),
      certificates: certificates.map(c => ({
        ...c,
        course: { title: c.cTitle, subjectCode: c.cSubjectCode }
      }))
    };
  }

  @Get('students/me/rankings')
  async myRankings(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const [user, snapshots, achievements] = await Promise.all([
      this.db.queryOne<{ name: string; rankingOptIn: boolean }>(
        `SELECT "name", "rankingOptIn" FROM "User" WHERE "id" = $1`,
        [actor.id]
      ),
      this.db.queryAll<{
        id: string; evaluationPeriodId: string; scopeType: RankScopeType; obtainedMarks: number; maxMarks: number;
        percentage: number; rank: number | null; calculatedAt: Date;
        epName: string; secName: string | null; brName: string | null; depName: string | null;
      }>(
        `SELECT srs."id", srs."evaluation_period_id" AS "evaluationPeriodId", srs."scope_type" AS "scopeType",
                srs."obtained_marks" AS "obtainedMarks", srs."max_marks" AS "maxMarks", srs."percentage",
                srs."rank", srs."calculated_at" AS "calculatedAt",
                ep."name" AS "epName", sec."name" AS "secName", br."name" AS "brName", dep."name" AS "depName"
         FROM "student_rank_snapshots" srs
         JOIN "evaluation_periods" ep ON ep."id" = srs."evaluation_period_id"
         LEFT JOIN "AcademicSection" sec ON sec."id" = srs."section_id"
         LEFT JOIN "Branch" br ON br."id" = srs."branch_id"
         LEFT JOIN "Department" dep ON dep."id" = srs."department_id"
         WHERE srs."student_id" = $1 AND srs."result_status" = 'PUBLISHED'::"ResultStatus"
         ORDER BY srs."calculated_at" DESC`,
        [actor.id]
      ),
      this.db.queryAll<{
        id: string; title: string; category: string; points: number; verifiedAt: Date; cTitle: string | null;
      }>(
        `SELECT aa."id", aa."title", aa."category", aa."points", aa."verified_at" AS "verifiedAt", c."title" AS "cTitle"
         FROM "academic_achievements" aa
         LEFT JOIN "Course" c ON c."id" = aa."course_id"
         WHERE aa."student_id" = $1
         ORDER BY aa."verified_at" DESC`,
        [actor.id]
      )
    ]);
    return {
      preferences: user,
      rankings: snapshots.map(s => ({
        ...s,
        evaluationPeriod: { id: s.evaluationPeriodId, name: s.epName },
        section: s.secName ? { name: s.secName } : null,
        branch: s.brName ? { name: s.brName } : null,
        department: s.depName ? { name: s.depName } : null
      })),
      achievements: achievements.map(a => ({
        ...a,
        course: a.cTitle ? { title: a.cTitle } : null
      }))
    };
  }

  @Post('rankings/alias')
  updateAlias() {
    throw new ForbiddenException('Student display names are regulated to your official institutional name and cannot be changed');
  }

  @Get('monitoring/executive')
  async executiveMonitoring(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD')) throw new ForbiddenException();
    const isInst = institution(actor);
    const deptId = isInst ? null : actor.departmentId;
    if (!isInst && !deptId) {
      return {
        totals: {
          departments: 0, branches: 0, sections: 0, registeredStudents: 0,
          assignedClassTeachers: 0, assignedSubjectFaculty: 0, activeCourses: 0,
          physicalNotesTotal: 0, physicalNotesVerified: 0, physicalNotesCompletionPct: 0,
          publishedResults: 0, pendingEvaluations: 0, certificatesIssued: 0
        },
        departments: []
      };
    }

    const params = deptId ? [deptId] : [];
    const deptWhere = deptId ? `WHERE d."id" = $1` : '';
    const branchDeptWhere = deptId ? `WHERE "departmentId" = $1` : '';
    const secDeptWhere = deptId ? `WHERE b."departmentId" = $1` : '';
    const courseDeptAnd = deptId ? `AND "departmentId" = $1` : '';

    const [
      departments,
      branchesList,
      sectionsList,
      studentsCountRow,
      classTeachersCountRow,
      subjectFacultyCountRow,
      activeCoursesCountRow,
      physicalTotals,
      publishedResultsRow,
      pendingEvalRow,
      certificatesRow,
      deptStudentCounts,
      deptResultAggs,
      deptPhysicalCounts
    ] = await Promise.all([
      this.db.queryAll<{ id: string; code: string; name: string }>(
        `SELECT d."id", d."code", d."name" FROM "Department" d ${deptWhere} ORDER BY d."name" ASC`,
        params
      ),
      this.db.queryAll<{ id: string; departmentId: string }>(
        `SELECT "id", "departmentId" FROM "Branch" ${branchDeptWhere}`,
        params
      ),
      this.db.queryAll<{ id: string; branchId: string }>(
        `SELECT s."id", s."branchId" FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" ${secDeptWhere}`,
        params
      ),
      this.db.queryOne<{ count: number }>(
        `SELECT COUNT(*)::int AS "count" FROM "User" WHERE 'STUDENT'::"Role" = ANY("roles") ${deptId ? 'AND "departmentId" = $1' : ''}`,
        params
      ),
      this.db.queryOne<{ count: number }>(
        `SELECT COUNT(*)::int AS "count" FROM "class_teacher_assignments" cta
         JOIN "AcademicSection" s ON s."id" = cta."section_id" JOIN "Branch" b ON b."id" = s."branchId"
         WHERE cta."active" = TRUE ${deptId ? 'AND b."departmentId" = $1' : ''}`,
        params
      ),
      this.db.queryOne<{ count: number }>(
        `SELECT COUNT(*)::int AS "count" FROM "subject_faculty_assignments" sfa
         JOIN "AcademicSection" s ON s."id" = sfa."section_id" JOIN "Branch" b ON b."id" = s."branchId"
         WHERE sfa."active" = TRUE ${deptId ? 'AND b."departmentId" = $1' : ''}`,
        params
      ),
      this.db.queryOne<{ count: number }>(
        `SELECT COUNT(*)::int AS "count" FROM "Course"
         WHERE "status" IN ('PUBLISHED'::"CourseStatus", 'ACTIVE'::"CourseStatus") ${courseDeptAnd}`,
        params
      ),
      this.db.queryAll<{ submissionStatus: NotebookSubmissionStatus; count: number }>(
        `SELECT pns."submission_status" AS "submissionStatus", COUNT(*)::int AS "count"
         FROM "physical_notes_submissions" pns
         LEFT JOIN "AcademicSection" s ON s."id" = pns."section_id"
         LEFT JOIN "Branch" b ON b."id" = s."branchId"
         ${deptId ? 'WHERE b."departmentId" = $1' : ''}
         GROUP BY pns."submission_status"`,
        params
      ),
      this.db.queryOne<{ count: number }>(
        `SELECT COUNT(*)::int AS "count" FROM "student_academic_results" r
         JOIN "AcademicSection" s ON s."id" = r."section_id" JOIN "Branch" b ON b."id" = s."branchId"
         WHERE r."result_status" = 'PUBLISHED'::"ResultStatus" ${deptId ? 'AND b."departmentId" = $1' : ''}`,
        params
      ),
      this.db.queryOne<{ count: number }>(
        `SELECT COUNT(*)::int AS "count" FROM "evaluation_records" er
         LEFT JOIN "AcademicSection" s ON s."id" = er."section_id" LEFT JOIN "Branch" b ON b."id" = s."branchId"
         WHERE er."is_draft" = TRUE ${deptId ? 'AND b."departmentId" = $1' : ''}`,
        params
      ),
      this.db.queryOne<{ count: number }>(
        `SELECT COUNT(*)::int AS "count" FROM "course_certificates" cc
         JOIN "Course" c ON c."id" = cc."course_id"
         ${deptId ? 'WHERE c."departmentId" = $1' : ''}`,
        params
      ),
      this.db.queryAll<{ departmentId: string | null; count: number }>(
        `SELECT "departmentId", COUNT(*)::int AS "count"
         FROM "User" WHERE 'STUDENT'::"Role" = ANY("roles") ${deptId ? 'AND "departmentId" = $1' : ''}
         GROUP BY "departmentId"`,
        params
      ),
      this.db.queryAll<{ departmentId: string; avgPercentage: number | null; count: number }>(
        `SELECT b."departmentId", AVG(r."percentage")::float8 AS "avgPercentage", COUNT(*)::int AS "count"
         FROM "student_academic_results" r
         JOIN "AcademicSection" s ON s."id" = r."section_id"
         JOIN "Branch" b ON b."id" = s."branchId"
         WHERE r."result_status" = 'PUBLISHED'::"ResultStatus"
         GROUP BY b."departmentId"`
      ),
      this.db.queryAll<{ departmentId: string; count: number }>(
        `SELECT b."departmentId", COUNT(*)::int AS "count"
         FROM "physical_notes_submissions" p
         JOIN "AcademicSection" s ON s."id" = p."section_id"
         JOIN "Branch" b ON b."id" = s."branchId"
         WHERE p."submission_status" = 'VERIFIED'::"NotebookSubmissionStatus"
         GROUP BY b."departmentId"`
      )
    ]);

    const branchesByDept = new Map<string, number>();
    const branchDeptMap = new Map<string, string>();
    for (const b of branchesList) {
      branchesByDept.set(b.departmentId, (branchesByDept.get(b.departmentId) ?? 0) + 1);
      branchDeptMap.set(b.id, b.departmentId);
    }
    const sectionsByDept = new Map<string, number>();
    for (const s of sectionsList) {
      const dId = branchDeptMap.get(s.branchId);
      if (dId) sectionsByDept.set(dId, (sectionsByDept.get(dId) ?? 0) + 1);
    }

    const studentsByDept = new Map(deptStudentCounts.filter(r => r.departmentId).map(r => [r.departmentId!, r.count]));
    const resultsByDept = new Map(deptResultAggs.map(r => [r.departmentId, r]));
    const physicalByDept = new Map(deptPhysicalCounts.map(r => [r.departmentId, r.count]));

    const departmentPerformance = departments.map(dept => {
      const deptResults = resultsByDept.get(dept.id);
      return {
        departmentId: dept.id,
        code: dept.code,
        name: dept.name,
        branches: branchesByDept.get(dept.id) ?? 0,
        sections: sectionsByDept.get(dept.id) ?? 0,
        students: studentsByDept.get(dept.id) ?? 0,
        publishedResults: deptResults?.count ?? 0,
        averagePercentage: deptResults?.avgPercentage ? round2(deptResults.avgPercentage) : null,
        verifiedNotebooks: physicalByDept.get(dept.id) ?? 0
      };
    });

    const physicalTotalCount = physicalTotals.reduce((s, p) => s + p.count, 0);
    const physicalVerifiedCount = physicalTotals.find(p => p.submissionStatus === 'VERIFIED')?.count ?? 0;

    return {
      totals: {
        departments: departments.length,
        branches: branchesList.length,
        sections: sectionsList.length,
        registeredStudents: studentsCountRow?.count ?? 0,
        assignedClassTeachers: classTeachersCountRow?.count ?? 0,
        assignedSubjectFaculty: subjectFacultyCountRow?.count ?? 0,
        activeCourses: activeCoursesCountRow?.count ?? 0,
        physicalNotesTotal: physicalTotalCount,
        physicalNotesVerified: physicalVerifiedCount,
        physicalNotesCompletionPct: physicalTotalCount ? Math.round((physicalVerifiedCount / physicalTotalCount) * 100) : 0,
        publishedResults: publishedResultsRow?.count ?? 0,
        pendingEvaluations: pendingEvalRow?.count ?? 0,
        certificatesIssued: certificatesRow?.count ?? 0
      },
      departments: departmentPerformance
    };
  }

  @Get('certificates')
  async listCertificates(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const isStaff = has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER');
    const params: unknown[] = [];
    const whereSql = isStaff
      ? (institution(actor)
          ? ''
          : actor.departmentId
            ? `WHERE c."departmentId" = $${params.push(actor.departmentId)}`
            : `WHERE c."ownerId" = $${params.push(actor.id)}`)
      : `WHERE cc."student_id" = $${params.push(actor.id)}`;

    const rows = await this.db.queryAll<{
      id: string; courseId: string; studentId: string; issuedById: string;
      certificateNumber: string; status: string; issuedAt: Date;
      cTitle: string; cSubjectCode: string; stName: string; stPin: string | null;
    }>(
      `SELECT cc."id", cc."course_id" AS "courseId", cc."student_id" AS "studentId", cc."issued_by_id" AS "issuedById",
              cc."certificate_number" AS "certificateNumber", cc."status", cc."issued_at" AS "issuedAt",
              c."title" AS "cTitle", c."subjectCode" AS "cSubjectCode", st."name" AS "stName", st."pin" AS "stPin"
       FROM "course_certificates" cc
       JOIN "Course" c ON c."id" = cc."course_id"
       JOIN "User" st ON st."id" = cc."student_id"
       ${whereSql}
       ORDER BY cc."issued_at" DESC`,
      params
    );
    return rows.map(r => ({
      id: r.id,
      courseId: r.courseId,
      studentId: r.studentId,
      issuedById: r.issuedById,
      certificateNumber: r.certificateNumber,
      status: r.status,
      issuedAt: r.issuedAt,
      course: { title: r.cTitle, subjectCode: r.cSubjectCode },
      student: { id: r.studentId, name: r.stName, pin: r.stPin }
    }));
  }

  @Post('certificates/issue')
  async issueCertificate(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER')) throw new ForbiddenException();
    const data = input(z.object({ courseId: identifier, studentId: identifier }), body);
    const certNumber = `GIET-${academicDate().replaceAll('-', '')}-${data.studentId.slice(0, 6).toUpperCase()}`;
    const cert = await this.db.queryOne<{ id: string }>(
      `INSERT INTO "course_certificates" ("id", "course_id", "student_id", "issued_by_id", "certificate_number", "status")
       VALUES ($1, $2, $3, $4, $5, 'ISSUED')
       ON CONFLICT ("course_id", "student_id")
       DO UPDATE SET "status" = 'ISSUED'
       RETURNING "id", "course_id" AS "courseId", "student_id" AS "studentId", "issued_by_id" AS "issuedById",
                 "certificate_number" AS "certificateNumber", "status", "issued_at" AS "issuedAt"`,
      [randomUUID(), data.courseId, data.studentId, actor.id, certNumber]
    );
    await this.db.execute(
      `INSERT INTO "academic_achievements" ("id", "student_id", "title", "category", "course_id", "points", "verified_by_id")
       VALUES ($1, $2, $3, 'CERTIFICATE', $4, 5, $5)`,
      [randomUUID(), data.studentId, `GIET Polytechnic Course Certificate (${certNumber})`, data.courseId, actor.id]
    );
    if (cert) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'ISSUE_CERTIFICATE', $3)`,
        [randomUUID(), actor.id, cert.id]
      );
    }
    return cert;
  }

  @Get('notifications')
  async myNotifications(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    return this.db.queryAll(
      `SELECT n."id", n."user_id" AS "userId", n."kind", n."title", n."message", n."link",
              n."read_at" AS "readAt", n."created_at" AS "createdAt",
              n."sender_id" AS "senderId", n."notice_id" AS "noticeId",
              sender."name" AS "senderName", sender."roles"[1]::text AS "senderRole"
       FROM "notifications" n
       LEFT JOIN "User" sender ON sender."id" = n."sender_id"
       WHERE n."user_id" = $1
       ORDER BY n."created_at" DESC
       LIMIT 100`,
      [actor.id]
    );
  }

  @Post('notifications/read-all')
  async markAllRead(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const updated = await this.db.execute(
      `UPDATE "notifications" SET "read_at" = NOW() WHERE "user_id" = $1 AND "read_at" IS NULL`,
      [actor.id]
    );
    return { ok: true, updated };
  }

  @Post('notifications/:id/read')
  async markRead(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    await this.db.execute(
      `UPDATE "notifications" SET "read_at" = NOW() WHERE "id" = $1 AND "user_id" = $2`,
      [input(identifier, id), actor.id]
    );
    return { ok: true };
  }

  @Get('reports/academic')
  async academicReport(
    @Req() req: AuthRequest,
    @Res() res: Response,
    @Query('type') type = 'RESULTS',
    @Query('format') format = 'CSV',
    @Query('sectionId') sectionId?: string,
    @Query('evaluationPeriodId') evaluationPeriodId?: string
  ) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER', 'LAB_TECHNICIAN')) throw new ForbiddenException();

    const secId = sectionId ? input(identifier, sectionId) : undefined;
    if (secId) await this.scopeService.assertSectionAccess(actor, secId);
    const period = evaluationPeriodId
      ? await this.db.queryOne<{ id: string; name: string }>(`SELECT "id", "name" FROM "evaluation_periods" WHERE "id" = $1`, [input(identifier, evaluationPeriodId)])
      : await this.db.queryOne<{ id: string; name: string }>(`SELECT "id", "name" FROM "evaluation_periods" ORDER BY "created_at" ASC LIMIT 1`);

    let title = 'GIET Polytechnic College — Academic Report';
    let headers: string[] = [];
    let rows: string[][] = [];
    let pubStatus = 'Current';

    if (type === 'RANKINGS') {
      title = 'Academic Ranking Register';
      const params: unknown[] = [];
      const clauses: string[] = [];
      if (secId) clauses.push(`srs."section_id" = $${params.push(secId)}`);
      if (period) clauses.push(`srs."evaluation_period_id" = $${params.push(period.id)}`);
      if (has(actor, 'HOD') && !institution(actor) && actor.departmentId) {
        clauses.push(`srs."department_id" = $${params.push(actor.departmentId)}`);
      }
      const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const snaps = await this.db.queryAll<{
        scopeType: string; rank: number | null; stPin: string | null; stName: string;
        secName: string | null; brName: string | null; depName: string | null;
        obtainedMarks: number; maxMarks: number; percentage: number; resultStatus: string;
      }>(
        `SELECT srs."scope_type" AS "scopeType", srs."rank", u."pin" AS "stPin", u."name" AS "stName",
                sec."name" AS "secName", br."name" AS "brName", dep."name" AS "depName",
                srs."obtained_marks" AS "obtainedMarks", srs."max_marks" AS "maxMarks",
                srs."percentage", srs."result_status" AS "resultStatus"
         FROM "student_rank_snapshots" srs
         JOIN "User" u ON u."id" = srs."student_id"
         LEFT JOIN "AcademicSection" sec ON sec."id" = srs."section_id"
         LEFT JOIN "Branch" br ON br."id" = srs."branch_id"
         LEFT JOIN "Department" dep ON dep."id" = srs."department_id"
         ${whereSql}
         ORDER BY srs."rank" ASC NULLS LAST, srs."percentage" DESC`,
        params
      );
      headers = ['Scope', 'Rank', 'PIN', 'Student', 'Section', 'Branch', 'Department', 'Obtained', 'Max', 'Percentage', 'Status'];
      rows = snaps.map(s => [s.scopeType, String(s.rank ?? 'Pending'), s.stPin ?? '', s.stName, s.secName ?? '', s.brName ?? '', s.depName ?? '', String(s.obtainedMarks), String(s.maxMarks), s.percentage + '%', s.resultStatus]);
    } else if (type === 'PHYSICAL_NOTES') {
      title = 'Physical Notebook Verification Register';
      const params: unknown[] = [];
      const whereSql = secId ? `WHERE pns."section_id" = $${params.push(secId)}` : '';
      const subs = await this.db.queryAll<{
        academicDate: string; stPin: string | null; stName: string; subCode: string | null;
        cTitle: string; submissionStatus: string; correctionsRequired: string | null; remarks: string | null;
      }>(
        `SELECT pns."academic_date" AS "academicDate", u."pin" AS "stPin", u."name" AS "stName",
                sub."code" AS "subCode", c."title" AS "cTitle", pns."submission_status" AS "submissionStatus",
                pns."corrections_required" AS "correctionsRequired", pns."remarks"
         FROM "physical_notes_submissions" pns
         JOIN "User" u ON u."id" = pns."student_id"
         JOIN "Course" c ON c."id" = pns."course_id"
         LEFT JOIN "subjects" sub ON sub."id" = pns."subject_id"
         ${whereSql}
         ORDER BY pns."academic_date" DESC`,
        params
      );
      headers = ['Date', 'PIN', 'Student', 'Subject', 'Course', 'Verification Status', 'Rewrite / Corrections', 'Remarks'];
      rows = subs.map(s => [s.academicDate, s.stPin ?? '', s.stName, s.subCode ?? '', s.cTitle, s.submissionStatus, s.correctionsRequired ?? '', s.remarks ?? '']);
    } else if (type === 'FACULTY_ALLOCATION') {
      title = 'Subject Faculty Allocation Report';
      const params: unknown[] = [];
      const secFilter = secId ? `AND sfa."section_id" = $${params.push(secId)}` : '';
      const allocs = await this.db.queryAll<{
        secName: string; secSem: string; subCode: string; subName: string;
        facName: string; empId: string | null; responsibility: string; active: boolean;
      }>(
        `SELECT sec."name" AS "secName", sec."semester" AS "secSem", sub."code" AS "subCode", sub."name" AS "subName",
                u."name" AS "facName", u."employeeId" AS "empId", sfa."responsibility", sfa."active"
         FROM "subject_faculty_assignments" sfa
         JOIN "AcademicSection" sec ON sec."id" = sfa."section_id"
         JOIN "subjects" sub ON sub."id" = sfa."subject_id"
         JOIN "User" u ON u."id" = sfa."faculty_id"
         WHERE sfa."active" = TRUE ${secFilter}`,
        params
      );
      headers = ['Section', 'Semester', 'Subject Code', 'Subject', 'Faculty', 'Employee ID', 'Responsibility', 'Active'];
      rows = allocs.map(a => [a.secName, a.secSem, a.subCode, a.subName, a.facName, a.empId ?? '', a.responsibility, a.active ? 'Active' : 'Inactive']);
    } else {
      title = 'PIN-Wise Academic Results Report';
      const params: unknown[] = [];
      const clauses: string[] = [];
      if (secId) clauses.push(`r."section_id" = $${params.push(secId)}`);
      if (period) clauses.push(`r."evaluation_period_id" = $${params.push(period.id)}`);
      if (has(actor, 'HOD') && !institution(actor) && actor.departmentId) {
        clauses.push(`br."departmentId" = $${params.push(actor.departmentId)}`);
      }
      const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const results = await this.db.queryAll<{
        stPin: string | null; stName: string; brName: string; secSem: string; secName: string;
        totalObtainedMarks: number; totalMaxMarks: number; percentage: number; resultStatus: string;
      }>(
        `SELECT u."pin" AS "stPin", u."name" AS "stName", br."name" AS "brName", sec."semester" AS "secSem", sec."name" AS "secName",
                r."total_obtained_marks" AS "totalObtainedMarks", r."total_max_marks" AS "totalMaxMarks",
                r."percentage", r."result_status" AS "resultStatus"
         FROM "student_academic_results" r
         JOIN "User" u ON u."id" = r."student_id"
         JOIN "AcademicSection" sec ON sec."id" = r."section_id"
         JOIN "Branch" br ON br."id" = sec."branchId"
         ${whereSql}
         ORDER BY r."percentage" DESC`,
        params
      );
      pubStatus = results.some(r => r.resultStatus === 'PUBLISHED') ? 'Published' : 'Draft / Incomplete';
      headers = ['PIN', 'Student', 'Branch', 'Semester', 'Section', 'Obtained', 'Max', 'Percentage', 'Status'];
      rows = results.map(r => [r.stPin ?? '', r.stName, r.brName, r.secSem, r.secName, String(r.totalObtainedMarks), String(r.totalMaxMarks), r.percentage + '%', r.resultStatus]);
    }

    await this.db.execute(
      `INSERT INTO "reports" ("id", "title", "report_type", "scope_type", "scope_id", "evaluation_period_id", "academic_date", "format", "generated_by_id")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [randomUUID(), title, type, secId ? 'SECTION' : 'INSTITUTION', secId ?? null, period?.id ?? null, academicDate(), format.toUpperCase(), actor.id]
    );

    if (format.toUpperCase() === 'PDF') {
      const pdf = buildSimplePdf(
        title,
        [
          `Academic Period: ${period?.name ?? 'All'} | Generated: ${academicDate()} IST`,
          `Scope: ${secId ? 'Section ' + secId : 'Authorized Scope'} | Result Status: ${pubStatus}`
        ],
        headers,
        rows
      );
      res.type('application/pdf').set('Content-Disposition', `attachment; filename="nexus-${type.toLowerCase()}.pdf"`).send(pdf);
      return;
    }

    const csv = [
      [`Report: ${title}`, `Period: ${period?.name ?? 'All'}`, `Generated: ${academicDate()}`, `Status: ${pubStatus}`],
      headers,
      ...rows
    ].map(r => r.map(csvCell).join(',')).join('\r\n');
    res.type('text/csv').attachment(`nexus-${type.toLowerCase()}.csv`).send(csv);
  }
}

@Module({
  imports: [AcademicsModule],
  controllers: [EvaluationController]
})
export class EvaluationModule {}
