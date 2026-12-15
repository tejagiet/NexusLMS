import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AuthGuard, AuthRequest } from './auth';
import { canCreate, courseAccess, type CourseRecord, Db, has, identifier, input, institution, type QueryClient, scopeSql, userFrom } from './core';
import type { Category, CourseStatus } from './types';

const published: CourseStatus[] = ['PUBLISHED', 'ACTIVE', 'COMPLETED'];
const courseInput = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(3).max(5000),
  subjectCode: z.string().trim().min(1).max(30),
  semester: z.string().trim().min(1).max(80),
  branch: z.string().trim().min(1).max(100),
  category: z.enum(['MANDATORY', 'ELECTIVE', 'ADDITIONAL'])
});

@Controller('courses')
@UseGuards(AuthGuard)
export class CoursesController {
  constructor(@Inject(Db) private readonly db: Db) {}

  private async allocateMatchingStudents(
    client: QueryClient,
    course: Pick<CourseRecord, 'id' | 'departmentId' | 'audienceSectionId' | 'college_wide'>
  ): Promise<{ allocatedCount: number; totalEnrolled: number }> {
    const hasTargets = !course.college_wide && Boolean(
      await client.queryOne<{ id: string }>(`SELECT "id" FROM "course_targets" WHERE "course_id" = $1 LIMIT 1`, [course.id])
    );

    let studentIds: { id: string }[] = [];
    if (course.college_wide) {
      studentIds = await client.queryAll<{ id: string }>(
        `SELECT DISTINCT u."id"
         FROM "User" u
         WHERE u."active" = true
           AND 'STUDENT'::"Role" = ANY(u."roles")`
      );
    } else if (hasTargets) {
      studentIds = await client.queryAll<{ id: string }>(
        `SELECT DISTINCT u."id"
         FROM "User" u
         LEFT JOIN "student_section_assignments" ssa ON ssa."student_id" = u."id" AND ssa."active" = true
         LEFT JOIN "AcademicSection" s ON s."id" = COALESCE(ssa."section_id", u."sectionId")
         LEFT JOIN "Branch" b ON b."id" = s."branchId"
         WHERE u."active" = true
           AND 'STUDENT'::"Role" = ANY(u."roles")
           AND (
             (s."id" IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = $1 AND ct."section_id" = s."id"))
             OR (s."branchId" IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = $1 AND ct."branch_id" = s."branchId" AND ct."section_id" IS NULL))
             OR (COALESCE(b."departmentId", u."departmentId") IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = $1 AND ct."department_id" = COALESCE(b."departmentId", u."departmentId") AND ct."branch_id" IS NULL AND ct."section_id" IS NULL))
             OR (s."semester_id" IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = $1 AND ct."semester_id" = s."semester_id" AND ct."section_id" IS NULL))
             OR (s."year_of_study_id" IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = $1 AND ct."year_of_study_id" = s."year_of_study_id" AND ct."semester_id" IS NULL AND ct."section_id" IS NULL))
           )`,
        [course.id]
      );
    } else if (course.audienceSectionId) {
      studentIds = await client.queryAll<{ id: string }>(
        `SELECT DISTINCT u."id"
         FROM "User" u
         LEFT JOIN "student_section_assignments" ssa ON ssa."student_id" = u."id" AND ssa."active" = true
         WHERE u."active" = true
           AND 'STUDENT'::"Role" = ANY(u."roles")
           AND COALESCE(ssa."section_id", u."sectionId") = $1`,
        [course.audienceSectionId]
      );
    } else if (course.departmentId) {
      studentIds = await client.queryAll<{ id: string }>(
        `SELECT DISTINCT u."id"
         FROM "User" u
         WHERE u."active" = true
           AND 'STUDENT'::"Role" = ANY(u."roles")
           AND u."departmentId" = $1`,
        [course.departmentId]
      );
    } else {
      studentIds = await client.queryAll<{ id: string }>(
        `SELECT DISTINCT u."id"
         FROM "User" u
         WHERE u."active" = true
           AND 'STUDENT'::"Role" = ANY(u."roles")`
      );
    }

    let allocatedCount = 0;
    if (studentIds.length) {
      const ids = studentIds.map(() => randomUUID());
      const userIds = studentIds.map(s => s.id);
      allocatedCount = await client.execute(
        `INSERT INTO "Enrollment" ("id", "courseId", "userId")
         SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[])
         ON CONFLICT ("courseId", "userId") DO NOTHING`,
        [ids, userIds.map(() => course.id), userIds]
      );
    }
    const countRow = await client.queryOne<{ count: number }>(
      `SELECT COUNT(*)::int AS "count" FROM "Enrollment" WHERE "courseId" = $1`,
      [course.id]
    );
    return { allocatedCount, totalEnrolled: countRow?.count ?? 0 };
  }

  @Get()
  async list(@Req() req: AuthRequest, @Query('status') status?: string, @Query('sectionId') sectionId?: string) {
    const actor = userFrom(req);
    let studentSectionId: string | null = null;
    let studentBranchId: string | null = null;
    let studentDeptId: string | null = actor.departmentId;
    let studentSemId: string | null = null;
    let studentYearId: string | null = null;

    if (!canCreate(actor)) {
      const placement = await this.db.queryOne<{
        sectionId: string | null; branchId: string | null; deptId: string | null; semesterId: string | null; yearOfStudyId: string | null;
      }>(
        `SELECT COALESCE(ssa."section_id", u."sectionId") AS "sectionId",
                s."branchId" AS "branchId",
                b."departmentId" AS "deptId",
                s."semester_id" AS "semesterId",
                s."year_of_study_id" AS "yearOfStudyId"
         FROM "User" u
         LEFT JOIN "student_section_assignments" ssa ON ssa."student_id" = u."id" AND ssa."active" = true
         LEFT JOIN "AcademicSection" s ON s."id" = COALESCE(ssa."section_id", u."sectionId")
         LEFT JOIN "Branch" b ON b."id" = s."branchId"
         WHERE u."id" = $1
         LIMIT 1`,
        [actor.id]
      );
      studentSectionId = placement?.sectionId ?? null;
      studentBranchId = placement?.branchId ?? null;
      studentDeptId = placement?.deptId ?? actor.departmentId;
      studentSemId = placement?.semesterId ?? null;
      studentYearId = placement?.yearOfStudyId ?? null;
    }

    let courses: (CourseRecord & { ownerName: string; subId: string | null; subCode: string | null; subName: string | null; lessonCount: string })[];
    if (canCreate(actor)) {
      const sc = scopeSql(actor, 'c', 1);
      const params: unknown[] = [...sc.params];
      let filter = sc.sql;
      if (status) {
        const validatedStatus = input(z.enum(['DELETED', 'HIDDEN', 'DRAFT', 'PENDING_REVIEW', 'APPROVED', 'PUBLISHED', 'ACTIVE', 'COMPLETED', 'ARCHIVED']), status);
        params.push(validatedStatus);
        filter += ` AND c."status"::text = $${params.length}`;
      } else {
        filter += ` AND c."status" NOT IN ('DELETED', 'ARCHIVED')`;
      }
      if (sectionId) {
        params.push(sectionId);
        const p = `$${params.length}`;
        filter += ` AND (c."audienceSectionId" = ${p} OR EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."section_id" = ${p}) OR c."college_wide" = true)`;
      }
      courses = await this.db.queryAll(
        `SELECT c.*, u."name" AS "ownerName", s."id" AS "subId", s."code" AS "subCode", s."name" AS "subName",
                (SELECT COUNT(*) FROM "Lesson" l WHERE l."courseId" = c."id")::text AS "lessonCount"
         FROM "Course" c
         JOIN "User" u ON u."id" = c."ownerId"
         LEFT JOIN "subjects" s ON s."id" = c."subject_id"
         WHERE ${filter}
         ORDER BY COALESCE(c."sort_order", 1000000) ASC, c."createdAt" DESC
         LIMIT 100`,
        params
      );
    } else {
      const params: unknown[] = [actor.id, published, studentDeptId, studentSectionId, studentBranchId, studentSemId, studentYearId];
      courses = await this.db.queryAll(
        `SELECT c.*, u."name" AS "ownerName", s."id" AS "subId", s."code" AS "subCode", s."name" AS "subName",
                (SELECT COUNT(*) FROM "Lesson" l WHERE l."courseId" = c."id")::text AS "lessonCount"
         FROM "Course" c
         JOIN "User" u ON u."id" = c."ownerId"
         LEFT JOIN "subjects" s ON s."id" = c."subject_id"
         WHERE c."status"::text = ANY($2)
           AND (
             EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."courseId" = c."id" AND e."userId" = $1)
             OR c."college_wide" = true
             OR (
               (c."departmentId" IS NULL OR c."departmentId" = $3)
               AND (c."audienceSectionId" IS NULL OR c."audienceSectionId" = $4)
               AND (
                 NOT EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id")
                 OR ($4::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."section_id" = $4))
                 OR ($5::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."branch_id" = $5 AND ct."section_id" IS NULL))
                 OR ($3::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."department_id" = $3 AND ct."branch_id" IS NULL AND ct."section_id" IS NULL))
                 OR ($6::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."semester_id" = $6 AND ct."section_id" IS NULL))
                 OR ($7::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."year_of_study_id" = $7 AND ct."semester_id" IS NULL AND ct."section_id" IS NULL))
               )
             )
           )
         ORDER BY COALESCE(c."sort_order", 1000000) ASC, c."createdAt" DESC
         LIMIT 100`,
        params
      );
    }

    if (!courses.length) return [];
    const courseIds = courses.map(c => c.id);
    const [mappings, targets, enrollments] = await Promise.all([
      this.db.queryAll<{ course_id: string; id: string; code: string; name: string }>(
        `SELECT cs."course_id", s."id", s."code", s."name"
         FROM "course_subjects" cs JOIN "subjects" s ON s."id" = cs."subject_id"
         WHERE cs."course_id" = ANY($1)`,
        [courseIds]
      ),
      this.db.queryAll<{ course_id: string; departmentId: string | null; branchId: string | null; yearOfStudyId: string | null; semesterId: string | null; sectionId: string | null }>(
        `SELECT "course_id", "department_id" AS "departmentId", "branch_id" AS "branchId", "year_of_study_id" AS "yearOfStudyId", "semester_id" AS "semesterId", "section_id" AS "sectionId"
         FROM "course_targets" WHERE "course_id" = ANY($1)`,
        [courseIds]
      ),
      this.db.queryAll<{ id: string; courseId: string }>(
        `SELECT "id", "courseId" FROM "Enrollment" WHERE "userId" = $1 AND "courseId" = ANY($2)`,
        [actor.id, courseIds]
      )
    ]);

    return courses.map(c => ({
      ...c,
      sortOrder: (c as CourseRecord & { sort_order?: number | null }).sort_order ?? null,
      subjectId: c.subject_id,
      collegeWide: c.college_wide,
      sequentialUnlock: c.sequential_unlock,
      owner: { name: c.ownerName },
      subject: c.subId ? { id: c.subId, code: c.subCode!, name: c.subName! } : null,
      subjectMappings: mappings.filter(m => m.course_id === c.id).map(m => ({ subject: { id: m.id, code: m.code, name: m.name } })),
      targets: targets.filter(t => t.course_id === c.id).map(({ course_id: _cid, ...rest }) => rest),
      enrollments: enrollments.filter(e => e.courseId === c.id).map(e => ({ id: e.id })),
      _count: { lessons: Number(c.lessonCount) }
    }));
  }

  @Post()
  async create(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor) || (!actor.departmentId && !institution(actor))) throw new ForbiddenException();
    const data = input(courseInput.extend({
      subjectId: identifier.optional(),
      subjectIds: z.array(identifier).optional(),
      sectionId: identifier.optional(),
      collegeWide: z.boolean().optional(),
      sequentialUnlock: z.boolean().optional()
    }), body);
    const { subjectId, subjectIds, sectionId, collegeWide, sequentialUnlock, ...base } = data;
    const allSubjects = [...new Set([...(subjectId ? [subjectId] : []), ...(subjectIds ?? [])])];
    const courseId = randomUUID();
    return this.db.transaction(async tx => {
      const nextSort = await tx.queryOne<{ nextOrder: number }>(
        `SELECT (COALESCE(MIN("sort_order"), 1) - 1)::int AS "nextOrder" FROM "Course"`
      );
      const created = await tx.queryOne<CourseRecord>(
        `INSERT INTO "Course" ("id", "title", "description", "subjectCode", "semester", "branch", "category", "status", "ownerId", "departmentId", "subject_id", "audienceSectionId", "college_wide", "sequential_unlock", "sort_order")
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT', $8, $9, $10, $11, $12, $13, $14)
         RETURNING *`,
        [courseId, base.title, base.description, base.subjectCode, base.semester, base.branch, base.category, actor.id, actor.departmentId, allSubjects[0] ?? null, sectionId ?? null, Boolean(collegeWide), Boolean(sequentialUnlock), nextSort?.nextOrder ?? 0]
      );
      for (const sid of allSubjects) {
        await tx.execute(`INSERT INTO "course_subjects" ("id", "course_id", "subject_id") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [randomUUID(), courseId, sid]);
      }
      if (sectionId) {
        await tx.execute(`INSERT INTO "course_targets" ("id", "course_id", "section_id") VALUES ($1, $2, $3)`, [randomUUID(), courseId, sectionId]);
      }
      return created;
    });
  }

  @Patch(':id/targets')
  async setTargets(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const sc = scopeSql(actor, 'c', 2);
    const course = await this.db.queryOne<CourseRecord>(`SELECT c.* FROM "Course" c WHERE c."id" = $1 AND (${sc.sql})`, [id, ...sc.params]);
    if (!course) throw new ForbiddenException();
    const data = input(z.object({
      collegeWide: z.boolean().optional(),
      sequentialUnlock: z.boolean().optional(),
      allocateAll: z.boolean().optional(),
      subjectIds: z.array(identifier).optional(),
      targets: z.array(z.object({
        departmentId: identifier.optional().nullable(),
        branchId: identifier.optional().nullable(),
        yearOfStudyId: identifier.optional().nullable(),
        semesterId: identifier.optional().nullable(),
        sectionId: identifier.optional().nullable()
      })).optional()
    }), body);

    return this.db.transaction(async tx => {
      if (data.targets) {
        await tx.execute(`DELETE FROM "course_targets" WHERE "course_id" = $1`, [id]);
        for (const t of data.targets) {
          await tx.execute(
            `INSERT INTO "course_targets" ("id", "course_id", "department_id", "branch_id", "year_of_study_id", "semester_id", "section_id") VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [randomUUID(), id, t.departmentId ?? null, t.branchId ?? null, t.yearOfStudyId ?? null, t.semesterId ?? null, t.sectionId ?? null]
          );
        }
      }
      if (data.subjectIds) {
        await tx.execute(`DELETE FROM "course_subjects" WHERE "course_id" = $1`, [id]);
        for (const subjectId of data.subjectIds) {
          await tx.execute(`INSERT INTO "course_subjects" ("id", "course_id", "subject_id") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [randomUUID(), id, subjectId]);
        }
      }
      const updated = await tx.queryOne<CourseRecord>(
        `UPDATE "Course"
         SET "college_wide" = COALESCE($1, "college_wide"),
             "sequential_unlock" = COALESCE($2, "sequential_unlock"),
             "audienceSectionId" = CASE WHEN COALESCE($1, false) = true THEN NULL ELSE "audienceSectionId" END,
             "subject_id" = CASE WHEN $3::boolean THEN $4 ELSE "subject_id" END
         WHERE "id" = $5 RETURNING *`,
        [data.collegeWide ?? null, data.sequentialUnlock ?? null, Boolean(data.subjectIds), data.subjectIds?.[0] ?? null, id]
      );
      let allocation: { allocatedCount: number; totalEnrolled: number } | undefined;
      if (data.allocateAll && updated && ['PUBLISHED', 'ACTIVE'].includes(updated.status)) {
        allocation = await this.allocateMatchingStudents(tx, updated);
      }
      const [targets, mappings] = await Promise.all([
        tx.queryAll(`SELECT * FROM "course_targets" WHERE "course_id" = $1`, [id]),
        tx.queryAll<{ id: string; code: string; name: string }>(`SELECT s."id", s."code", s."name" FROM "course_subjects" cs JOIN "subjects" s ON s."id" = cs."subject_id" WHERE cs."course_id" = $1`, [id])
      ]);
      return { ...updated, ...allocation, targets, subjectMappings: mappings.map(s => ({ subject: s })) };
    });
  }

  @Get(':id/audience')
  async audience(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    const sc = scopeSql(actor, 'c', 2);
    const course = await this.db.queryOne<{ departmentId: string | null; audienceSectionId: string | null; college_wide: boolean }>(
      `SELECT c."departmentId", c."audienceSectionId", c."college_wide" FROM "Course" c WHERE c."id" = $1 AND (${sc.sql})`,
      [id, ...sc.params]
    );
    if (!course) throw new ForbiddenException();
    const filterDept = course.college_wide || institution(actor) ? null : course.departmentId;
    const sections = await this.db.queryAll<{ id: string; semester: string; name: string; branchName: string; deptName: string }>(
      `SELECT s."id", s."semester", s."name", b."name" AS "branchName", d."name" AS "deptName"
       FROM "AcademicSection" s
       JOIN "Branch" b ON b."id" = s."branchId"
       JOIN "Department" d ON d."id" = b."departmentId"
       WHERE ($1::text IS NULL OR b."departmentId" = $1)
       ORDER BY d."name" ASC, s."semester" ASC, s."name" ASC`,
      [filterDept]
    );
    return {
      sectionId: course.audienceSectionId,
      sections: sections.map(s => ({ id: s.id, semester: s.semester, name: s.name, branch: { name: s.branchName, department: { name: s.deptName } } }))
    };
  }

  @Patch(':id/audience')
  async setAudience(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const { sectionId } = input(z.object({ sectionId: identifier.nullable() }), body);
    const sc = scopeSql(actor, 'c', 2);
    const course = await this.db.queryOne<CourseRecord>(`SELECT c.* FROM "Course" c WHERE c."id" = $1 AND (${sc.sql})`, [id, ...sc.params]);
    if (!course || ['DELETED', 'ARCHIVED'].includes(course.status)) throw new ForbiddenException();
    if (sectionId) {
      const ok = await this.db.queryOne(
        `SELECT s."id" FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" WHERE s."id" = $1 AND ($2::text IS NULL OR b."departmentId" = $2)`,
        [sectionId, course.departmentId]
      );
      if (!ok) throw new BadRequestException('Choose a section in the course department');
    }
    await this.db.execute(`UPDATE "Course" c SET "audienceSectionId" = $1 WHERE c."id" = $2 AND (${scopeSql(actor, 'c', 3).sql}) AND c."status" NOT IN ('DELETED', 'ARCHIVED')`, [sectionId, id, ...scopeSql(actor, 'c', 3).params]);
    return { sectionId };
  }

  @Post('reorder')
  async reorderCourses(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      courseIds: z.array(identifier).min(1).max(200).optional(),
      courseId: identifier.optional(),
      direction: z.enum(['up', 'down', 'top', 'bottom']).optional(),
      statusFilter: z.string().optional()
    }), body);
    if (!data.courseIds && !(data.courseId && data.direction)) {
      throw new BadRequestException('Provide courseIds or courseId with direction');
    }

    return this.db.transaction(async tx => {
      const sc = scopeSql(actor, 'c', 1);
      const statusClause = data.statusFilter
        ? ` AND c."status"::text = $${sc.params.length + 1}`
        : ` AND c."status" NOT IN ('DELETED', 'ARCHIVED')`;
      const params = data.statusFilter ? [...sc.params, data.statusFilter] : [...sc.params];
      const rows = await tx.queryAll<{ id: string }>(
        `SELECT c."id" FROM "Course" c
         WHERE ${sc.sql}${statusClause}
         ORDER BY COALESCE(c."sort_order", 1000000) ASC, c."createdAt" DESC`,
        params
      );
      const orderedIds = rows.map(r => r.id);
      let nextOrder: string[];
      if (data.courseIds) {
        const requested = new Set(data.courseIds);
        const scopedSet = new Set(orderedIds);
        nextOrder = [
          ...data.courseIds.filter(id => scopedSet.has(id)),
          ...orderedIds.filter(id => !requested.has(id))
        ];
      } else {
        const idx = orderedIds.indexOf(data.courseId!);
        if (idx === -1) throw new ForbiddenException('Course not found in your scope');
        nextOrder = [...orderedIds];
        const [item] = nextOrder.splice(idx, 1);
        const target =
          data.direction === 'up' ? Math.max(0, idx - 1)
            : data.direction === 'down' ? Math.min(nextOrder.length, idx + 1)
              : data.direction === 'top' ? 0
                : nextOrder.length;
        nextOrder.splice(target, 0, item);
      }

      if (nextOrder.length > 0) {
        const positions = nextOrder.map((_, idx) => idx + 1);
        await tx.execute(
          `UPDATE "Course" AS c
           SET "sort_order" = v."pos"
           FROM UNNEST($1::text[], $2::int[]) AS v("id", "pos")
           WHERE c."id" = v."id"`,
          [nextOrder, positions]
        );
      }
      return { courseIds: nextOrder };
    });
  }

  @Get('counts')
  async counts(@Req() req: AuthRequest) {
    const sc = scopeSql(userFrom(req), 'c', 1);
    const rows = await this.db.queryAll<{ status: string; cnt: string }>(
      `SELECT c."status"::text AS "status", COUNT(*)::text AS "cnt" FROM "Course" c WHERE ${sc.sql} GROUP BY c."status"`,
      sc.params
    );
    return Object.fromEntries(rows.map(row => [row.status, Number(row.cnt)]));
  }

  @Patch(':id')
  async edit(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const data = input(courseInput.extend({
      sequentialUnlock: z.boolean(),
      collegeWide: z.boolean(),
      subjectId: identifier.nullable()
    }).partial().strict(), body);
    const colMap: Record<string, string> = {
      title: 'title',
      description: 'description',
      subjectCode: 'subjectCode',
      semester: 'semester',
      branch: 'branch',
      category: 'category',
      sequentialUnlock: 'sequential_unlock',
      collegeWide: 'college_wide',
      subjectId: 'subject_id'
    };
    const entries = Object.entries(data).filter(([, v]) => v !== undefined);
    const actor = userFrom(req);
    const sc = scopeSql(actor, 'c', entries.length + 2);
    const sets = entries.map(([k], idx) => `"${colMap[k] ?? k}" = $${idx + 1}`).join(', ');
    if (!sets) return { id };
    const updated = await this.db.queryOne<CourseRecord>(
      `UPDATE "Course" c SET ${sets}
       WHERE c."id" = $${entries.length + 1}
         AND c."status" NOT IN ('DELETED', 'ARCHIVED')
         AND (${sc.sql})
       RETURNING *`,
      [...entries.map(([, v]) => v), id, ...sc.params]
    );
    if (!updated) throw new ConflictException('No editable course in your scope');
    return updated;
  }

  private async permanentlyDeleteCourseRecords(tx: QueryClient, courseId: string) {
    await tx.execute(
      `DELETE FROM "Progress"
       WHERE "lessonId" IN (SELECT "id" FROM "Lesson" WHERE "courseId" = $1)`,
      [courseId]
    );
    await tx.execute(
      `DELETE FROM "Submission"
       WHERE "assignmentId" IN (SELECT "id" FROM "Assignment" WHERE "courseId" = $1)`,
      [courseId]
    );
    await tx.execute(`DELETE FROM "Media" WHERE "courseId" = $1`, [courseId]);
    await tx.execute(`DELETE FROM "PracticalRecord" WHERE "courseId" = $1`, [courseId]);
    await tx.execute(`DELETE FROM "Enrollment" WHERE "courseId" = $1`, [courseId]);
    await tx.execute(`DELETE FROM "Assignment" WHERE "courseId" = $1`, [courseId]);
    await tx.execute(`DELETE FROM "Requirement" WHERE "courseId" = $1`, [courseId]);
    await tx.execute(`DELETE FROM "Lesson" WHERE "courseId" = $1`, [courseId]);
    return tx.execute(`DELETE FROM "Course" WHERE "id" = $1`, [courseId]);
  }

  @Delete(':id')
  removePermanently(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.lifecycle(req, id, { action: 'permanent_delete' });
  }

  @Post(':id/lifecycle')
  async lifecycle(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const { action } = input(
      z.object({ action: z.enum(['delete', 'restore', 'permanent_delete', 'hide', 'archive', 'unpublish', 'publish']) }),
      body
    );
    return this.db.transaction(async tx => {
      const sc = scopeSql(actor, 'c', 2);
      const course = await tx.queryOne<CourseRecord & { lessonCount: string }>(
        `SELECT c.*, (SELECT COUNT(*) FROM "Lesson" l WHERE l."courseId" = c."id")::text AS "lessonCount"
         FROM "Course" c WHERE c."id" = $1 AND (${sc.sql})`,
        [id, ...sc.params]
      );
      if (!course) throw new ForbiddenException();
      const authority = has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD');
      if (!authority && !(action === 'delete' && course.status === 'DRAFT')) throw new ForbiddenException();

      if (action === 'permanent_delete') {
        if (course.status !== 'DELETED') {
          throw new ConflictException('Delete the course first before deleting it permanently');
        }
        await tx.execute(
          `INSERT INTO "Audit" ("id", "actorId", "target", "action") VALUES ($1, $2, $3, 'COURSE_PERMANENT_DELETE')`,
          [randomUUID(), actor.id, id]
        );
        const deleted = await this.permanentlyDeleteCourseRecords(tx, id);
        if (!deleted) throw new ConflictException('Course changed concurrently');
        return { id, status: 'PERMANENTLY_DELETED', deleted: true };
      }

      const targets = { delete: 'DELETED', restore: course.status === 'HIDDEN' ? 'PUBLISHED' : 'DRAFT', hide: 'HIDDEN', archive: 'ARCHIVED', unpublish: 'DRAFT', publish: 'PUBLISHED' } as const;
      const sources: Record<typeof action, CourseStatus[]> = {
        delete: ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'PUBLISHED', 'ACTIVE', 'COMPLETED', 'HIDDEN', 'ARCHIVED'],
        restore: ['HIDDEN', 'DELETED', 'ARCHIVED'],
        hide: ['PUBLISHED', 'ACTIVE'],
        archive: ['DRAFT', 'COMPLETED', 'PUBLISHED', 'ACTIVE', 'HIDDEN'],
        unpublish: ['PUBLISHED', 'ACTIVE'],
        publish: ['DRAFT', 'APPROVED']
      };
      if (!sources[action].includes(course.status)) throw new ConflictException('Course status changed. Refresh and retry.');
      if (action === 'publish' && Number(course.lessonCount) === 0) throw new BadRequestException('Add a topic before publishing');
      const status = targets[action];
      const count = await tx.execute(`UPDATE "Course" SET "status" = $1 WHERE "id" = $2 AND "status" = $3`, [status, id, course.status]);
      if (!count) throw new ConflictException('Course changed concurrently');
      if (action === 'publish' && course.college_wide) {
        await this.allocateMatchingStudents(tx, course);
      }
      await tx.execute(`INSERT INTO "Audit" ("id", "actorId", "target", "action") VALUES ($1, $2, $3, $4)`, [randomUUID(), actor.id, id, 'COURSE_' + action.toUpperCase() + '_FROM_' + course.status]);
      return { id, status };
    });
  }

  @Get(':id')
  async details(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    await courseAccess(this.db, actor, id);
    const course = await this.db.queryOne<CourseRecord & { ownerName: string; subId: string | null; subCode: string | null; subName: string | null }>(
      `SELECT c.*, u."name" AS "ownerName", s."id" AS "subId", s."code" AS "subCode", s."name" AS "subName"
       FROM "Course" c JOIN "User" u ON u."id" = c."ownerId" LEFT JOIN "subjects" s ON s."id" = c."subject_id"
       WHERE c."id" = $1`,
      [id]
    );
    if (!course) throw new NotFoundException('Course not found');

    const [mappings, targets, lessons, media, progressRows, enrollments] = await Promise.all([
      this.db.queryAll<{ id: string; code: string; name: string }>(
        `SELECT s."id", s."code", s."name" FROM "course_subjects" cs JOIN "subjects" s ON s."id" = cs."subject_id" WHERE cs."course_id" = $1`,
        [id]
      ),
      this.db.queryAll<{ departmentId: string | null; branchId: string | null; yearOfStudyId: string | null; semesterId: string | null; sectionId: string | null }>(
        `SELECT "department_id" AS "departmentId", "branch_id" AS "branchId", "year_of_study_id" AS "yearOfStudyId", "semester_id" AS "semesterId", "section_id" AS "sectionId" FROM "course_targets" WHERE "course_id" = $1`,
        [id]
      ),
      this.db.queryAll<{ id: string; title: string; unit: string; chapter: string; position: number; duration: number }>(
        `SELECT "id", "title", "unit", "chapter", "position", "duration" FROM "Lesson" WHERE "courseId" = $1 ORDER BY "position" ASC`,
        [id]
      ),
      this.db.queryAll<{ id: string; lessonId: string; name: string; mime: string }>(
        `SELECT "id", "lessonId", "name", "mime" FROM "Media" WHERE "courseId" = $1 AND "state" = 'READY' ORDER BY "createdAt" DESC, "id" DESC`,
        [id]
      ),
      this.db.queryAll<{ lessonId: string; position: number; completed: boolean }>(
        `SELECT p."lessonId", p."position", p."completed" FROM "Progress" p JOIN "Lesson" l ON l."id" = p."lessonId" WHERE l."courseId" = $1 AND p."userId" = $2`,
        [id, actor.id]
      ),
      this.db.queryAll<{ id: string; name: string; pin: string | null }>(
        `SELECT u."id", u."name", u."pin" FROM "Enrollment" e JOIN "User" u ON u."id" = e."userId"
         WHERE e."courseId" = $1 ${canCreate(actor) ? '' : 'AND e."userId" = $2'}`,
        canCreate(actor) ? [id] : [id, actor.id]
      )
    ]);

    return {
      ...course,
      subjectId: course.subject_id,
      collegeWide: course.college_wide,
      sequentialUnlock: course.sequential_unlock,
      owner: { name: course.ownerName },
      subject: course.subId ? { id: course.subId, code: course.subCode!, name: course.subName! } : null,
      subjectMappings: mappings.map(subject => ({ subject })),
      targets,
      lessons: lessons.map(l => ({
        ...l,
        media: media.filter(m => m.lessonId === l.id).map(({ lessonId: _lid, ...m }) => m),
        progress: progressRows.filter(p => p.lessonId === l.id).map(({ position, completed }) => ({ position, completed }))
      })),
      enrollments: enrollments.map(user => ({ user }))
    };
  }

  @Post(':id/lessons')
  async lesson(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({ title: z.string().trim().min(1).max(160), unit: z.string().trim().min(1).max(120), chapter: z.string().trim().min(1).max(120), position: z.number().int().positive(), duration: z.number().int().min(1).max(86400).optional().default(60) }), body);
    return this.db.transaction(async tx => {
      const sc = scopeSql(actor, 'c', 2);
      const course = await tx.queryOne(`SELECT c."id" FROM "Course" c WHERE c."id" = $1 AND (${sc.sql}) AND c."status" IN ('DRAFT', 'PUBLISHED', 'ACTIVE')`, [id, ...sc.params]);
      if (!course) throw new ForbiddenException('This course is outside your scope or does not accept new topics');
      return tx.queryOne(
        `INSERT INTO "Lesson" ("id", "courseId", "title", "unit", "chapter", "position", "duration") VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [randomUUID(), id, data.title, data.unit, data.chapter, data.position, data.duration]
      );
    }, 'SERIALIZABLE');
  }

  @Post(':id/lessons/reorder')
  async reorderLessons(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      lessonIds: z.array(identifier).min(1).max(500).optional(),
      lessonId: identifier.optional(),
      unit: z.string().trim().min(1).max(120).optional(),
      direction: z.enum(['up', 'down', 'top', 'bottom']).optional()
    }), body);
    if (!data.lessonIds && !(data.direction && (data.lessonId || data.unit))) {
      throw new BadRequestException('Provide lessonIds or lessonId/unit with direction');
    }

    return this.db.transaction(async tx => {
      const sc = scopeSql(actor, 'c', 2);
      const course = await tx.queryOne(
        `SELECT c."id" FROM "Course" c WHERE c."id" = $1 AND (${sc.sql}) AND c."status" NOT IN ('DELETED', 'ARCHIVED')`,
        [id, ...sc.params]
      );
      if (!course) throw new ForbiddenException('Course outside scope or archived');

      const lessons = await tx.queryAll<{ id: string; unit: string; position: number }>(
        `SELECT "id", "unit", "position" FROM "Lesson" WHERE "courseId" = $1 ORDER BY "position" ASC`,
        [id]
      );
      if (!lessons.length) return { lessonIds: [] };

      let orderedIds = lessons.map(l => l.id);
      if (data.lessonIds) {
        const validSet = new Set(orderedIds);
        const picked = new Set(data.lessonIds);
        orderedIds = [
          ...data.lessonIds.filter(lid => validSet.has(lid)),
          ...orderedIds.filter(lid => !picked.has(lid))
        ];
      } else if (data.lessonId && data.direction) {
        const idx = orderedIds.indexOf(data.lessonId);
        if (idx === -1) throw new NotFoundException('Lesson not found in this course');
        const [item] = orderedIds.splice(idx, 1);
        const target =
          data.direction === 'up' ? Math.max(0, idx - 1)
            : data.direction === 'down' ? Math.min(orderedIds.length, idx + 1)
              : data.direction === 'top' ? 0
                : orderedIds.length;
        orderedIds.splice(target, 0, item);
      } else if (data.unit && data.direction) {
        const groups: { unit: string; ids: string[] }[] = [];
        for (const l of lessons) {
          const last = groups.at(-1);
          if (last && last.unit === l.unit) last.ids.push(l.id);
          else groups.push({ unit: l.unit, ids: [l.id] });
        }
        const unitIdx = groups.findIndex(g => g.unit === data.unit);
        if (unitIdx === -1) throw new NotFoundException('Unit not found in this course');
        const [unitGroup] = groups.splice(unitIdx, 1);
        const target =
          data.direction === 'up' ? Math.max(0, unitIdx - 1)
            : data.direction === 'down' ? Math.min(groups.length, unitIdx + 1)
              : data.direction === 'top' ? 0
                : groups.length;
        groups.splice(target, 0, unitGroup);
        orderedIds = groups.flatMap(g => g.ids);
      }

      // Shift to negative temp positions to avoid unique constraint collision on ("courseId", "position")
      await tx.execute(`UPDATE "Lesson" SET "position" = -"position" - 100000 WHERE "courseId" = $1`, [id]);
      const positions = orderedIds.map((_, idx) => idx + 1);
      await tx.execute(
        `UPDATE "Lesson" AS l
         SET "position" = v."pos"
         FROM UNNEST($1::text[], $2::int[]) AS v("id", "pos")
         WHERE l."id" = v."id" AND l."courseId" = $3`,
        [orderedIds, positions, id]
      );
      return { lessonIds: orderedIds };
    }, 'SERIALIZABLE');
  }

  @Patch(':id/structure')
  async updateStructure(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      oldUnit: z.string().trim().min(1).max(120).optional(),
      newUnit: z.string().trim().min(1).max(120).optional(),
      unit: z.string().trim().min(1).max(120).optional(),
      oldChapter: z.string().trim().min(1).max(120).optional(),
      newChapter: z.string().trim().min(1).max(120).optional()
    }), body);
    const sc = scopeSql(actor, 'c', 2);
    const course = await this.db.queryOne(
      `SELECT c."id" FROM "Course" c WHERE c."id" = $1 AND (${sc.sql}) AND c."status" NOT IN ('DELETED', 'ARCHIVED')`,
      [id, ...sc.params]
    );
    if (!course) throw new ForbiddenException('This course is outside your scope or archived');

    let updatedCount = 0;
    if (data.oldUnit && data.newUnit) {
      updatedCount += await this.db.execute(
        `UPDATE "Lesson" SET "unit" = $1 WHERE "courseId" = $2 AND "unit" = $3`,
        [data.newUnit, id, data.oldUnit]
      );
    }
    if (data.oldChapter && data.newChapter) {
      if (data.unit) {
        updatedCount += await this.db.execute(
          `UPDATE "Lesson" SET "chapter" = $1 WHERE "courseId" = $2 AND "unit" = $3 AND "chapter" = $4`,
          [data.newChapter, id, data.unit, data.oldChapter]
        );
      } else {
        updatedCount += await this.db.execute(
          `UPDATE "Lesson" SET "chapter" = $1 WHERE "courseId" = $2 AND "chapter" = $3`,
          [data.newChapter, id, data.oldChapter]
        );
      }
    }
    return { updatedCount };
  }

  @Patch(':id/lessons/:lessonId')
  async updateLesson(@Req() req: AuthRequest, @Param('id') id: string, @Param('lessonId') lessonId: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      title: z.string().trim().min(1).max(160),
      unit: z.string().trim().min(1).max(120),
      chapter: z.string().trim().min(1).max(120),
      duration: z.number().int().min(1).max(86400)
    }).partial().strict(), body);
    const sc = scopeSql(actor, 'c', 2);
    const course = await this.db.queryOne(`SELECT c."id" FROM "Course" c WHERE c."id" = $1 AND (${sc.sql}) AND c."status" NOT IN ('DELETED', 'ARCHIVED')`, [id, ...sc.params]);
    if (!course) throw new ForbiddenException('This course is outside your scope or cannot be edited');
    const entries = Object.entries(data).filter(([, v]) => v !== undefined);
    if (!entries.length) return { id: lessonId };
    const sets = entries.map(([k], idx) => `"${k}" = $${idx + 1}`).join(', ');
    const count = await this.db.execute(
      `UPDATE "Lesson" SET ${sets} WHERE "id" = $${entries.length + 1} AND "courseId" = $${entries.length + 2}`,
      [...entries.map(([, v]) => v), lessonId, id]
    );
    if (!count) throw new BadRequestException('Lesson not found in this course');
    return { id: lessonId };
  }

  @Delete(':id/lessons/:lessonId')
  async deleteLesson(@Req() req: AuthRequest, @Param('id') id: string, @Param('lessonId') lessonId: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    return this.db.transaction(async tx => {
      const sc = scopeSql(actor, 'c', 2);
      const course = await tx.queryOne(
        `SELECT c."id" FROM "Course" c WHERE c."id" = $1 AND (${sc.sql}) AND c."status" NOT IN ('DELETED', 'ARCHIVED')`,
        [id, ...sc.params]
      );
      if (!course) throw new ForbiddenException('Course outside scope or archived');
      const lesson = await tx.queryOne<{ id: string }>(
        `SELECT "id" FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2`,
        [lessonId, id]
      );
      if (!lesson) throw new NotFoundException('Lesson not found in this course');

      await tx.execute(`DELETE FROM "Progress" WHERE "lessonId" = $1`, [lessonId]);
      await tx.execute(`DELETE FROM "_LessonToRequirement" WHERE "A" = $1`, [lessonId]);
      await tx.execute(`UPDATE "Media" SET "lessonId" = NULL WHERE "lessonId" = $1`, [lessonId]);
      await tx.execute(`UPDATE "course_documents" SET "lesson_id" = NULL WHERE "lesson_id" = $1`, [lessonId]);
      await tx.execute(`DELETE FROM "video_assets" WHERE "lesson_id" = $1`, [lessonId]);
      await tx.execute(`DELETE FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2`, [lessonId, id]);

      const remaining = await tx.queryAll<{ id: string }>(
        `SELECT "id" FROM "Lesson" WHERE "courseId" = $1 ORDER BY "position" ASC`,
        [id]
      );
      if (remaining.length > 0) {
        await tx.execute(`UPDATE "Lesson" SET "position" = -"position" - 100000 WHERE "courseId" = $1`, [id]);
        await tx.execute(
          `UPDATE "Lesson" AS l SET "position" = v."pos"
           FROM UNNEST($1::text[], $2::int[]) AS v("id", "pos")
           WHERE l."id" = v."id" AND l."courseId" = $3`,
          [remaining.map(r => r.id), remaining.map((_, idx) => idx + 1), id]
        );
      }
      return { deleted: true, id: lessonId };
    }, 'SERIALIZABLE');
  }

  @Post(':id/allocate-all')
  async allocateAll(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const { collegeWide } = input(z.object({ collegeWide: z.boolean().optional().default(true) }), body ?? {});
    return this.db.transaction(async tx => {
      const sc = scopeSql(actor, 'c', 2);
      const course = await tx.queryOne<CourseRecord>(
        `SELECT c.* FROM "Course" c WHERE c."id" = $1 AND (${sc.sql})`,
        [id, ...sc.params]
      );
      if (!course || ['DELETED', 'ARCHIVED'].includes(course.status)) throw new ForbiddenException();
      let updated = course;
      if (collegeWide) {
        await tx.execute(`DELETE FROM "course_targets" WHERE "course_id" = $1`, [id]);
        updated = (await tx.queryOne<CourseRecord>(
          `UPDATE "Course"
           SET "college_wide" = true,
               "audienceSectionId" = NULL,
               "semester" = 'All Semesters',
               "branch" = 'All Branches'
           WHERE "id" = $1
           RETURNING *`,
          [id]
        ))!;
      }
      const result = ['PUBLISHED', 'ACTIVE'].includes(updated.status)
        ? await this.allocateMatchingStudents(tx, updated)
        : { allocatedCount: 0, totalEnrolled: 0 };
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'COURSE_ALLOCATE_ALL', $3)`,
        [randomUUID(), actor.id, id]
      );
      return { ...result, collegeWide: updated.college_wide };
    });
  }

  @Post(':id/enroll')
  async enroll(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const { studentId, all } = input(z.object({ studentId: identifier.optional(), all: z.boolean().optional() }), body ?? {});
    if (canCreate(actor) && all) {
      return this.allocateAll(req, id, { collegeWide: true });
    }
    const staff = Boolean(canCreate(actor) && studentId);
    const placement = staff ? null : await this.db.queryOne<{
      sectionId: string | null; branchId: string | null; deptId: string | null; semesterId: string | null; yearOfStudyId: string | null;
    }>(
      `SELECT COALESCE(ssa."section_id", u."sectionId") AS "sectionId",
              s."branchId" AS "branchId",
              b."departmentId" AS "deptId",
              s."semester_id" AS "semesterId",
              s."year_of_study_id" AS "yearOfStudyId"
       FROM "User" u
       LEFT JOIN "student_section_assignments" ssa ON ssa."student_id" = u."id" AND ssa."active" = true
       LEFT JOIN "AcademicSection" s ON s."id" = COALESCE(ssa."section_id", u."sectionId")
       LEFT JOIN "Branch" b ON b."id" = s."branchId"
       WHERE u."id" = $1
       LIMIT 1`,
      [actor.id]
    );
    const studentDeptId = placement?.deptId ?? actor.departmentId;
    const studentSectionId = placement?.sectionId ?? null;
    const studentBranchId = placement?.branchId ?? null;
    const studentSemId = placement?.semesterId ?? null;
    const studentYearId = placement?.yearOfStudyId ?? null;

    let course: CourseRecord | null = null;
    if (staff) {
      const sc = scopeSql(actor, 'c', 3);
      course = await this.db.queryOne<CourseRecord>(
        `SELECT c.* FROM "Course" c WHERE c."id" = $1 AND c."status"::text = ANY($2) AND (${sc.sql})`,
        [id, published, ...sc.params]
      );
    } else {
      course = await this.db.queryOne<CourseRecord>(
        `SELECT c.* FROM "Course" c
         WHERE c."id" = $1 AND c."status"::text = ANY($2) AND (c."category" <> 'MANDATORY' OR c."college_wide" = true)
           AND (
             c."college_wide" = true
             OR (
               (c."departmentId" IS NULL OR c."departmentId" = $3)
               AND (c."audienceSectionId" IS NULL OR c."audienceSectionId" = $4)
               AND (
                 NOT EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id")
                 OR ($4::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."section_id" = $4))
                 OR ($5::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."branch_id" = $5 AND ct."section_id" IS NULL))
                 OR ($3::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."department_id" = $3 AND ct."branch_id" IS NULL AND ct."section_id" IS NULL))
                 OR ($6::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."semester_id" = $6 AND ct."section_id" IS NULL))
                 OR ($7::text IS NOT NULL AND EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."year_of_study_id" = $7 AND ct."semester_id" IS NULL AND ct."section_id" IS NULL))
               )
             )
           )`,
        [id, published, studentDeptId, studentSectionId, studentBranchId, studentSemId, studentYearId]
      );
    }
    if (!staff && course && !course.college_wide && course.audienceSectionId && course.audienceSectionId !== studentSectionId) {
      throw new ForbiddenException('This course is assigned to another section');
    }
    if (!course || (!staff && !has(actor, 'STUDENT'))) throw new ForbiddenException();
    const userId = staff ? studentId! : actor.id;
    const validUser = await this.db.queryOne(
      `SELECT "id" FROM "User" WHERE "id" = $1 AND "active" = true AND 'STUDENT'::"Role" = ANY("roles")
         AND ($2::boolean = true OR $3::text IS NULL OR "departmentId" = $3)`,
      [userId, Boolean(course.college_wide), course.departmentId]
    );
    if (!validUser) throw new ForbiddenException();
    return this.db.queryOne(
      `INSERT INTO "Enrollment" ("id", "courseId", "userId") VALUES ($1, $2, $3)
       ON CONFLICT ("courseId", "userId") DO UPDATE SET "courseId" = EXCLUDED."courseId"
       RETURNING *`,
      [randomUUID(), id, userId]
    );
  }

  private async transition(actor: ReturnType<typeof userFrom>, id: string, from: CourseStatus, to: CourseStatus) {
    if (to === 'PENDING_REVIEW' ? !canCreate(actor) : !has(actor, 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN')) throw new ForbiddenException();
    return this.db.transaction(async tx => {
      const sc = scopeSql(actor, 'c', 2);
      const course = await tx.queryOne<CourseRecord & { lessonCount: string }>(
        `SELECT c.*, (SELECT COUNT(*) FROM "Lesson" l WHERE l."courseId" = c."id")::text AS "lessonCount"
         FROM "Course" c WHERE c."id" = $1 AND (${sc.sql})`,
        [id, ...sc.params]
      );
      if (!course) throw new ForbiddenException();
      if (course.status !== from) throw new ConflictException('Course is not in the expected status');
      if (to === 'PENDING_REVIEW' && Number(course.lessonCount) === 0) throw new BadRequestException('Add a lesson before submitting');
      const count = await tx.execute(`UPDATE "Course" SET "status" = $1 WHERE "id" = $2 AND "status" = $3`, [to, id, from]);
      if (!count) throw new ConflictException();
      if (to === 'PUBLISHED' && course.college_wide) {
        await this.allocateMatchingStudents(tx, course);
      }
      await tx.execute(`INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, $3, $4)`, [randomUUID(), actor.id, to, id]);
      return { status: to };
    }, 'SERIALIZABLE');
  }

  @Post(':id/submit-review')
  submit(@Req() req: AuthRequest, @Param('id') id: string) { return this.transition(userFrom(req), id, 'DRAFT', 'PENDING_REVIEW'); }
  @Post(':id/approve')
  approve(@Req() req: AuthRequest, @Param('id') id: string) { return this.transition(userFrom(req), id, 'PENDING_REVIEW', 'APPROVED'); }
  @Post(':id/publish')
  publish(@Req() req: AuthRequest, @Param('id') id: string) { return this.transition(userFrom(req), id, 'APPROVED', 'PUBLISHED'); }

  @Get(':id/eligible-students')
  async students(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const course = await courseAccess(this.db, actor, id);
    return this.db.queryAll<{ id: string; name: string; pin: string | null }>(
      `SELECT "id", "name", "pin" FROM "User"
       WHERE "active" = true AND 'STUDENT' = ANY("roles") AND ($1::boolean = true OR $2::text IS NULL OR "departmentId" = $2)
       ORDER BY "name" ASC LIMIT 500`,
      [Boolean(course.college_wide), course.departmentId]
    );
  }
}
