import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, Module, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AcademicScopeService, comparePin } from './academic-scope.service';
import { AuthGuard, AuthRequest } from './auth';
import { type Actor, Db, has, identifier, input, institution, type QueryClient, userFrom } from './core';
import { videoCompletionPercent } from './rules';
import { FACULTY_RESPONSIBILITIES, type FacultyResponsibility, PHYSICAL_NOTE_SCHEDULES, type PhysicalNoteSchedule, SUBJECT_TYPES, type SubjectType } from './types';

const sectionStudentInput = z.object({
  name: z.string().trim().min(1).max(100),
  pin: z.string().trim().min(1).max(64),
  email: z.string().trim().email().max(254).toLowerCase(),
  mobile: z.string().trim().regex(/^(?:\+?[0-9]{7,15})?$/).optional().default(''),
  password: z.string().min(8).max(256)
}).strict();

@Controller()
@UseGuards(AuthGuard)
export class AcademicStructureController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AcademicScopeService) private readonly scopeService: AcademicScopeService
  ) {}

  @Get('academics/tree')
  async tree(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const deptParams: unknown[] = [];
    const deptWhere = !institution(actor) && actor.departmentId
      ? `WHERE d."id" = $${deptParams.push(actor.departmentId)}`
      : '';

    const [
      institutions,
      departments,
      branches,
      sections,
      classTeachers,
      subjects,
      years,
      yearsOfStudy,
      semesters,
      periods,
      categories,
      schemes,
      schemeComponents,
      rankingConfigs
    ] = await Promise.all([
      this.db.queryAll<{ id: string; code: string; name: string; shortName: string; createdAt: Date }>(
        `SELECT "id", "code", "name", "short_name" AS "shortName", "created_at" AS "createdAt" FROM "institutions" ORDER BY "name" ASC`
      ),
      this.db.queryAll<{ id: string; code: string; name: string; institutionId: string | null }>(
        `SELECT d."id", d."code", d."name", d."institution_id" AS "institutionId" FROM "Department" d ${deptWhere} ORDER BY d."name" ASC`,
        deptParams
      ),
      this.db.queryAll<{ id: string; name: string; departmentId: string; parentId: string | null; code: string | null }>(
        `SELECT b."id", b."name", b."departmentId", b."parentId", b."code" FROM "Branch" b ORDER BY b."name" ASC`
      ),
      this.db.queryAll<{
        id: string; name: string; semester: string; branchId: string;
        academicYearId: string | null; yearOfStudyId: string | null; semesterId: string | null; active: boolean;
        ayId: string | null; ayLabel: string | null;
        yosId: string | null; yosNumber: number | null; yosName: string | null;
        semId: string | null; semNumber: number | null; semName: string | null;
        studentCount: number; subjectCount: number; facultyCount: number;
      }>(
        `SELECT s."id", s."name", s."semester", s."branchId",
                s."academic_year_id" AS "academicYearId", s."year_of_study_id" AS "yearOfStudyId", s."semester_id" AS "semesterId", s."active",
                ay."id" AS "ayId", ay."label" AS "ayLabel",
                yos."id" AS "yosId", yos."number" AS "yosNumber", yos."name" AS "yosName",
                sem."id" AS "semId", sem."number" AS "semNumber", sem."name" AS "semName",
                (SELECT COUNT(*)::int FROM "student_section_assignments" ssa WHERE ssa."section_id" = s."id" AND ssa."active" = TRUE) AS "studentCount",
                (SELECT COUNT(*)::int FROM "section_subjects" ss WHERE ss."section_id" = s."id" AND ss."active" = TRUE) AS "subjectCount",
                (SELECT COUNT(*)::int FROM "subject_faculty_assignments" sfa WHERE sfa."section_id" = s."id" AND sfa."active" = TRUE) AS "facultyCount"
         FROM "AcademicSection" s
         LEFT JOIN "academic_years" ay ON ay."id" = s."academic_year_id"
         LEFT JOIN "years_of_study" yos ON yos."id" = s."year_of_study_id"
         LEFT JOIN "semesters" sem ON sem."id" = s."semester_id"
         ORDER BY s."semester" ASC, s."name" ASC`
      ),
      this.db.queryAll<{
        id: string; sectionId: string; lecturerId: string; academicYearId: string | null; active: boolean;
        lecId: string; lecName: string; lecEmpId: string | null;
      }>(
        `SELECT cta."id", cta."section_id" AS "sectionId", cta."lecturer_id" AS "lecturerId", cta."academic_year_id" AS "academicYearId", cta."active",
                u."id" AS "lecId", u."name" AS "lecName", u."employeeId" AS "lecEmpId"
         FROM "class_teacher_assignments" cta
         JOIN "User" u ON u."id" = cta."lecturer_id"
         WHERE cta."active" = TRUE`
      ),
      this.db.queryAll<{
        id: string; code: string; name: string; subjectType: SubjectType; departmentId: string;
        branchId: string | null; semesterId: string | null; semesterLabel: string;
        curriculumVersion: string; unitsSummary: string; maxMarks: number; evaluationPolicy: string; createdAt: Date;
      }>(
        `SELECT "id", "code", "name", "subject_type" AS "subjectType", "department_id" AS "departmentId",
                "branch_id" AS "branchId", "semester_id" AS "semesterId", "semester_label" AS "semesterLabel",
                "curriculum_version" AS "curriculumVersion", "units_summary" AS "unitsSummary",
                "max_marks" AS "maxMarks", "evaluation_policy" AS "evaluationPolicy", "created_at" AS "createdAt"
         FROM "subjects" ORDER BY "code" ASC`
      ),
      this.db.queryAll<{ id: string; institutionId: string; label: string; startDate: Date; endDate: Date; active: boolean }>(
        `SELECT "id", "institution_id" AS "institutionId", "label", "start_date" AS "startDate", "end_date" AS "endDate", "active"
         FROM "academic_years" ORDER BY "label" DESC`
      ),
      this.db.queryAll<{ id: string; academicYearId: string; number: number; name: string }>(
        `SELECT "id", "academic_year_id" AS "academicYearId", "number", "name" FROM "years_of_study" ORDER BY "number" ASC`
      ),
      this.db.queryAll<{ id: string; yearOfStudyId: string; number: number; name: string; active: boolean }>(
        `SELECT "id", "year_of_study_id" AS "yearOfStudyId", "number", "name", "active" FROM "semesters" ORDER BY "number" ASC`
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
         FROM "evaluation_periods" ORDER BY "start_date" DESC, "name" ASC`
      ),
      this.db.queryAll<{ id: string; code: string; name: string }>(
        `SELECT "id", "code", "name" FROM "evaluation_categories" ORDER BY "name" ASC`
      ),
      this.db.queryAll<{
        id: string; name: string; subjectId: string | null; courseId: string | null; sectionId: string | null;
        evaluationPeriodId: string | null; version: number; active: boolean; isDefault: boolean; createdAt: Date;
      }>(
        `SELECT "id", "name", "subject_id" AS "subjectId", "course_id" AS "courseId", "section_id" AS "sectionId",
                "evaluation_period_id" AS "evaluationPeriodId", "version", "active", "is_default" AS "isDefault", "created_at" AS "createdAt"
         FROM "evaluation_schemes" WHERE "active" = TRUE ORDER BY "is_default" DESC, "name" ASC`
      ),
      this.db.queryAll<{
        id: string; schemeId: string; categoryId: string; weight: number; maxMarks: number; required: boolean;
        catId: string; catCode: string; catName: string;
      }>(
        `SELECT esc."id", esc."scheme_id" AS "schemeId", esc."category_id" AS "categoryId", esc."weight", esc."max_marks" AS "maxMarks", esc."required",
                ec."id" AS "catId", ec."code" AS "catCode", ec."name" AS "catName"
         FROM "evaluation_scheme_components" esc
         JOIN "evaluation_categories" ec ON ec."id" = esc."category_id"`
      ),
      this.db.queryAll<{
        id: string; name: string; method: string; requirePublishedResult: boolean; requireComparableScheme: boolean;
        active: boolean; createdAt: Date;
      }>(
        `SELECT "id", "name", "method", "require_published_result" AS "requirePublishedResult",
                "require_comparable_scheme" AS "requireComparableScheme", "active", "created_at" AS "createdAt"
         FROM "ranking_configurations" WHERE "active" = TRUE ORDER BY "name" ASC`
      )
    ]);

    const ctBySection = new Map<string, { id: string; sectionId: string; lecturerId: string; academicYearId: string | null; active: boolean; lecturer: { id: string; name: string; employeeId: string | null } }[]>();
    for (const ct of classTeachers) {
      const list = ctBySection.get(ct.sectionId) ?? [];
      list.push({
        id: ct.id,
        sectionId: ct.sectionId,
        lecturerId: ct.lecturerId,
        academicYearId: ct.academicYearId,
        active: ct.active,
        lecturer: { id: ct.lecId, name: ct.lecName, employeeId: ct.lecEmpId }
      });
      ctBySection.set(ct.sectionId, list);
    }

    const sectionsByBranch = new Map<string, unknown[]>();
    for (const s of sections) {
      const list = sectionsByBranch.get(s.branchId) ?? [];
      list.push({
        id: s.id,
        name: s.name,
        semester: s.semester,
        branchId: s.branchId,
        academicYearId: s.academicYearId,
        yearOfStudyId: s.yearOfStudyId,
        semesterId: s.semesterId,
        active: s.active,
        academicYear: s.ayId ? { id: s.ayId, label: s.ayLabel! } : null,
        yearOfStudy: s.yosId ? { id: s.yosId, number: s.yosNumber!, name: s.yosName! } : null,
        semesterRef: s.semId ? { id: s.semId, number: s.semNumber!, name: s.semName! } : null,
        classTeacherAssignments: ctBySection.get(s.id) ?? [],
        _count: {
          studentAssignments: s.studentCount,
          sectionSubjects: s.subjectCount,
          subjectFacultyAssignments: s.facultyCount
        }
      });
      sectionsByBranch.set(s.branchId, list);
    }

    const branchesByDept = new Map<string, unknown[]>();
    for (const b of branches) {
      const list = branchesByDept.get(b.departmentId) ?? [];
      list.push({ ...b, sections: sectionsByBranch.get(b.id) ?? [] });
      branchesByDept.set(b.departmentId, list);
    }

    const subjectsByDept = new Map<string, typeof subjects>();
    for (const sub of subjects) {
      const list = subjectsByDept.get(sub.departmentId) ?? [];
      list.push(sub);
      subjectsByDept.set(sub.departmentId, list);
    }

    const semByYos = new Map<string, typeof semesters>();
    for (const sem of semesters) {
      const list = semByYos.get(sem.yearOfStudyId) ?? [];
      list.push(sem);
      semByYos.set(sem.yearOfStudyId, list);
    }

    const yosByYear = new Map<string, (typeof yearsOfStudy[number] & { semesters: typeof semesters })[]>();
    for (const yos of yearsOfStudy) {
      const list = yosByYear.get(yos.academicYearId) ?? [];
      list.push({ ...yos, semesters: semByYos.get(yos.id) ?? [] });
      yosByYear.set(yos.academicYearId, list);
    }

    const compByScheme = new Map<string, unknown[]>();
    for (const c of schemeComponents) {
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

    return {
      institutions,
      departments: departments.map(d => ({
        ...d,
        branches: branchesByDept.get(d.id) ?? [],
        subjects: subjectsByDept.get(d.id) ?? []
      })),
      academicYears: years.map(y => ({
        ...y,
        yearsOfStudy: yosByYear.get(y.id) ?? []
      })),
      evaluationPeriods: periods,
      categories,
      schemes: schemes.map(s => ({ ...s, components: compByScheme.get(s.id) ?? [] })),
      rankingConfigs
    };
  }

  @Get('academics/departments')
  async departments(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const params: unknown[] = [];
    const where = !institution(actor) && actor.departmentId ? `WHERE d."id" = $${params.push(actor.departmentId)}` : '';
    const rows = await this.db.queryAll<{
      id: string; code: string; name: string; institutionId: string | null;
      branchesCount: number; usersCount: number; coursesCount: number; subjectsCount: number;
    }>(
      `SELECT d."id", d."code", d."name", d."institution_id" AS "institutionId",
              (SELECT COUNT(*)::int FROM "Branch" b WHERE b."departmentId" = d."id") AS "branchesCount",
              (SELECT COUNT(*)::int FROM "User" u WHERE u."departmentId" = d."id") AS "usersCount",
              (SELECT COUNT(*)::int FROM "Course" c WHERE c."departmentId" = d."id") AS "coursesCount",
              (SELECT COUNT(*)::int FROM "subjects" s WHERE s."department_id" = d."id") AS "subjectsCount"
       FROM "Department" d ${where} ORDER BY d."name" ASC`,
      params
    );
    return rows.map(d => ({
      id: d.id,
      code: d.code,
      name: d.name,
      institutionId: d.institutionId,
      _count: {
        branches: d.branchesCount,
        users: d.usersCount,
        courses: d.coursesCount,
        subjects: d.subjectsCount
      }
    }));
  }

  @Post('academics/departments')
  async createDepartment(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL')) throw new ForbiddenException();
    const data = input(z.object({ name: z.string().trim().min(2).max(120), code: z.string().trim().min(1).max(24).toUpperCase() }), body);
    const inst = await this.db.queryOne<{ id: string }>(`SELECT "id" FROM "institutions" ORDER BY "created_at" ASC LIMIT 1`);
    const dept = await this.db.queryOne<{ id: string; name: string; code: string; institutionId: string | null }>(
      `INSERT INTO "Department" ("id", "name", "code", "institution_id") VALUES ($1, $2, $3, $4)
       RETURNING "id", "name", "code", "institution_id" AS "institutionId"`,
      [randomUUID(), data.name, data.code, inst?.id ?? null]
    );
    if (dept) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CREATE_DEPARTMENT', $3)`,
        [randomUUID(), actor.id, dept.id]
      );
    }
    return dept;
  }

  @Get('academics/branches')
  async branches(@Req() req: AuthRequest, @Query('departmentId') departmentId?: string) {
    const actor = userFrom(req);
    const params: unknown[] = [];
    const targetDept = departmentId ? input(identifier, departmentId) : (!institution(actor) && actor.departmentId ? actor.departmentId : null);
    const where = targetDept ? `WHERE b."departmentId" = $${params.push(targetDept)}` : '';
    const [branches, sections] = await Promise.all([
      this.db.queryAll<{
        id: string; name: string; departmentId: string; parentId: string | null; code: string | null;
        deptId: string; deptName: string; deptCode: string;
      }>(
        `SELECT b."id", b."name", b."departmentId", b."parentId", b."code",
                d."id" AS "deptId", d."name" AS "deptName", d."code" AS "deptCode"
         FROM "Branch" b
         JOIN "Department" d ON d."id" = b."departmentId"
         ${where}
         ORDER BY b."name" ASC`,
        params
      ),
      this.db.queryAll<{ id: string; name: string; semester: string; branchId: string }>(
        `SELECT "id", "name", "semester", "branchId" FROM "AcademicSection" ORDER BY "semester" ASC, "name" ASC`
      )
    ]);
    const secByBranch = new Map<string, typeof sections>();
    for (const s of sections) {
      const list = secByBranch.get(s.branchId) ?? [];
      list.push(s);
      secByBranch.set(s.branchId, list);
    }
    return branches.map(b => ({
      id: b.id,
      name: b.name,
      departmentId: b.departmentId,
      parentId: b.parentId,
      code: b.code,
      department: { id: b.deptId, name: b.deptName, code: b.deptCode },
      sections: secByBranch.get(b.id) ?? []
    }));
  }

  @Post('academics/branches')
  async createBranch(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      departmentId: identifier,
      name: z.string().trim().min(1).max(120),
      code: z.string().trim().max(24).optional().default(''),
      parentId: z.union([identifier, z.literal('')]).optional()
    }), body);
    await this.scopeService.assertDepartmentAuthority(actor, data.departmentId);
    if (data.parentId) {
      const parent = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "Branch" WHERE "id" = $1 AND "departmentId" = $2 AND "parentId" IS NULL`,
        [data.parentId, data.departmentId]
      );
      if (!parent) throw new BadRequestException('Parent branch must belong to the same department');
    }
    const branch = await this.db.queryOne<{ id: string; departmentId: string; name: string; code: string | null; parentId: string | null }>(
      `INSERT INTO "Branch" ("id", "departmentId", "name", "code", "parentId") VALUES ($1, $2, $3, $4, $5)
       RETURNING "id", "departmentId", "name", "code", "parentId"`,
      [randomUUID(), data.departmentId, data.name, data.code || null, data.parentId || null]
    );
    if (branch) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CREATE_BRANCH', $3)`,
        [randomUUID(), actor.id, branch.id]
      );
    }
    return branch;
  }

  @Get('academics/years')
  async years() {
    const [years, yos, sems, periods] = await Promise.all([
      this.db.queryAll<{ id: string; institutionId: string; label: string; startDate: Date; endDate: Date; active: boolean }>(
        `SELECT "id", "institution_id" AS "institutionId", "label", "start_date" AS "startDate", "end_date" AS "endDate", "active"
         FROM "academic_years" ORDER BY "label" DESC`
      ),
      this.db.queryAll<{ id: string; academicYearId: string; number: number; name: string }>(
        `SELECT "id", "academic_year_id" AS "academicYearId", "number", "name" FROM "years_of_study" ORDER BY "number" ASC`
      ),
      this.db.queryAll<{ id: string; yearOfStudyId: string; number: number; name: string; active: boolean }>(
        `SELECT "id", "year_of_study_id" AS "yearOfStudyId", "number", "name", "active" FROM "semesters" ORDER BY "number" ASC`
      ),
      this.db.queryAll<{
        id: string; academicYearId: string; semesterId: string | null; name: string; kind: string;
        startDate: Date; endDate: Date; active: boolean;
      }>(
        `SELECT "id", "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId", "name", "kind",
                "start_date" AS "startDate", "end_date" AS "endDate", "active"
         FROM "academic_periods" ORDER BY "start_date" DESC`
      )
    ]);

    const semByYos = new Map<string, typeof sems>();
    for (const s of sems) {
      const list = semByYos.get(s.yearOfStudyId) ?? [];
      list.push(s);
      semByYos.set(s.yearOfStudyId, list);
    }
    const yosByYear = new Map<string, (typeof yos[number] & { semesters: typeof sems })[]>();
    for (const y of yos) {
      const list = yosByYear.get(y.academicYearId) ?? [];
      list.push({ ...y, semesters: semByYos.get(y.id) ?? [] });
      yosByYear.set(y.academicYearId, list);
    }
    const periodsByYear = new Map<string, typeof periods>();
    for (const p of periods) {
      const list = periodsByYear.get(p.academicYearId) ?? [];
      list.push(p);
      periodsByYear.set(p.academicYearId, list);
    }
    return years.map(y => ({
      ...y,
      yearsOfStudy: yosByYear.get(y.id) ?? [],
      periods: periodsByYear.get(y.id) ?? []
    }));
  }

  @Post('academics/years')
  async createYear(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL')) throw new ForbiddenException();
    const data = input(z.object({
      label: z.string().trim().min(4).max(32),
      startDate: z.string().datetime({ offset: true }),
      endDate: z.string().datetime({ offset: true })
    }), body);
    const inst = await this.db.queryOne<{ id: string }>(`SELECT "id" FROM "institutions" ORDER BY "created_at" ASC LIMIT 1`);
    if (!inst) throw new NotFoundException('Institution not configured');
    return this.db.transaction(async tx => {
      const year = await tx.queryOne<{ id: string; institutionId: string; label: string; startDate: Date; endDate: Date; active: boolean }>(
        `INSERT INTO "academic_years" ("id", "institution_id", "label", "start_date", "end_date", "active")
         VALUES ($1, $2, $3, $4, $5, TRUE)
         RETURNING "id", "institution_id" AS "institutionId", "label", "start_date" AS "startDate", "end_date" AS "endDate", "active"`,
        [randomUUID(), inst.id, data.label, new Date(data.startDate), new Date(data.endDate)]
      );
      if (!year) throw new BadRequestException('Failed to create academic year');

      const y1Id = randomUUID();
      const y2Id = randomUUID();
      const y3Id = randomUUID();
      await tx.execute(
        `INSERT INTO "years_of_study" ("id", "academic_year_id", "number", "name") VALUES
         ($1, $4, 1, 'First Year'),
         ($2, $4, 2, 'Second Year'),
         ($3, $4, 3, 'Third Year')`,
        [y1Id, y2Id, y3Id, year.id]
      );
      await tx.execute(
        `INSERT INTO "semesters" ("id", "year_of_study_id", "number", "name") VALUES
         ($1, $6, 1, 'First year (Semesters 1 and 2)'),
         ($2, $7, 3, 'Semester 3'),
         ($3, $7, 4, 'Semester 4'),
         ($4, $8, 5, 'Semester 5'),
         ($5, $8, 6, 'Semester 6')`,
        [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), y1Id, y2Id, y3Id]
      );
      return year;
    });
  }

  @Get('academics/periods')
  async periods() {
    const rows = await this.db.queryAll<{
      id: string; academicYearId: string | null; semesterId: string | null; sectionId: string | null;
      academicPeriodId: string | null; name: string; scheduleType: PhysicalNoteSchedule;
      startDate: Date; endDate: Date; expectedDate: Date | null; isPublished: boolean; locked: boolean; createdAt: Date;
      ayId: string | null; ayLabel: string | null; semId: string | null; semName: string | null;
    }>(
      `SELECT ep."id", ep."academic_year_id" AS "academicYearId", ep."semester_id" AS "semesterId",
              ep."section_id" AS "sectionId", ep."academic_period_id" AS "academicPeriodId", ep."name",
              ep."schedule_type" AS "scheduleType", ep."start_date" AS "startDate", ep."end_date" AS "endDate",
              ep."expected_date" AS "expectedDate", ep."is_published" AS "isPublished", ep."locked", ep."created_at" AS "createdAt",
              ay."id" AS "ayId", ay."label" AS "ayLabel", sem."id" AS "semId", sem."name" AS "semName"
       FROM "evaluation_periods" ep
       LEFT JOIN "academic_years" ay ON ay."id" = ep."academic_year_id"
       LEFT JOIN "semesters" sem ON sem."id" = ep."semester_id"
       ORDER BY ep."start_date" DESC, ep."name" ASC`
    );
    return rows.map(r => ({
      id: r.id,
      academicYearId: r.academicYearId,
      semesterId: r.semesterId,
      sectionId: r.sectionId,
      academicPeriodId: r.academicPeriodId,
      name: r.name,
      scheduleType: r.scheduleType,
      startDate: r.startDate,
      endDate: r.endDate,
      expectedDate: r.expectedDate,
      isPublished: r.isPublished,
      locked: r.locked,
      createdAt: r.createdAt,
      academicYear: r.ayId ? { id: r.ayId, label: r.ayLabel! } : null,
      semester: r.semId ? { id: r.semId, name: r.semName! } : null
    }));
  }

  @Post('academics/periods')
  async createPeriod(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD', 'LECTURER')) throw new ForbiddenException();
    const data = input(z.object({
      name: z.string().trim().min(2).max(120),
      academicYearId: identifier.optional(),
      semesterId: identifier.optional(),
      sectionId: identifier.optional(),
      scheduleType: z.enum(PHYSICAL_NOTE_SCHEDULES).default('DAILY'),
      startDate: z.string().datetime({ offset: true }),
      endDate: z.string().datetime({ offset: true }),
      expectedDate: z.string().datetime({ offset: true }).optional()
    }), body);
    return this.db.queryOne(
      `INSERT INTO "evaluation_periods" (
         "id", "name", "academic_year_id", "semester_id", "section_id", "schedule_type", "start_date", "end_date", "expected_date"
       ) VALUES ($1, $2, $3, $4, $5, $6::"PhysicalNoteSchedule", $7, $8, $9)
       RETURNING "id", "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId", "section_id" AS "sectionId",
                 "name", "schedule_type" AS "scheduleType", "start_date" AS "startDate", "end_date" AS "endDate",
                 "expected_date" AS "expectedDate", "is_published" AS "isPublished", "locked", "created_at" AS "createdAt"`,
      [
        randomUUID(),
        data.name,
        data.academicYearId ?? null,
        data.semesterId ?? null,
        data.sectionId ?? null,
        data.scheduleType,
        new Date(data.startDate),
        new Date(data.endDate),
        data.expectedDate ? new Date(data.expectedDate) : null
      ]
    );
  }

  @Get('academics/sections')
  async sections(@Req() req: AuthRequest, @Query('departmentId') departmentId?: string, @Query('branchId') branchId?: string) {
    const actor = userFrom(req);
    const isInst = institution(actor);
    const isHod = has(actor, 'HOD') && Boolean(actor.departmentId);
    const ctx = isInst || isHod ? null : await this.scopeService.getActorAcademicContext(actor);
    const allowedSectionIds = ctx
      ? [
          ...new Set([
            ...ctx.classTeacherSectionIds,
            ...ctx.subjectAllocations.map(a => a.sectionId),
            ...ctx.labAllocations.map(a => a.sectionId),
            ...(ctx.studentSectionId ? [ctx.studentSectionId] : [])
          ])
        ]
      : [];

    const params: unknown[] = [];
    const clauses: string[] = [];
    if (branchId) clauses.push(`s."branchId" = $${params.push(input(identifier, branchId))}`);
    if (departmentId) clauses.push(`b."departmentId" = $${params.push(input(identifier, departmentId))}`);
    if (!isInst) {
      if (isHod && actor.departmentId) {
        clauses.push(`b."departmentId" = $${params.push(actor.departmentId)}`);
      } else if (allowedSectionIds.length > 0) {
        clauses.push(`s."id" = ANY($${params.push(allowedSectionIds)}::text[])`);
      } else if (actor.departmentId) {
        clauses.push(`b."departmentId" = $${params.push(actor.departmentId)}`);
      } else {
        clauses.push('FALSE');
      }
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    const [rows, classTeachers] = await Promise.all([
      this.db.queryAll<{
        id: string; name: string; semester: string; branchId: string;
        academicYearId: string | null; yearOfStudyId: string | null; semesterId: string | null; active: boolean;
        bId: string; bName: string; bDeptId: string; bParentId: string | null; bCode: string | null;
        dId: string; dCode: string; dName: string;
        ayId: string | null; ayLabel: string | null;
        yosId: string | null; yosNum: number | null; yosName: string | null;
        semId: string | null; semNum: number | null; semName: string | null;
        studentCount: number; subjectCount: number;
      }>(
        `SELECT s."id", s."name", s."semester", s."branchId",
                s."academic_year_id" AS "academicYearId", s."year_of_study_id" AS "yearOfStudyId", s."semester_id" AS "semesterId", s."active",
                b."id" AS "bId", b."name" AS "bName", b."departmentId" AS "bDeptId", b."parentId" AS "bParentId", b."code" AS "bCode",
                d."id" AS "dId", d."code" AS "dCode", d."name" AS "dName",
                ay."id" AS "ayId", ay."label" AS "ayLabel",
                yos."id" AS "yosId", yos."number" AS "yosNum", yos."name" AS "yosName",
                sem."id" AS "semId", sem."number" AS "semNum", sem."name" AS "semName",
                (SELECT COUNT(*)::int FROM "student_section_assignments" ssa WHERE ssa."section_id" = s."id" AND ssa."active" = TRUE) AS "studentCount",
                (SELECT COUNT(*)::int FROM "section_subjects" ss WHERE ss."section_id" = s."id" AND ss."active" = TRUE) AS "subjectCount"
         FROM "AcademicSection" s
         JOIN "Branch" b ON b."id" = s."branchId"
         JOIN "Department" d ON d."id" = b."departmentId"
         LEFT JOIN "academic_years" ay ON ay."id" = s."academic_year_id"
         LEFT JOIN "years_of_study" yos ON yos."id" = s."year_of_study_id"
         LEFT JOIN "semesters" sem ON sem."id" = s."semester_id"
         ${whereSql}
         ORDER BY s."semester" ASC, s."name" ASC`,
        params
      ),
      this.db.queryAll<{
        id: string; sectionId: string; lecturerId: string; active: boolean;
        uId: string; uName: string; uEmpId: string | null;
      }>(
        `SELECT cta."id", cta."section_id" AS "sectionId", cta."lecturer_id" AS "lecturerId", cta."active",
                u."id" AS "uId", u."name" AS "uName", u."employeeId" AS "uEmpId"
         FROM "class_teacher_assignments" cta
         JOIN "User" u ON u."id" = cta."lecturer_id"
         WHERE cta."active" = TRUE`
      )
    ]);

    const ctMap = new Map<string, unknown[]>();
    for (const ct of classTeachers) {
      const list = ctMap.get(ct.sectionId) ?? [];
      list.push({
        id: ct.id,
        sectionId: ct.sectionId,
        lecturerId: ct.lecturerId,
        active: ct.active,
        lecturer: { id: ct.uId, name: ct.uName, employeeId: ct.uEmpId }
      });
      ctMap.set(ct.sectionId, list);
    }

    return rows.map(r => ({
      id: r.id,
      name: r.name,
      semester: r.semester,
      branchId: r.branchId,
      academicYearId: r.academicYearId,
      yearOfStudyId: r.yearOfStudyId,
      semesterId: r.semesterId,
      active: r.active,
      branch: {
        id: r.bId,
        name: r.bName,
        departmentId: r.bDeptId,
        parentId: r.bParentId,
        code: r.bCode,
        department: { id: r.dId, code: r.dCode, name: r.dName }
      },
      academicYear: r.ayId ? { id: r.ayId, label: r.ayLabel! } : null,
      yearOfStudy: r.yosId ? { id: r.yosId, number: r.yosNum!, name: r.yosName! } : null,
      semesterRef: r.semId ? { id: r.semId, number: r.semNum!, name: r.semName! } : null,
      classTeacherAssignments: ctMap.get(r.id) ?? [],
      _count: { studentAssignments: r.studentCount, sectionSubjects: r.subjectCount }
    }));
  }

  @Post('academics/sections')
  async createSection(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      branchId: identifier,
      academicYearId: identifier.optional(),
      semesterId: identifier.optional(),
      semester: z.string().trim().min(1).max(80).optional(),
      name: z.string().trim().min(1).max(60)
    }), body);
    const branch = await this.db.queryOne<{ id: string; departmentId: string }>(
      `SELECT "id", "departmentId" FROM "Branch" WHERE "id" = $1`,
      [data.branchId]
    );
    if (!branch) throw new NotFoundException('Branch not found');
    await this.scopeService.assertDepartmentAuthority(actor, branch.departmentId);

    const sem = data.semesterId
      ? await this.db.queryOne<{ id: string; name: string; yearOfStudyId: string; academicYearId: string }>(
          `SELECT s."id", s."name", s."year_of_study_id" AS "yearOfStudyId", yos."academic_year_id" AS "academicYearId"
           FROM "semesters" s JOIN "years_of_study" yos ON yos."id" = s."year_of_study_id"
           WHERE s."id" = $1`,
          [data.semesterId]
        )
      : null;
    const semesterName = sem?.name ?? data.semester ?? 'Semester 3';
    const yearOfStudyId = sem?.yearOfStudyId ?? null;
    const academicYearId = data.academicYearId ?? sem?.academicYearId
      ?? (await this.db.queryOne<{ id: string }>(`SELECT "id" FROM "academic_years" WHERE "active" = TRUE LIMIT 1`))?.id
      ?? null;

    const section = await this.db.queryOne<{ id: string; branchId: string; name: string; semester: string }>(
      `INSERT INTO "AcademicSection" ("id", "branchId", "name", "semester", "academic_year_id", "year_of_study_id", "semester_id")
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING "id", "branchId", "name", "semester", "academic_year_id" AS "academicYearId",
                 "year_of_study_id" AS "yearOfStudyId", "semester_id" AS "semesterId"`,
      [randomUUID(), data.branchId, data.name, semesterName, academicYearId, yearOfStudyId, sem?.id ?? null]
    );
    if (section) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CREATE_SECTION', $3)`,
        [randomUUID(), actor.id, section.id]
      );
    }
    return section;
  }

  private async resolvePromotionTarget(
    tx: QueryClient,
    section: {
      id: string; name: string; semester: string; branchId: string;
      academicYearId: string | null; yearOfStudyId: string | null; semesterId: string | null;
      semNum: number | null; yosNum: number | null;
    },
    opts: { promotionType: 'NEXT_SEMESTER' | 'NEXT_YEAR' | 'CUSTOM'; targetAcademicYearId?: string; targetSemesterId?: string }
  ): Promise<{ id: string; number: number; name: string; yearOfStudyId: string; yosNumber: number; academicYearId: string; ayLabel: string } | { skippedReason: string }> {
    if (opts.promotionType === 'CUSTOM') {
      if (!opts.targetSemesterId) {
        throw new BadRequestException('Select a target semester for custom promotion');
      }
      const chosen = await tx.queryOne<{
        id: string; number: number; name: string; yearOfStudyId: string; yosNumber: number; academicYearId: string; ayLabel: string;
      }>(
        `SELECT s."id", s."number", s."name", yos."id" AS "yearOfStudyId", yos."number" AS "yosNumber",
                ay."id" AS "academicYearId", ay."label" AS "ayLabel"
         FROM "semesters" s
         JOIN "years_of_study" yos ON yos."id" = s."year_of_study_id"
         JOIN "academic_years" ay ON ay."id" = yos."academic_year_id"
         WHERE s."id" = $1`,
        [opts.targetSemesterId]
      );
      if (!chosen) throw new NotFoundException('Target semester not found');
      return chosen;
    }

    const fallbackAy = await tx.queryOne<{ id: string }>(
      `SELECT "id" FROM "academic_years" ORDER BY "active" DESC, "label" DESC LIMIT 1`
    );
    const targetAyId = opts.targetAcademicYearId ?? section.academicYearId ?? fallbackAy?.id;
    if (!targetAyId) {
      return { skippedReason: 'No academic year configured' };
    }

    const candidates = await tx.queryAll<{
      id: string; number: number; name: string; yearOfStudyId: string; yosNumber: number; academicYearId: string; ayLabel: string;
    }>(
      `SELECT s."id", s."number", s."name", yos."id" AS "yearOfStudyId", yos."number" AS "yosNumber",
              ay."id" AS "academicYearId", ay."label" AS "ayLabel"
       FROM "semesters" s
       JOIN "years_of_study" yos ON yos."id" = s."year_of_study_id"
       JOIN "academic_years" ay ON ay."id" = yos."academic_year_id"
       WHERE ay."id" = $1
       ORDER BY yos."number" ASC, s."number" ASC`,
      [targetAyId]
    );
    if (!candidates.length) {
      return { skippedReason: 'Target academic year has no semesters configured' };
    }

    let currentSemNum = section.semNum;
    if (currentSemNum === null) {
      const m = section.semester.match(/(\d+)/);
      if (m) currentSemNum = Number(m[1]);
      else if (/first/i.test(section.semester)) currentSemNum = 1;
      else if (/second/i.test(section.semester)) currentSemNum = 3;
      else if (/third|final/i.test(section.semester)) currentSemNum = 5;
      else currentSemNum = 0;
    }
    const currentYosNum = section.yosNum ?? (currentSemNum <= 2 ? 1 : currentSemNum <= 4 ? 2 : 3);

    if (opts.promotionType === 'NEXT_YEAR') {
      const next = candidates.find(c => c.yosNumber > currentYosNum);
      if (!next) {
        return { skippedReason: 'Already at the final year of study' };
      }
      return next;
    }

    const nextSem = candidates.find(c => c.number > currentSemNum);
    if (!nextSem) {
      return { skippedReason: 'Already at the final semester' };
    }
    return nextSem;
  }

  private async promoteSingleSectionTx(
    tx: QueryClient,
    actor: Actor,
    section: {
      id: string; name: string; semester: string; branchId: string; departmentId: string;
      academicYearId: string | null; yearOfStudyId: string | null; semesterId: string | null;
      semNum: number | null; yosNum: number | null;
    },
    opts: {
      promotionType: 'NEXT_SEMESTER' | 'NEXT_YEAR' | 'CUSTOM';
      targetAcademicYearId?: string;
      targetSemesterId?: string;
      mode: 'rollover' | 'in_place';
      copyClassTeacher: boolean;
      deactivateSourceSection: boolean;
    }
  ) {
    const resolved = await this.resolvePromotionTarget(tx, section, opts);
    if ('skippedReason' in resolved) {
      return {
        skipped: true as const,
        sourceSectionId: section.id,
        sectionName: section.name,
        sourceSemester: section.semester,
        reason: resolved.skippedReason
      };
    }
    if (section.semester === resolved.name && (section.academicYearId ?? resolved.academicYearId) === resolved.academicYearId && section.semesterId === resolved.id) {
      return {
        skipped: true as const,
        sourceSectionId: section.id,
        sectionName: section.name,
        sourceSemester: section.semester,
        reason: `Section ${section.name} is already in ${resolved.name}`
      };
    }

    const studentRows = await tx.queryAll<{ id: string }>(
      `SELECT DISTINCT u."id"
       FROM "User" u
       WHERE 'STUDENT'::"Role" = ANY(u."roles")
         AND (
           u."sectionId" = $1
           OR EXISTS (SELECT 1 FROM "student_section_assignments" ssa WHERE ssa."student_id" = u."id" AND ssa."section_id" = $1 AND ssa."active" = TRUE)
         )`,
      [section.id]
    );
    const studentIds = studentRows.map(r => r.id);

    let destSectionId = section.id;
    let createdNewSection = false;

    if (opts.mode === 'in_place') {
      const collision = await tx.queryOne<{ id: string }>(
        `SELECT "id" FROM "AcademicSection"
         WHERE "branchId" = $1 AND "semester" = $2 AND "name" = $3 AND "id" <> $4`,
        [section.branchId, resolved.name, section.name, section.id]
      );
      if (collision) {
        throw new ConflictException(`Section "${section.name}" already exists in ${resolved.name}. Use Rollover mode to merge students safely.`);
      }
      await tx.execute(
        `UPDATE "AcademicSection"
         SET "semester" = $2, "academic_year_id" = $3, "year_of_study_id" = $4, "semester_id" = $5, "active" = TRUE
         WHERE "id" = $1`,
        [section.id, resolved.name, resolved.academicYearId, resolved.yearOfStudyId, resolved.id]
      );
      await tx.execute(
        `UPDATE "student_section_assignments"
         SET "academic_year_id" = $2, "semester_id" = $3
         WHERE "section_id" = $1 AND "active" = TRUE`,
        [section.id, resolved.academicYearId, resolved.id]
      );
    } else {
      const existing = await tx.queryOne<{ id: string }>(
        `SELECT "id" FROM "AcademicSection" WHERE "branchId" = $1 AND "semester" = $2 AND "name" = $3 LIMIT 1`,
        [section.branchId, resolved.name, section.name]
      );
      if (existing) {
        destSectionId = existing.id;
        await tx.execute(
          `UPDATE "AcademicSection"
           SET "academic_year_id" = $2, "year_of_study_id" = $3, "semester_id" = $4, "active" = TRUE
           WHERE "id" = $1`,
          [destSectionId, resolved.academicYearId, resolved.yearOfStudyId, resolved.id]
        );
      } else {
        destSectionId = randomUUID();
        createdNewSection = true;
        await tx.execute(
          `INSERT INTO "AcademicSection" ("id", "branchId", "name", "semester", "academic_year_id", "year_of_study_id", "semester_id", "active")
           VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)`,
          [destSectionId, section.branchId, section.name, resolved.name, resolved.academicYearId, resolved.yearOfStudyId, resolved.id]
        );
      }

      if (destSectionId !== section.id && studentIds.length > 0) {
        await tx.execute(
          `UPDATE "student_section_assignments"
           SET "active" = FALSE, "end_date" = NOW()
           WHERE "student_id" = ANY($1::text[]) AND "active" = TRUE`,
          [studentIds]
        );
        await tx.execute(
          `INSERT INTO "student_section_assignments" ("id", "student_id", "section_id", "academic_year_id", "semester_id", "active", "assigned_by_id")
           SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[], $7::text[])`,
          [
            studentIds.map(() => randomUUID()),
            studentIds,
            studentIds.map(() => destSectionId),
            studentIds.map(() => resolved.academicYearId),
            studentIds.map(() => resolved.id),
            studentIds.map(() => true),
            studentIds.map(() => actor.id)
          ]
        );
        await tx.execute(
          `UPDATE "User" SET "sectionId" = $1 WHERE "id" = ANY($2::text[])`,
          [destSectionId, studentIds]
        );
      }

      if (opts.copyClassTeacher && destSectionId !== section.id) {
        const destTeacher = await tx.queryOne<{ id: string }>(
          `SELECT "id" FROM "class_teacher_assignments" WHERE "section_id" = $1 AND "active" = TRUE LIMIT 1`,
          [destSectionId]
        );
        if (!destTeacher) {
          const srcTeacher = await tx.queryOne<{ lecturerId: string }>(
            `SELECT "lecturer_id" AS "lecturerId" FROM "class_teacher_assignments" WHERE "section_id" = $1 AND "active" = TRUE LIMIT 1`,
            [section.id]
          );
          if (srcTeacher) {
            await tx.execute(
              `INSERT INTO "class_teacher_assignments" ("id", "section_id", "lecturer_id", "academic_year_id", "active", "assigned_by_id")
               VALUES ($1, $2, $3, $4, TRUE, $5)`,
              [randomUUID(), destSectionId, srcTeacher.lecturerId, resolved.academicYearId, actor.id]
            );
          }
        }
      }

      // Auto-link department subjects matching destination semester if destination section has no subjects yet
      const destSubjectCount = await tx.queryOne<{ cnt: number }>(
        `SELECT COUNT(*)::int AS "cnt" FROM "section_subjects" WHERE "section_id" = $1 AND "active" = TRUE`,
        [destSectionId]
      );
      if ((destSubjectCount?.cnt ?? 0) === 0) {
        const matchingSubjects = await tx.queryAll<{ id: string; maxMarks: number }>(
          `SELECT "id", "max_marks" AS "maxMarks"
           FROM "subjects"
           WHERE "department_id" = $1
             AND ("branch_id" IS NULL OR "branch_id" = $2)
             AND "semester_id" = $3`,
          [section.departmentId, section.branchId, resolved.id]
        );
        if (matchingSubjects.length > 0) {
          await tx.execute(
            `INSERT INTO "section_subjects" ("id", "section_id", "subject_id", "max_marks", "active")
             SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::int[], $5::boolean[])
             ON CONFLICT ("section_id", "subject_id") DO NOTHING`,
            [
              matchingSubjects.map(() => randomUUID()),
              matchingSubjects.map(() => destSectionId),
              matchingSubjects.map(s => s.id),
              matchingSubjects.map(s => s.maxMarks),
              matchingSubjects.map(() => true)
            ]
          );
        }
      }

      if (opts.deactivateSourceSection && destSectionId !== section.id) {
        await tx.execute(`UPDATE "AcademicSection" SET "active" = FALSE WHERE "id" = $1`, [section.id]);
      }
    }

    await tx.execute(
      `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, $3, $4)`,
      [randomUUID(), actor.id, `PROMOTE_SECTION_${opts.promotionType}_TO_${resolved.name.toUpperCase()}`, destSectionId]
    );

    return {
      skipped: false as const,
      sourceSectionId: section.id,
      destinationSectionId: destSectionId,
      sectionName: section.name,
      fromSemester: section.semester,
      toSemester: resolved.name,
      toAcademicYear: resolved.ayLabel,
      promotedStudentsCount: studentIds.length,
      createdNewSection,
      mode: opts.mode
    };
  }

  @Post('academics/sections/:id/promote')
  async promoteSection(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    const data = input(z.object({
      promotionType: z.enum(['NEXT_SEMESTER', 'NEXT_YEAR', 'CUSTOM']).default('NEXT_SEMESTER'),
      targetAcademicYearId: identifier.optional(),
      targetSemesterId: identifier.optional(),
      mode: z.enum(['rollover', 'in_place']).default('rollover'),
      copyClassTeacher: z.boolean().default(true),
      deactivateSourceSection: z.boolean().default(false)
    }), body ?? {});

    return this.db.transaction(async tx => {
      const sec = await tx.queryOne<{
        id: string; name: string; semester: string; branchId: string; departmentId: string;
        academicYearId: string | null; yearOfStudyId: string | null; semesterId: string | null;
        semNum: number | null; yosNum: number | null;
      }>(
        `SELECT s."id", s."name", s."semester", s."branchId", b."departmentId",
                s."academic_year_id" AS "academicYearId", s."year_of_study_id" AS "yearOfStudyId", s."semester_id" AS "semesterId",
                sem."number" AS "semNum", yos."number" AS "yosNum"
         FROM "AcademicSection" s
         JOIN "Branch" b ON b."id" = s."branchId"
         LEFT JOIN "semesters" sem ON sem."id" = s."semester_id"
         LEFT JOIN "years_of_study" yos ON yos."id" = COALESCE(sem."year_of_study_id", s."year_of_study_id")
         WHERE s."id" = $1`,
        [sectionId]
      );
      if (!sec) throw new NotFoundException('Section not found');
      await this.scopeService.assertDepartmentAuthority(actor, sec.departmentId);

      const res = await this.promoteSingleSectionTx(tx, actor, sec, {
        promotionType: data.promotionType ?? 'NEXT_SEMESTER',
        targetAcademicYearId: data.targetAcademicYearId,
        targetSemesterId: data.targetSemesterId,
        mode: data.mode ?? 'rollover',
        copyClassTeacher: data.copyClassTeacher ?? true,
        deactivateSourceSection: data.deactivateSourceSection ?? false
      });
      if (res.skipped) {
        throw new BadRequestException(res.reason);
      }
      return res;
    });
  }

  @Post('academics/branches/:id/promote')
  async promoteBranch(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const branchId = input(identifier, id);
    const data = input(z.object({
      promotionType: z.enum(['NEXT_SEMESTER', 'NEXT_YEAR', 'CUSTOM']).default('NEXT_SEMESTER'),
      targetAcademicYearId: identifier.optional(),
      targetSemesterId: identifier.optional(),
      sourceSemesterId: identifier.optional(),
      includeSubBranches: z.boolean().default(true),
      mode: z.enum(['rollover', 'in_place']).default('rollover'),
      copyClassTeacher: z.boolean().default(true),
      deactivateSourceSection: z.boolean().default(false)
    }), body ?? {});

    return this.db.transaction(async tx => {
      const branch = await tx.queryOne<{ id: string; name: string; departmentId: string }>(
        `SELECT "id", "name", "departmentId" FROM "Branch" WHERE "id" = $1`,
        [branchId]
      );
      if (!branch) throw new NotFoundException('Branch not found');
      await this.scopeService.assertDepartmentAuthority(actor, branch.departmentId);

      const params: unknown[] = [branchId];
      const branchClause = data.includeSubBranches
        ? `(s."branchId" = $1 OR b."parentId" = $1)`
        : `s."branchId" = $1`;
      const semClause = data.sourceSemesterId
        ? ` AND s."semester_id" = $${params.push(data.sourceSemesterId)}`
        : '';

      const sections = await tx.queryAll<{
        id: string; name: string; semester: string; branchId: string; departmentId: string;
        academicYearId: string | null; yearOfStudyId: string | null; semesterId: string | null;
        semNum: number | null; yosNum: number | null;
      }>(
        `SELECT s."id", s."name", s."semester", s."branchId", b."departmentId",
                s."academic_year_id" AS "academicYearId", s."year_of_study_id" AS "yearOfStudyId", s."semester_id" AS "semesterId",
                sem."number" AS "semNum", yos."number" AS "yosNum"
         FROM "AcademicSection" s
         JOIN "Branch" b ON b."id" = s."branchId"
         LEFT JOIN "semesters" sem ON sem."id" = s."semester_id"
         LEFT JOIN "years_of_study" yos ON yos."id" = COALESCE(sem."year_of_study_id", s."year_of_study_id")
         WHERE ${branchClause} AND s."active" = TRUE${semClause}
         ORDER BY COALESCE(sem."number", 0) DESC, s."name" ASC`,
        params
      );
      if (!sections.length) {
        throw new NotFoundException('No active sections found in this branch matching the filter');
      }

      const promoted: Array<{
        sourceSectionId: string; destinationSectionId: string; sectionName: string;
        fromSemester: string; toSemester: string; toAcademicYear: string; promotedStudentsCount: number;
      }> = [];
      const skipped: Array<{ sourceSectionId: string; sectionName: string; sourceSemester: string; reason: string }> = [];

      for (const sec of sections) {
        const res = await this.promoteSingleSectionTx(tx, actor, sec, {
          promotionType: data.promotionType ?? 'NEXT_SEMESTER',
          targetAcademicYearId: data.targetAcademicYearId,
          targetSemesterId: data.targetSemesterId,
          mode: data.mode ?? 'rollover',
          copyClassTeacher: data.copyClassTeacher ?? true,
          deactivateSourceSection: data.deactivateSourceSection ?? false
        });
        if (res.skipped) {
          skipped.push({
            sourceSectionId: res.sourceSectionId,
            sectionName: res.sectionName,
            sourceSemester: res.sourceSemester,
            reason: res.reason
          });
        } else {
          promoted.push(res);
        }
      }

      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, $3, $4)`,
        [randomUUID(), actor.id, `PROMOTE_BRANCH_${data.promotionType}`, branchId]
      );

      return {
        branchId,
        branchName: branch.name,
        promotedCount: promoted.length,
        totalStudentsMoved: promoted.reduce((acc, p) => acc + p.promotedStudentsCount, 0),
        promoted,
        skipped
      };
    });
  }

  @Get('academics/subjects')
  async subjects(@Req() req: AuthRequest, @Query('departmentId') departmentId?: string, @Query('sectionId') sectionId?: string) {
    const actor = userFrom(req);
    const params: unknown[] = [];
    const clauses: string[] = [];
    const targetDept = departmentId
      ? input(identifier, departmentId)
      : (!institution(actor) && actor.departmentId ? actor.departmentId : null);
    if (targetDept) clauses.push(`s."department_id" = $${params.push(targetDept)}`);
    if (sectionId) {
      clauses.push(`EXISTS (SELECT 1 FROM "section_subjects" ss WHERE ss."subject_id" = s."id" AND ss."section_id" = $${params.push(input(identifier, sectionId))} AND ss."active" = TRUE)`);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    const rows = await this.db.queryAll<{
      id: string; code: string; name: string; subjectType: SubjectType; departmentId: string;
      branchId: string | null; semesterId: string | null; semesterLabel: string;
      curriculumVersion: string; unitsSummary: string; maxMarks: number; evaluationPolicy: string; createdAt: Date;
      dId: string; dCode: string; dName: string;
      bId: string | null; bName: string | null;
      semId: string | null; semName: string | null;
      courseMappingsCount: number; sectionSubjectsCount: number;
    }>(
      `SELECT s."id", s."code", s."name", s."subject_type" AS "subjectType", s."department_id" AS "departmentId",
              s."branch_id" AS "branchId", s."semester_id" AS "semesterId", s."semester_label" AS "semesterLabel",
              s."curriculum_version" AS "curriculumVersion", s."units_summary" AS "unitsSummary",
              s."max_marks" AS "maxMarks", s."evaluation_policy" AS "evaluationPolicy", s."created_at" AS "createdAt",
              d."id" AS "dId", d."code" AS "dCode", d."name" AS "dName",
              b."id" AS "bId", b."name" AS "bName",
              sem."id" AS "semId", sem."name" AS "semName",
              (SELECT COUNT(*)::int FROM "course_subjects" cs WHERE cs."subject_id" = s."id") AS "courseMappingsCount",
              (SELECT COUNT(*)::int FROM "section_subjects" ss WHERE ss."subject_id" = s."id") AS "sectionSubjectsCount"
       FROM "subjects" s
       JOIN "Department" d ON d."id" = s."department_id"
       LEFT JOIN "Branch" b ON b."id" = s."branch_id"
       LEFT JOIN "semesters" sem ON sem."id" = s."semester_id"
       ${whereSql}
       ORDER BY s."code" ASC, s."name" ASC`,
      params
    );
    if (!rows.length) return [];

    const subjectIds = rows.map(r => r.id);
    const facultyRows = await this.db.queryAll<{
      id: string; subjectId: string; facultyId: string; sectionId: string; responsibility: FacultyResponsibility;
      fId: string; fName: string; fEmpId: string | null; sId: string; sName: string;
    }>(
      `SELECT sfa."id", sfa."subject_id" AS "subjectId", sfa."faculty_id" AS "facultyId", sfa."section_id" AS "sectionId", sfa."responsibility",
              u."id" AS "fId", u."name" AS "fName", u."employeeId" AS "fEmpId", sec."id" AS "sId", sec."name" AS "sName"
       FROM "subject_faculty_assignments" sfa
       JOIN "User" u ON u."id" = sfa."faculty_id"
       JOIN "AcademicSection" sec ON sec."id" = sfa."section_id"
       WHERE sfa."active" = TRUE AND sfa."subject_id" = ANY($1::text[])`,
      [subjectIds]
    );

    const facBySubject = new Map<string, unknown[]>();
    for (const f of facultyRows) {
      const list = facBySubject.get(f.subjectId) ?? [];
      list.push({
        id: f.id,
        subjectId: f.subjectId,
        facultyId: f.facultyId,
        sectionId: f.sectionId,
        responsibility: f.responsibility,
        faculty: { id: f.fId, name: f.fName, employeeId: f.fEmpId },
        section: { id: f.sId, name: f.sName }
      });
      facBySubject.set(f.subjectId, list);
    }

    return rows.map(r => ({
      id: r.id,
      code: r.code,
      name: r.name,
      subjectType: r.subjectType,
      departmentId: r.departmentId,
      branchId: r.branchId,
      semesterId: r.semesterId,
      semesterLabel: r.semesterLabel,
      curriculumVersion: r.curriculumVersion,
      unitsSummary: r.unitsSummary,
      maxMarks: r.maxMarks,
      evaluationPolicy: r.evaluationPolicy,
      createdAt: r.createdAt,
      department: { id: r.dId, code: r.dCode, name: r.dName },
      branch: r.bId ? { id: r.bId, name: r.bName! } : null,
      semester: r.semId ? { id: r.semId, name: r.semName! } : null,
      subjectFaculty: facBySubject.get(r.id) ?? [],
      _count: { courseMappings: r.courseMappingsCount, sectionSubjects: r.sectionSubjectsCount }
    }));
  }

  @Post('academics/subjects')
  async createSubject(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      departmentId: identifier,
      branchId: identifier.optional(),
      semesterId: identifier.optional(),
      semesterLabel: z.string().trim().min(1).max(80).optional().default('Semester 3'),
      code: z.string().trim().min(1).max(30).toUpperCase(),
      name: z.string().trim().min(2).max(160),
      subjectType: z.enum(SUBJECT_TYPES).default('THEORY'),
      curriculumVersion: z.string().trim().min(1).max(32).default('v1'),
      unitsSummary: z.string().trim().max(4000).optional().default(''),
      maxMarks: z.number().int().min(1).max(1000).default(100),
      evaluationPolicy: z.string().trim().max(2000).optional().default('')
    }), body);
    await this.scopeService.assertDepartmentAuthority(actor, data.departmentId);
    const subject = await this.db.queryOne<{ id: string }>(
      `INSERT INTO "subjects" (
         "id", "department_id", "branch_id", "semester_id", "semester_label", "code", "name",
         "subject_type", "curriculum_version", "units_summary", "max_marks", "evaluation_policy"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::"SubjectType", $9, $10, $11, $12)
       RETURNING "id", "code", "name", "subject_type" AS "subjectType", "department_id" AS "departmentId",
                 "branch_id" AS "branchId", "semester_id" AS "semesterId", "semester_label" AS "semesterLabel",
                 "curriculum_version" AS "curriculumVersion", "units_summary" AS "unitsSummary",
                 "max_marks" AS "maxMarks", "evaluation_policy" AS "evaluationPolicy", "created_at" AS "createdAt"`,
      [
        randomUUID(),
        data.departmentId,
        data.branchId ?? null,
        data.semesterId ?? null,
        data.semesterLabel,
        data.code,
        data.name,
        data.subjectType,
        data.curriculumVersion,
        data.unitsSummary,
        data.maxMarks,
        data.evaluationPolicy
      ]
    );
    if (subject) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CREATE_SUBJECT', $3)`,
        [randomUUID(), actor.id, subject.id]
      );
    }
    return subject;
  }

  @Get('academics/incomplete-mappings')
  async incompleteMappings(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL', 'HOD')) throw new ForbiddenException();
    const isInst = institution(actor);
    const deptId = !isInst ? actor.departmentId : null;
    if (!isInst && !deptId) {
      return { studentsWithoutSection: [], sectionsWithoutClassTeacher: [], coursesWithoutSubject: [] };
    }

    const params = deptId ? [deptId] : [];
    const userDeptClause = deptId ? `AND u."departmentId" = $1` : '';
    const secDeptClause = deptId ? `AND b."departmentId" = $1` : '';
    const courseDeptClause = deptId ? `AND c."departmentId" = $1` : '';

    const [studentsWithoutSection, sectionsWithoutClassTeacherRaw, coursesWithoutSubject] = await Promise.all([
      this.db.queryAll<{ id: string; name: string; pin: string | null; email: string }>(
        `SELECT u."id", u."name", u."pin", u."email"
         FROM "User" u
         WHERE 'STUDENT'::"Role" = ANY(u."roles") ${userDeptClause}
           AND NOT EXISTS (SELECT 1 FROM "student_section_assignments" ssa WHERE ssa."student_id" = u."id" AND ssa."active" = TRUE)`,
        params
      ),
      this.db.queryAll<{ id: string; name: string; semester: string; branchName: string }>(
        `SELECT s."id", s."name", s."semester", b."name" AS "branchName"
         FROM "AcademicSection" s
         JOIN "Branch" b ON b."id" = s."branchId"
         WHERE NOT EXISTS (SELECT 1 FROM "class_teacher_assignments" cta WHERE cta."section_id" = s."id" AND cta."active" = TRUE)
           ${secDeptClause}`,
        params
      ),
      this.db.queryAll<{ id: string; title: string; subjectCode: string; status: string }>(
        `SELECT c."id", c."title", c."subjectCode", c."status"
         FROM "Course" c
         WHERE c."status" <> 'DELETED'::"CourseStatus" AND c."subject_id" IS NULL
           AND NOT EXISTS (SELECT 1 FROM "course_subjects" cs WHERE cs."course_id" = c."id")
           ${courseDeptClause}`,
        params
      )
    ]);

    return {
      studentsWithoutSection,
      sectionsWithoutClassTeacher: sectionsWithoutClassTeacherRaw.map(s => ({
        id: s.id,
        name: s.name,
        semester: s.semester,
        branch: { name: s.branchName }
      })),
      coursesWithoutSubject
    };
  }

  @Get('faculty/my-assignments')
  async myAssignments(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const [ctRows, sfRows, ltRows] = await Promise.all([
      this.db.queryAll<{
        id: string; sectionId: string; lecturerId: string; academicYearId: string | null; active: boolean;
        sId: string; sName: string; sSemester: string; bId: string; bName: string;
        dId: string; dCode: string; dName: string;
      }>(
        `SELECT cta."id", cta."section_id" AS "sectionId", cta."lecturer_id" AS "lecturerId", cta."academic_year_id" AS "academicYearId", cta."active",
                sec."id" AS "sId", sec."name" AS "sName", sec."semester" AS "sSemester",
                b."id" AS "bId", b."name" AS "bName", d."id" AS "dId", d."code" AS "dCode", d."name" AS "dName"
         FROM "class_teacher_assignments" cta
         JOIN "AcademicSection" sec ON sec."id" = cta."section_id"
         JOIN "Branch" b ON b."id" = sec."branchId"
         JOIN "Department" d ON d."id" = b."departmentId"
         WHERE cta."lecturer_id" = $1 AND cta."active" = TRUE`,
        [actor.id]
      ),
      this.db.queryAll<{
        id: string; facultyId: string; sectionId: string; subjectId: string; responsibility: FacultyResponsibility; active: boolean;
        sId: string; sName: string; sSemester: string; bId: string; bName: string;
        dId: string; dCode: string; dName: string;
        subId: string; subCode: string; subName: string; subType: SubjectType;
      }>(
        `SELECT sfa."id", sfa."faculty_id" AS "facultyId", sfa."section_id" AS "sectionId", sfa."subject_id" AS "subjectId", sfa."responsibility", sfa."active",
                sec."id" AS "sId", sec."name" AS "sName", sec."semester" AS "sSemester",
                b."id" AS "bId", b."name" AS "bName", d."id" AS "dId", d."code" AS "dCode", d."name" AS "dName",
                sub."id" AS "subId", sub."code" AS "subCode", sub."name" AS "subName", sub."subject_type" AS "subType"
         FROM "subject_faculty_assignments" sfa
         JOIN "AcademicSection" sec ON sec."id" = sfa."section_id"
         JOIN "Branch" b ON b."id" = sec."branchId"
         JOIN "Department" d ON d."id" = b."departmentId"
         JOIN "subjects" sub ON sub."id" = sfa."subject_id"
         WHERE sfa."faculty_id" = $1 AND sfa."active" = TRUE`,
        [actor.id]
      ),
      this.db.queryAll<{
        id: string; technicianId: string; sectionId: string; subjectId: string | null; active: boolean;
        sId: string; sName: string; sSemester: string; bId: string; bName: string;
        dId: string; dCode: string; dName: string;
        subId: string | null; subCode: string | null; subName: string | null;
      }>(
        `SELECT lta."id", lta."technician_id" AS "technicianId", lta."section_id" AS "sectionId", lta."subject_id" AS "subjectId", lta."active",
                sec."id" AS "sId", sec."name" AS "sName", sec."semester" AS "sSemester",
                b."id" AS "bId", b."name" AS "bName", d."id" AS "dId", d."code" AS "dCode", d."name" AS "dName",
                sub."id" AS "subId", sub."code" AS "subCode", sub."name" AS "subName"
         FROM "laboratory_technician_assignments" lta
         JOIN "AcademicSection" sec ON sec."id" = lta."section_id"
         JOIN "Branch" b ON b."id" = sec."branchId"
         JOIN "Department" d ON d."id" = b."departmentId"
         LEFT JOIN "subjects" sub ON sub."id" = lta."subject_id"
         WHERE lta."technician_id" = $1 AND lta."active" = TRUE`,
        [actor.id]
      )
    ]);

    return {
      classTeacher: ctRows.map(r => ({
        id: r.id,
        sectionId: r.sectionId,
        lecturerId: r.lecturerId,
        academicYearId: r.academicYearId,
        active: r.active,
        section: {
          id: r.sId,
          name: r.sName,
          semester: r.sSemester,
          branch: { id: r.bId, name: r.bName, department: { id: r.dId, code: r.dCode, name: r.dName } }
        }
      })),
      subjectAllocations: sfRows.map(r => ({
        id: r.id,
        facultyId: r.facultyId,
        sectionId: r.sectionId,
        subjectId: r.subjectId,
        responsibility: r.responsibility,
        active: r.active,
        section: {
          id: r.sId,
          name: r.sName,
          semester: r.sSemester,
          branch: { id: r.bId, name: r.bName, department: { id: r.dId, code: r.dCode, name: r.dName } }
        },
        subject: { id: r.subId, code: r.subCode, name: r.subName, subjectType: r.subType }
      })),
      labAllocations: ltRows.map(r => ({
        id: r.id,
        technicianId: r.technicianId,
        sectionId: r.sectionId,
        subjectId: r.subjectId,
        active: r.active,
        section: {
          id: r.sId,
          name: r.sName,
          semester: r.sSemester,
          branch: { id: r.bId, name: r.bName, department: { id: r.dId, code: r.dCode, name: r.dName } }
        },
        subject: r.subId ? { id: r.subId, code: r.subCode!, name: r.subName! } : null
      }))
    };
  }
}

@Controller()
@UseGuards(AuthGuard)
export class SectionsController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AcademicScopeService) private readonly scopeService: AcademicScopeService
  ) {}

  private async loadSectionMeta(sectionId: string) {
    const sec = await this.db.queryOne<{
      id: string; name: string; semester: string; branchId: string;
      bName: string; dId: string; dCode: string; dName: string;
      ayId: string | null; ayLabel: string | null;
      yosId: string | null; yosNum: number | null; yosName: string | null;
      semId: string | null; semNum: number | null; semName: string | null;
    }>(
      `SELECT s."id", s."name", s."semester", s."branchId",
              b."name" AS "bName", d."id" AS "dId", d."code" AS "dCode", d."name" AS "dName",
              ay."id" AS "ayId", ay."label" AS "ayLabel",
              yos."id" AS "yosId", yos."number" AS "yosNum", yos."name" AS "yosName",
              sem."id" AS "semId", sem."number" AS "semNum", sem."name" AS "semName"
       FROM "AcademicSection" s
       JOIN "Branch" b ON b."id" = s."branchId"
       JOIN "Department" d ON d."id" = b."departmentId"
       LEFT JOIN "academic_years" ay ON ay."id" = s."academic_year_id"
       LEFT JOIN "years_of_study" yos ON yos."id" = s."year_of_study_id"
       LEFT JOIN "semesters" sem ON sem."id" = s."semester_id"
       WHERE s."id" = $1`,
      [sectionId]
    );
    if (!sec) throw new NotFoundException('Section not found');
    return sec;
  }

  @Get('sections/:id/overview')
  async overview(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    await this.scopeService.assertSectionAccess(actor, sectionId);

    const [
      section,
      classTeacherRows,
      subjectFacultyRows,
      labTechRows,
      sectionSubjectRows,
      placements,
      courses,
      latestPeriod
    ] = await Promise.all([
      this.loadSectionMeta(sectionId),
      this.db.queryAll<{ id: string; name: string; email: string; employeeId: string | null }>(
        `SELECT u."id", u."name", u."email", u."employeeId"
         FROM "class_teacher_assignments" cta
         JOIN "User" u ON u."id" = cta."lecturer_id"
         WHERE cta."section_id" = $1 AND cta."active" = TRUE`,
        [sectionId]
      ),
      this.db.queryAll<{
        id: string; facultyId: string; sectionId: string; subjectId: string; responsibility: FacultyResponsibility; active: boolean;
        fId: string; fName: string; fEmpId: string | null;
        subId: string; subCode: string; subName: string; subType: SubjectType;
      }>(
        `SELECT sfa."id", sfa."faculty_id" AS "facultyId", sfa."section_id" AS "sectionId", sfa."subject_id" AS "subjectId",
                sfa."responsibility", sfa."active",
                u."id" AS "fId", u."name" AS "fName", u."employeeId" AS "fEmpId",
                sub."id" AS "subId", sub."code" AS "subCode", sub."name" AS "subName", sub."subject_type" AS "subType"
         FROM "subject_faculty_assignments" sfa
         JOIN "User" u ON u."id" = sfa."faculty_id"
         JOIN "subjects" sub ON sub."id" = sfa."subject_id"
         WHERE sfa."section_id" = $1 AND sfa."active" = TRUE`,
        [sectionId]
      ),
      this.db.queryAll<{
        id: string; technicianId: string; sectionId: string; subjectId: string | null; active: boolean;
        tId: string; tName: string; tEmpId: string | null;
        subId: string | null; subCode: string | null; subName: string | null;
      }>(
        `SELECT lta."id", lta."technician_id" AS "technicianId", lta."section_id" AS "sectionId", lta."subject_id" AS "subjectId", lta."active",
                u."id" AS "tId", u."name" AS "tName", u."employeeId" AS "tEmpId",
                sub."id" AS "subId", sub."code" AS "subCode", sub."name" AS "subName"
         FROM "laboratory_technician_assignments" lta
         JOIN "User" u ON u."id" = lta."technician_id"
         LEFT JOIN "subjects" sub ON sub."id" = lta."subject_id"
         WHERE lta."section_id" = $1 AND lta."active" = TRUE`,
        [sectionId]
      ),
      this.db.queryAll<{
        id: string; code: string; name: string; subjectType: SubjectType; departmentId: string;
        curriculumVersion: string; maxMarks: number;
      }>(
        `SELECT sub."id", sub."code", sub."name", sub."subject_type" AS "subjectType", sub."department_id" AS "departmentId",
                sub."curriculum_version" AS "curriculumVersion", sub."max_marks" AS "maxMarks"
         FROM "section_subjects" ss
         JOIN "subjects" sub ON sub."id" = ss."subject_id"
         WHERE ss."section_id" = $1 AND ss."active" = TRUE`,
        [sectionId]
      ),
      this.db.queryAll<{ id: string; active: boolean }>(
        `SELECT u."id", u."active"
         FROM "student_section_assignments" ssa
         JOIN "User" u ON u."id" = ssa."student_id"
         WHERE ssa."section_id" = $1 AND ssa."active" = TRUE`,
        [sectionId]
      ),
      this.db.queryAll<{ id: string; lessonsCount: number }>(
        `SELECT c."id", (SELECT COUNT(*)::int FROM "Lesson" l WHERE l."courseId" = c."id") AS "lessonsCount"
         FROM "Course" c
         WHERE c."status" IN ('PUBLISHED'::"CourseStatus", 'ACTIVE'::"CourseStatus", 'COMPLETED'::"CourseStatus")
           AND (
             c."audienceSectionId" = $1
             OR EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."section_id" = $1)
           )`,
        [sectionId]
      ),
      this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "evaluation_periods" ORDER BY "start_date" DESC, "name" ASC LIMIT 1`
      )
    ]);

    const studentIds = placements.map(p => p.id);
    const totalStudents = studentIds.length;
    const activeStudents = placements.filter(p => p.active).length;
    const courseIds = courses.map(c => c.id);

    const [completedRow, physicalStats, evalStats, assignmentRow, practicalRow] = await Promise.all([
      studentIds.length && courseIds.length
        ? this.db.queryOne<{ count: number }>(
            `SELECT COUNT(*)::int AS "count"
             FROM "Progress" p
             JOIN "Lesson" l ON l."id" = p."lessonId"
             WHERE p."userId" = ANY($1::text[]) AND p."completed" = TRUE AND l."courseId" = ANY($2::text[])`,
            [studentIds, courseIds]
          )
        : Promise.resolve({ count: 0 }),
      this.db.queryAll<{ submissionStatus: string; count: number }>(
        `SELECT "submission_status"::text AS "submissionStatus", COUNT(*)::int AS "count"
         FROM "physical_notes_submissions"
         WHERE "section_id" = $1
         GROUP BY "submission_status"`,
        [sectionId]
      ),
      this.db.queryOne<{ avgPct: number | null; count: number }>(
        `SELECT AVG("percentage") AS "avgPct", COUNT(*)::int AS "count"
         FROM "student_academic_results"
         WHERE "section_id" = $1 AND "result_status" = 'PUBLISHED'::"ResultStatus"`,
        [sectionId]
      ),
      courseIds.length
        ? this.db.queryOne<{ count: number }>(
            `SELECT COUNT(*)::int AS "count" FROM "Assignment" WHERE "courseId" = ANY($1::text[])`,
            [courseIds]
          )
        : Promise.resolve({ count: 0 }),
      this.db.queryOne<{ count: number }>(
        courseIds.length
          ? `SELECT COUNT(*)::int AS "count" FROM "PracticalRecord" WHERE "section_id" = $1 OR "courseId" = ANY($2::text[])`
          : `SELECT COUNT(*)::int AS "count" FROM "PracticalRecord" WHERE "section_id" = $1`,
        courseIds.length ? [sectionId, courseIds] : [sectionId]
      )
    ]);

    const completedProgressCount = completedRow?.count ?? 0;
    const totalLessonSlots = studentIds.length && courses.length
      ? courses.reduce((sum, c) => sum + c.lessonsCount, 0) * studentIds.length
      : 0;
    const physicalSummary = Object.fromEntries(physicalStats.map(item => [item.submissionStatus, item.count]));
    const verifiedNotebooks = physicalSummary.VERIFIED ?? 0;
    const totalNotebooks = physicalStats.reduce((sum, item) => sum + item.count, 0);
    const pendingActivities = (physicalSummary.NOT_SUBMITTED ?? 0) + (physicalSummary.CORRECTIONS_REQUIRED ?? 0) + (physicalSummary.OVERDUE ?? 0);

    return {
      section: {
        id: section.id,
        name: section.name,
        semester: section.semName ?? section.semester,
        department: { id: section.dId, code: section.dCode, name: section.dName },
        branch: { id: section.branchId, name: section.bName },
        academicYear: section.ayId ? { id: section.ayId, label: section.ayLabel! } : null,
        yearOfStudy: section.yosId ? { id: section.yosId, number: section.yosNum!, name: section.yosName! } : null,
        classTeacher: classTeacherRows[0] ?? null,
        subjectFaculty: subjectFacultyRows.map(sf => ({
          id: sf.id,
          facultyId: sf.facultyId,
          sectionId: sf.sectionId,
          subjectId: sf.subjectId,
          responsibility: sf.responsibility,
          active: sf.active,
          faculty: { id: sf.fId, name: sf.fName, employeeId: sf.fEmpId },
          subject: { id: sf.subId, code: sf.subCode, name: sf.subName, subjectType: sf.subType }
        })),
        labTechnicians: labTechRows.map(lt => ({
          id: lt.id,
          technicianId: lt.technicianId,
          sectionId: lt.sectionId,
          subjectId: lt.subjectId,
          active: lt.active,
          technician: { id: lt.tId, name: lt.tName, employeeId: lt.tEmpId },
          subject: lt.subId ? { id: lt.subId, code: lt.subCode!, name: lt.subName! } : null
        })),
        subjects: sectionSubjectRows
      },
      defaultEvaluationPeriodId: latestPeriod?.id ?? null,
      metrics: {
        totalStudents,
        activeStudents,
        assignedSubjects: sectionSubjectRows.length,
        publishedCourses: courses.length,
        learningCompletionPct: totalLessonSlots ? Math.round((completedProgressCount / totalLessonSlots) * 100) : 0,
        physicalNotesTotal: totalNotebooks,
        physicalNotesVerified: verifiedNotebooks,
        physicalNotesBreakdown: physicalSummary,
        publishedResultsCount: evalStats?.count ?? 0,
        averageAcademicPercentage: evalStats?.avgPct !== null && evalStats?.avgPct !== undefined ? Math.round(Number(evalStats.avgPct) * 100) / 100 : null,
        assignmentsCount: assignmentRow?.count ?? 0,
        practicalsCount: practicalRow?.count ?? 0,
        pendingActivities
      }
    };
  }

  @Get('sections/:id/students')
  async sectionStudents(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Query('search') search = '',
    @Query('status') statusFilter = '',
    @Query('page') pageRaw = '1',
    @Query('pageSize') pageSizeRaw = '50'
  ) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    await this.scopeService.assertSectionAccess(actor, sectionId);
    const studentViewer = has(actor, 'STUDENT') && !has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN');

    const placementParams: unknown[] = [sectionId];
    const studentFilterSql = studentViewer ? `AND ssa."student_id" = $${placementParams.push(actor.id)}` : '';

    const [section, classTeacher, placements] = await Promise.all([
      this.loadSectionMeta(sectionId),
      this.db.queryOne<{ id: string; name: string; employeeId: string | null }>(
        `SELECT u."id", u."name", u."employeeId"
         FROM "class_teacher_assignments" cta
         JOIN "User" u ON u."id" = cta."lecturer_id"
         WHERE cta."section_id" = $1 AND cta."active" = TRUE
         LIMIT 1`,
        [sectionId]
      ),
      this.db.queryAll<{
        id: string; name: string; pin: string | null; email: string; mobile: string | null; active: boolean;
      }>(
        `SELECT u."id", u."name", u."pin", u."email", u."mobile", u."active"
         FROM "student_section_assignments" ssa
         JOIN "User" u ON u."id" = ssa."student_id"
         WHERE ssa."section_id" = $1 AND ssa."active" = TRUE ${studentFilterSql}`,
        placementParams
      )
    ]);

    const studentIds = placements.map(p => p.id);
    const [enrollments, latestNotes, latestResults, latestRanks] = studentIds.length
      ? await Promise.all([
          this.db.queryAll<{ userId: string; courseId: string }>(
            `SELECT "userId", "courseId" FROM "Enrollment" WHERE "userId" = ANY($1::text[])`,
            [studentIds]
          ),
          this.db.queryAll<{
            studentId: string; submissionStatus: string; status: string; awardedMarks: number | null; maxMarks: number;
          }>(
            `SELECT DISTINCT ON ("student_id")
                    "student_id" AS "studentId", "submission_status"::text AS "submissionStatus",
                    "status"::text AS "status", "awarded_marks" AS "awardedMarks", "max_marks" AS "maxMarks"
             FROM "physical_notes_submissions"
             WHERE "section_id" = $1 AND "student_id" = ANY($2::text[])
             ORDER BY "student_id", "updated_at" DESC`,
            [sectionId, studentIds]
          ),
          this.db.queryAll<{
            studentId: string; totalObtainedMarks: number; totalMaxMarks: number; percentage: number; resultStatus: string;
          }>(
            `SELECT DISTINCT ON ("student_id")
                    "student_id" AS "studentId", "total_obtained_marks" AS "totalObtainedMarks",
                    "total_max_marks" AS "totalMaxMarks", "percentage", "result_status"::text AS "resultStatus"
             FROM "student_academic_results"
             WHERE "section_id" = $1 AND "student_id" = ANY($2::text[])
             ORDER BY "student_id", "updated_at" DESC`,
            [sectionId, studentIds]
          ),
          this.db.queryAll<{ studentId: string; rank: number; resultStatus: string }>(
            `SELECT DISTINCT ON ("student_id")
                    "student_id" AS "studentId", "rank", "result_status"::text AS "resultStatus"
             FROM "student_rank_snapshots"
             WHERE "scope_type" = 'SECTION'::"RankScopeType" AND "scope_id" = $1 AND "student_id" = ANY($2::text[])
             ORDER BY "student_id", "calculated_at" DESC`,
            [sectionId, studentIds]
          )
        ])
      : [[], [], [], []];

    const courseIds = [...new Set(enrollments.map(e => e.courseId))];
    const [lessons, progressRows] = studentIds.length && courseIds.length
      ? await Promise.all([
          this.db.queryAll<{ id: string; courseId: string; duration: number }>(
            `SELECT "id", "courseId", "duration" FROM "Lesson" WHERE "courseId" = ANY($1::text[])`,
            [courseIds]
          ),
          this.db.queryAll<{ userId: string; lessonId: string; completed: boolean; coverage: unknown }>(
            `SELECT p."userId", p."lessonId", p."completed", p."coverage"
             FROM "Progress" p
             JOIN "Lesson" l ON l."id" = p."lessonId"
             WHERE p."userId" = ANY($1::text[]) AND l."courseId" = ANY($2::text[])`,
            [studentIds, courseIds]
          )
        ])
      : [[], []];

    const lessonsByCourse = new Map<string, { id: string; duration: number }[]>();
    for (const l of lessons) {
      const list = lessonsByCourse.get(l.courseId);
      if (list) list.push({ id: l.id, duration: l.duration });
      else lessonsByCourse.set(l.courseId, [{ id: l.id, duration: l.duration }]);
    }
    const progressByUserLesson = new Map<string, { completed: boolean; coverage: unknown }>();
    for (const p of progressRows) {
      progressByUserLesson.set(`${p.userId}:${p.lessonId}`, { completed: p.completed, coverage: p.coverage });
    }
    const coursesByStudent = new Map<string, string[]>();
    for (const e of enrollments) {
      const list = coursesByStudent.get(e.userId);
      if (list) list.push(e.courseId);
      else coursesByStudent.set(e.userId, [e.courseId]);
    }
    const noteByStudent = new Map(latestNotes.map(n => [n.studentId, n]));
    const resultByStudent = new Map(latestResults.map(r => [r.studentId, r]));
    const rankByStudent = new Map(latestRanks.map(r => [r.studentId, r]));

    const rows = placements
      .map(student => {
        const studentCourses = coursesByStudent.get(student.id) ?? [];
        const totalCourses = studentCourses.length;
        let completedCourses = 0;
        const allLessons: { duration: number; progress: { coverage?: unknown; completed: boolean }[] }[] = [];
        for (const cId of studentCourses) {
          const courseLessons = lessonsByCourse.get(cId) ?? [];
          const mapped = courseLessons.map(lesson => {
            const prog = progressByUserLesson.get(`${student.id}:${lesson.id}`);
            return { duration: lesson.duration, progress: prog ? [prog] : [] };
          });
          allLessons.push(...mapped);
          if (mapped.length > 0 && mapped.every(l => l.progress.some(p => p.completed))) completedCourses += 1;
        }
        const learningProgressPct = videoCompletionPercent(allLessons);
        const latestNote = noteByStudent.get(student.id);
        const latestResult = resultByStudent.get(student.id);
        const latestRank = rankByStudent.get(student.id);

        return {
          id: student.id,
          pin: student.pin ?? '',
          name: student.name,
          email: student.email,
          mobile: student.mobile ?? '',
          department: section.dName,
          branch: section.bName,
          academicYear: section.ayLabel ?? '2026-2027',
          yearOfStudy: section.yosName ?? '—',
          semester: section.semName ?? section.semester,
          section: section.name,
          classTeacher: classTeacher?.name ?? 'Unassigned',
          enrolledCourses: totalCourses,
          completedCourses,
          learningProgressPct,
          physicalNotesStatus: latestNote?.submissionStatus ?? 'NOT_SUBMITTED',
          evaluationStatus: latestResult?.resultStatus ?? 'PENDING_RESULT',
          totalPublishedMarks: latestResult?.resultStatus === 'PUBLISHED' ? latestResult.totalObtainedMarks : null,
          totalMaxMarks: latestResult?.resultStatus === 'PUBLISHED' ? latestResult.totalMaxMarks : null,
          academicPercentage: latestResult?.resultStatus === 'PUBLISHED' ? latestResult.percentage : null,
          sectionRank: latestRank?.rank ?? null,
          accountStatus: student.active ? 'Active' : 'Inactive',
          active: student.active
        };
      })
      .filter(row => {
        const q = search.trim().toLowerCase();
        const matchesQuery = !q || [row.pin, row.name, row.email].some(v => v.toLowerCase().includes(q));
        const matchesStatus = !statusFilter || row.accountStatus.toLowerCase() === statusFilter.toLowerCase() || row.physicalNotesStatus === statusFilter;
        return matchesQuery && matchesStatus;
      })
      .sort((a, b) => comparePin(a.pin, b.pin) || a.name.localeCompare(b.name));

    const page = Math.max(1, Number(pageRaw) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(pageSizeRaw) || 50));
    const total = rows.length;
    const items = rows.slice((page - 1) * pageSize, page * pageSize).map((item, idx) => ({
      serialNumber: (page - 1) * pageSize + idx + 1,
      ...item
    }));

    return { total, page, pageSize, items };
  }

  @Post('sections/:id/students')
  async registerInSection(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    const section = await this.scopeService.assertStudentRegistrationAuthority(actor, sectionId);
    const payload = body && typeof body === 'object' && 'students' in body
      ? input(z.object({ students: z.array(sectionStudentInput).min(1).max(100) }), body).students
      : [input(sectionStudentInput, body)];

    const prepared = await Promise.all(payload.map(async item => ({
      ...item,
      mobile: item.mobile || null,
      passwordHash: await hash(item.password)
    })));

    const secDetails = await this.db.queryOne<{ academicYearId: string | null; semesterId: string | null }>(
      `SELECT "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId" FROM "AcademicSection" WHERE "id" = $1`,
      [sectionId]
    );
    if (!secDetails) throw new NotFoundException('Section not found');

    return this.db.transaction(async tx => {
      const created: { id: string; name: string; pin: string | null; email: string }[] = [];
      for (const item of prepared) {
        const user = await tx.queryOne<{ id: string; name: string; pin: string | null; email: string }>(
          `INSERT INTO "User" ("id", "name", "pin", "email", "mobile", "password", "roles", "departmentId", "sectionId")
           VALUES ($1, $2, $3, $4, $5, $6, ARRAY['STUDENT'::"Role"], $7, $8)
           RETURNING "id", "name", "pin", "email"`,
          [randomUUID(), item.name, item.pin, item.email, item.mobile, item.passwordHash, section.branch.departmentId, sectionId]
        );
        if (!user) throw new BadRequestException('Failed to register student');
        created.push(user);

        const assignId = randomUUID();
        await tx.execute(
          `INSERT INTO "student_section_assignments" ("id", "student_id", "section_id", "academic_year_id", "semester_id", "assigned_by_id", "active")
           VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
          [assignId, user.id, sectionId, secDetails.academicYearId, secDetails.semesterId, actor.id]
        );
        await tx.execute(
          `INSERT INTO "academic_assignment_history" ("id", "entity_type", "entity_id", "user_id", "section_id", "action", "actor_id")
           VALUES ($1, 'STUDENT_SECTION', $2, $3, $4, 'REGISTERED_IN_SECTION', $5)`,
          [randomUUID(), assignId, user.id, sectionId, actor.id]
        );
        await tx.execute(
          `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'REGISTER_STUDENT', $3)`,
          [randomUUID(), actor.id, user.id]
        );
      }
      return created.length === 1 ? created[0] : created;
    });
  }

  @Post('sections/:id/students/assign')
  async assignExistingStudent(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    const section = await this.scopeService.assertStudentRegistrationAuthority(actor, sectionId);
    const { studentId } = input(z.object({ studentId: identifier }), body);
    const student = await this.db.queryOne<{ id: string }>(
      `SELECT "id" FROM "User" WHERE "id" = $1 AND 'STUDENT'::"Role" = ANY("roles")`,
      [studentId]
    );
    if (!student) throw new NotFoundException('Student not found');
    const secDetails = await this.db.queryOne<{ academicYearId: string | null; semesterId: string | null }>(
      `SELECT "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId" FROM "AcademicSection" WHERE "id" = $1`,
      [sectionId]
    );
    if (!secDetails) throw new NotFoundException('Section not found');

    return this.db.transaction(async tx => {
      await tx.execute(
        `UPDATE "student_section_assignments" SET "active" = FALSE, "end_date" = NOW() WHERE "student_id" = $1 AND "active" = TRUE`,
        [studentId]
      );
      const assignment = await tx.queryOne<{ id: string }>(
        `INSERT INTO "student_section_assignments" ("id", "student_id", "section_id", "academic_year_id", "semester_id", "assigned_by_id", "active")
         VALUES ($1, $2, $3, $4, $5, $6, TRUE)
         RETURNING "id", "student_id" AS "studentId", "section_id" AS "sectionId", "academic_year_id" AS "academicYearId",
                   "semester_id" AS "semesterId", "active", "assigned_by_id" AS "assignedById", "start_date" AS "startDate", "end_date" AS "endDate"`,
        [randomUUID(), studentId, sectionId, secDetails.academicYearId, secDetails.semesterId, actor.id]
      );
      await tx.execute(
        `UPDATE "User" SET "sectionId" = $2, "departmentId" = $3 WHERE "id" = $1`,
        [studentId, sectionId, section.branch.departmentId]
      );
      if (assignment) {
        await tx.execute(
          `INSERT INTO "academic_assignment_history" ("id", "entity_type", "entity_id", "user_id", "section_id", "action", "actor_id")
           VALUES ($1, 'STUDENT_SECTION', $2, $3, $4, 'TRANSFERRED_OR_ASSIGNED', $5)`,
          [randomUUID(), assignment.id, studentId, sectionId, actor.id]
        );
      }
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'ASSIGN_STUDENT_SECTION', $3)`,
        [randomUUID(), actor.id, studentId]
      );
      return assignment;
    });
  }

  @Get('sections/:id/faculty')
  async sectionFaculty(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    const section = await this.scopeService.assertSectionAccess(actor, sectionId);

    const [classTeachersRaw, subjectAllocRaw, labAllocRaw, eligibleStaff] = await Promise.all([
      this.db.queryAll<{
        id: string; sectionId: string; lecturerId: string; academicYearId: string | null; active: boolean; startDate: Date; endDate: Date | null;
        uId: string; uName: string; uEmail: string; uEmpId: string | null;
      }>(
        `SELECT cta."id", cta."section_id" AS "sectionId", cta."lecturer_id" AS "lecturerId", cta."academic_year_id" AS "academicYearId",
                cta."active", cta."start_date" AS "startDate", cta."end_date" AS "endDate",
                u."id" AS "uId", u."name" AS "uName", u."email" AS "uEmail", u."employeeId" AS "uEmpId"
         FROM "class_teacher_assignments" cta
         JOIN "User" u ON u."id" = cta."lecturer_id"
         WHERE cta."section_id" = $1
         ORDER BY cta."active" DESC, cta."start_date" DESC`,
        [sectionId]
      ),
      this.db.queryAll<{
        id: string; facultyId: string; sectionId: string; subjectId: string; responsibility: FacultyResponsibility;
        startDate: Date; endDate: Date | null; active: boolean; createdAt: Date;
        fId: string; fName: string; fEmail: string; fEmpId: string | null;
        sId: string; sCode: string; sName: string; sType: SubjectType;
      }>(
        `SELECT sfa."id", sfa."faculty_id" AS "facultyId", sfa."section_id" AS "sectionId", sfa."subject_id" AS "subjectId",
                sfa."responsibility", sfa."start_date" AS "startDate", sfa."end_date" AS "endDate", sfa."active", sfa."created_at" AS "createdAt",
                u."id" AS "fId", u."name" AS "fName", u."email" AS "fEmail", u."employeeId" AS "fEmpId",
                sub."id" AS "sId", sub."code" AS "sCode", sub."name" AS "sName", sub."subject_type" AS "sType"
         FROM "subject_faculty_assignments" sfa
         JOIN "User" u ON u."id" = sfa."faculty_id"
         JOIN "subjects" sub ON sub."id" = sfa."subject_id"
         WHERE sfa."section_id" = $1
         ORDER BY sfa."active" DESC, sfa."created_at" DESC`,
        [sectionId]
      ),
      this.db.queryAll<{
        id: string; technicianId: string; sectionId: string; subjectId: string | null;
        startDate: Date; endDate: Date | null; active: boolean; createdAt: Date;
        tId: string; tName: string; tEmail: string; tEmpId: string | null;
        sId: string | null; sCode: string | null; sName: string | null;
      }>(
        `SELECT lta."id", lta."technician_id" AS "technicianId", lta."section_id" AS "sectionId", lta."subject_id" AS "subjectId",
                lta."start_date" AS "startDate", lta."end_date" AS "endDate", lta."active", lta."created_at" AS "createdAt",
                u."id" AS "tId", u."name" AS "tName", u."email" AS "tEmail", u."employeeId" AS "tEmpId",
                sub."id" AS "sId", sub."code" AS "sCode", sub."name" AS "sName"
         FROM "laboratory_technician_assignments" lta
         JOIN "User" u ON u."id" = lta."technician_id"
         LEFT JOIN "subjects" sub ON sub."id" = lta."subject_id"
         WHERE lta."section_id" = $1
         ORDER BY lta."active" DESC, lta."created_at" DESC`,
        [sectionId]
      ),
      this.db.queryAll<{ id: string; name: string; employeeId: string | null; roles: string[]; departmentId: string | null; departmentCode: string | null }>(
        `SELECT u."id", u."name", u."employeeId", u."roles"::text[] AS "roles", u."departmentId", d."code" AS "departmentCode"
         FROM "User" u
         LEFT JOIN "Department" d ON d."id" = u."departmentId"
         WHERE u."active" = TRUE AND u."roles" && ARRAY['LECTURER'::"Role", 'LAB_TECHNICIAN'::"Role", 'HOD'::"Role"]
         ORDER BY CASE WHEN u."departmentId" = $1 THEN 0 ELSE 1 END, u."name" ASC`,
        [section.branch.departmentId]
      )
    ]);

    const classTeachers = classTeachersRaw.map(r => ({
      id: r.id,
      sectionId: r.sectionId,
      lecturerId: r.lecturerId,
      academicYearId: r.academicYearId,
      active: r.active,
      startDate: r.startDate,
      endDate: r.endDate,
      lecturer: { id: r.uId, name: r.uName, email: r.uEmail, employeeId: r.uEmpId }
    }));

    return {
      activeClassTeacher: classTeachers.find(item => item.active) ?? null,
      classTeacherHistory: classTeachers,
      subjectAllocations: subjectAllocRaw.map(r => ({
        id: r.id,
        facultyId: r.facultyId,
        sectionId: r.sectionId,
        subjectId: r.subjectId,
        responsibility: r.responsibility,
        startDate: r.startDate,
        endDate: r.endDate,
        active: r.active,
        createdAt: r.createdAt,
        faculty: { id: r.fId, name: r.fName, email: r.fEmail, employeeId: r.fEmpId },
        subject: { id: r.sId, code: r.sCode, name: r.sName, subjectType: r.sType }
      })),
      labAllocations: labAllocRaw.map(r => ({
        id: r.id,
        technicianId: r.technicianId,
        sectionId: r.sectionId,
        subjectId: r.subjectId,
        startDate: r.startDate,
        endDate: r.endDate,
        active: r.active,
        createdAt: r.createdAt,
        technician: { id: r.tId, name: r.tName, email: r.tEmail, employeeId: r.tEmpId },
        subject: r.sId ? { id: r.sId, code: r.sCode!, name: r.sName! } : null
      })),
      eligibleStaff
    };
  }

  @Post('sections/:id/class-teacher')
  async assignClassTeacher(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    const section = await this.db.queryOne<{ id: string; academicYearId: string | null; departmentId: string }>(
      `SELECT s."id", s."academic_year_id" AS "academicYearId", b."departmentId"
       FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId"
       WHERE s."id" = $1`,
      [sectionId]
    );
    if (!section) throw new NotFoundException('Section not found');
    await this.scopeService.assertDepartmentAuthority(actor, section.departmentId);

    const { lecturerId } = input(z.object({ lecturerId: identifier }), body);
    const lecturer = await this.db.queryOne<{ id: string; name: string; employeeId: string | null }>(
      `SELECT "id", "name", "employeeId" FROM "User" WHERE "id" = $1 AND "active" = TRUE AND 'LECTURER'::"Role" = ANY("roles")`,
      [lecturerId]
    );
    if (!lecturer) throw new BadRequestException('Class teacher must be an active lecturer');

    return this.db.transaction(async tx => {
      await tx.execute(
        `UPDATE "class_teacher_assignments" SET "active" = FALSE, "end_date" = NOW() WHERE "section_id" = $1 AND "active" = TRUE`,
        [sectionId]
      );
      const created = await tx.queryOne<{
        id: string; sectionId: string; lecturerId: string; academicYearId: string | null; active: boolean;
      }>(
        `INSERT INTO "class_teacher_assignments" ("id", "section_id", "lecturer_id", "academic_year_id", "assigned_by_id", "active")
         VALUES ($1, $2, $3, $4, $5, TRUE)
         RETURNING "id", "section_id" AS "sectionId", "lecturer_id" AS "lecturerId", "academic_year_id" AS "academicYearId", "active"`,
        [randomUUID(), sectionId, lecturerId, section.academicYearId, actor.id]
      );
      if (created) {
        await tx.execute(
          `INSERT INTO "academic_assignment_history" ("id", "entity_type", "entity_id", "user_id", "section_id", "action", "actor_id")
           VALUES ($1, 'CLASS_TEACHER', $2, $3, $4, 'ASSIGNED_CLASS_TEACHER', $5)`,
          [randomUUID(), created.id, lecturerId, sectionId, actor.id]
        );
      }
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'ASSIGN_CLASS_TEACHER', $3)`,
        [randomUUID(), actor.id, sectionId]
      );
      return created ? { ...created, lecturer } : null;
    });
  }

  @Post('sections/:id/subject-faculty')
  async allocateSubjectFaculty(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    const section = await this.db.queryOne<{ id: string; departmentId: string }>(
      `SELECT s."id", b."departmentId" FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" WHERE s."id" = $1`,
      [sectionId]
    );
    if (!section) throw new NotFoundException('Section not found');
    await this.scopeService.assertDepartmentAuthority(actor, section.departmentId);

    const data = input(z.object({
      facultyId: identifier,
      subjectId: identifier,
      responsibility: z.enum(FACULTY_RESPONSIBILITIES).default('THEORY'),
      startDate: z.string().datetime({ offset: true }).optional(),
      endDate: z.string().datetime({ offset: true }).optional()
    }), body);

    const faculty = await this.db.queryOne<{ id: string }>(
      `SELECT "id" FROM "User" WHERE "id" = $1 AND "active" = TRUE AND "roles" && ARRAY['LECTURER'::"Role", 'HOD'::"Role"]`,
      [data.facultyId]
    );
    if (!faculty) throw new BadRequestException('Selected user must be an active lecturer');

    const responsibility = data.responsibility ?? 'THEORY';
    return this.db.transaction(async tx => {
      await tx.execute(
        `INSERT INTO "section_subjects" ("id", "section_id", "subject_id", "active")
         VALUES ($1, $2, $3, TRUE)
         ON CONFLICT ("section_id", "subject_id") DO UPDATE SET "active" = TRUE`,
        [randomUUID(), sectionId, data.subjectId]
      );
      const allocation = await tx.queryOne<{ id: string }>(
        `INSERT INTO "subject_faculty_assignments" (
           "id", "faculty_id", "section_id", "subject_id", "responsibility", "start_date", "end_date", "assigned_by_id", "active"
         ) VALUES ($1, $2, $3, $4, $5::"FacultyResponsibility", $6, $7, $8, TRUE)
         ON CONFLICT ("faculty_id", "section_id", "subject_id", "responsibility")
         DO UPDATE SET
           "active" = TRUE,
           "start_date" = COALESCE($9, "subject_faculty_assignments"."start_date"),
           "end_date" = EXCLUDED."end_date",
           "assigned_by_id" = EXCLUDED."assigned_by_id"
         RETURNING "id", "faculty_id" AS "facultyId", "section_id" AS "sectionId", "subject_id" AS "subjectId",
                   "responsibility", "start_date" AS "startDate", "end_date" AS "endDate", "active"`,
        [
          randomUUID(),
          data.facultyId,
          sectionId,
          data.subjectId,
          responsibility,
          data.startDate ? new Date(data.startDate) : new Date(),
          data.endDate ? new Date(data.endDate) : null,
          actor.id,
          data.startDate ? new Date(data.startDate) : null
        ]
      );
      if (allocation) {
        await tx.execute(
          `INSERT INTO "academic_assignment_history" ("id", "entity_type", "entity_id", "user_id", "section_id", "subject_id", "action", "actor_id")
           VALUES ($1, 'SUBJECT_FACULTY', $2, $3, $4, $5, $6, $7)`,
          [randomUUID(), allocation.id, data.facultyId, sectionId, data.subjectId, 'ALLOCATED_' + responsibility, actor.id]
        );
        await tx.execute(
          `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'ALLOCATE_SUBJECT_FACULTY', $3)`,
          [randomUUID(), actor.id, allocation.id]
        );
      }
      return allocation;
    });
  }

  @Patch('subject-faculty/:id')
  async updateSubjectFaculty(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const allocId = input(identifier, id);
    const existing = await this.db.queryOne<{
      id: string; facultyId: string; sectionId: string; subjectId: string; active: boolean; endDate: Date | null; departmentId: string;
    }>(
      `SELECT sfa."id", sfa."faculty_id" AS "facultyId", sfa."section_id" AS "sectionId", sfa."subject_id" AS "subjectId",
              sfa."active", sfa."end_date" AS "endDate", b."departmentId"
       FROM "subject_faculty_assignments" sfa
       JOIN "AcademicSection" s ON s."id" = sfa."section_id"
       JOIN "Branch" b ON b."id" = s."branchId"
       WHERE sfa."id" = $1`,
      [allocId]
    );
    if (!existing) throw new NotFoundException('Allocation not found');
    await this.scopeService.assertDepartmentAuthority(actor, existing.departmentId);
    const data = input(z.object({ active: z.boolean().optional(), endDate: z.string().datetime({ offset: true }).nullable().optional() }), body);

    const nextActive = data.active !== undefined ? data.active : existing.active;
    const nextEndDate = data.endDate !== undefined ? (data.endDate ? new Date(data.endDate) : null) : existing.endDate;
    const updated = await this.db.queryOne(
      `UPDATE "subject_faculty_assignments" SET "active" = $2, "end_date" = $3 WHERE "id" = $1
       RETURNING "id", "faculty_id" AS "facultyId", "section_id" AS "sectionId", "subject_id" AS "subjectId",
                 "responsibility", "start_date" AS "startDate", "end_date" AS "endDate", "active"`,
      [allocId, nextActive, nextEndDate]
    );
    await this.db.execute(
      `INSERT INTO "academic_assignment_history" ("id", "entity_type", "entity_id", "user_id", "section_id", "subject_id", "action", "actor_id")
       VALUES ($1, 'SUBJECT_FACULTY', $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), allocId, existing.facultyId, existing.sectionId, existing.subjectId, data.active === false ? 'DEACTIVATED' : 'UPDATED', actor.id]
    );
    return updated;
  }

  @Post('sections/:id/lab-technicians')
  async allocateLabTech(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    const section = await this.db.queryOne<{ id: string; departmentId: string }>(
      `SELECT s."id", b."departmentId" FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" WHERE s."id" = $1`,
      [sectionId]
    );
    if (!section) throw new NotFoundException('Section not found');
    await this.scopeService.assertDepartmentAuthority(actor, section.departmentId);
    const data = input(z.object({ technicianId: identifier, subjectId: identifier.optional() }), body);
    const tech = await this.db.queryOne<{ id: string }>(
      `SELECT "id" FROM "User" WHERE "id" = $1 AND "active" = TRUE AND 'LAB_TECHNICIAN'::"Role" = ANY("roles")`,
      [data.technicianId]
    );
    if (!tech) throw new BadRequestException('Selected user must be an active laboratory technician');

    const created = await this.db.queryOne<{ id: string }>(
      `INSERT INTO "laboratory_technician_assignments" ("id", "technician_id", "section_id", "subject_id", "assigned_by_id", "active")
       VALUES ($1, $2, $3, $4, $5, TRUE)
       RETURNING "id", "technician_id" AS "technicianId", "section_id" AS "sectionId", "subject_id" AS "subjectId", "active"`,
      [randomUUID(), data.technicianId, sectionId, data.subjectId ?? null, actor.id]
    );
    if (created) {
      await this.db.execute(
        `INSERT INTO "academic_assignment_history" ("id", "entity_type", "entity_id", "user_id", "section_id", "subject_id", "action", "actor_id")
         VALUES ($1, 'LAB_TECHNICIAN', $2, $3, $4, $5, 'ASSIGNED_LAB_TECH', $6)`,
        [randomUUID(), created.id, data.technicianId, sectionId, data.subjectId ?? null, actor.id]
      );
    }
    return created;
  }

  @Get('sections/:id/subjects')
  async sectionSubjects(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    await this.scopeService.assertSectionAccess(actor, sectionId);
    const rows = await this.db.queryAll<{
      id: string; sectionId: string; subjectId: string; maxMarks: number;
      notebookRequired: boolean; practicalRequired: boolean; assignmentRequired: boolean; active: boolean;
      subCode: string; subName: string; subType: SubjectType; subCurrVer: string; subMaxMarks: number;
    }>(
      `SELECT ss."id", ss."section_id" AS "sectionId", ss."subject_id" AS "subjectId", ss."max_marks" AS "maxMarks",
              ss."notebook_required" AS "notebookRequired", ss."practical_required" AS "practicalRequired",
              ss."assignment_required" AS "assignmentRequired", ss."active",
              sub."code" AS "subCode", sub."name" AS "subName", sub."subject_type" AS "subType",
              sub."curriculum_version" AS "subCurrVer", sub."max_marks" AS "subMaxMarks"
       FROM "section_subjects" ss
       JOIN "subjects" sub ON sub."id" = ss."subject_id"
       WHERE ss."section_id" = $1 AND ss."active" = TRUE
       ORDER BY sub."code" ASC`,
      [sectionId]
    );
    if (!rows.length) return [];

    const subjectIds = rows.map(r => r.subjectId);
    const [facRows, courseRows] = await Promise.all([
      this.db.queryAll<{
        id: string; subjectId: string; facultyId: string; responsibility: FacultyResponsibility;
        fId: string; fName: string; fEmpId: string | null;
      }>(
        `SELECT sfa."id", sfa."subject_id" AS "subjectId", sfa."faculty_id" AS "facultyId", sfa."responsibility",
                u."id" AS "fId", u."name" AS "fName", u."employeeId" AS "fEmpId"
         FROM "subject_faculty_assignments" sfa
         JOIN "User" u ON u."id" = sfa."faculty_id"
         WHERE sfa."section_id" = $1 AND sfa."active" = TRUE AND sfa."subject_id" = ANY($2::text[])`,
        [sectionId, subjectIds]
      ),
      this.db.queryAll<{
        id: string; subjectId: string; courseId: string;
        cId: string; cTitle: string; cStatus: string; cCategory: string;
      }>(
        `SELECT cs."id", cs."subject_id" AS "subjectId", cs."course_id" AS "courseId",
                c."id" AS "cId", c."title" AS "cTitle", c."status" AS "cStatus", c."category" AS "cCategory"
         FROM "course_subjects" cs
         JOIN "Course" c ON c."id" = cs."course_id"
         WHERE cs."subject_id" = ANY($1::text[])`,
        [subjectIds]
      )
    ]);

    const facBySub = new Map<string, unknown[]>();
    for (const f of facRows) {
      const list = facBySub.get(f.subjectId) ?? [];
      list.push({
        id: f.id,
        subjectId: f.subjectId,
        facultyId: f.facultyId,
        responsibility: f.responsibility,
        faculty: { id: f.fId, name: f.fName, employeeId: f.fEmpId }
      });
      facBySub.set(f.subjectId, list);
    }
    const courseBySub = new Map<string, unknown[]>();
    for (const c of courseRows) {
      const list = courseBySub.get(c.subjectId) ?? [];
      list.push({
        id: c.id,
        subjectId: c.subjectId,
        courseId: c.courseId,
        course: { id: c.cId, title: c.cTitle, status: c.cStatus, category: c.cCategory }
      });
      courseBySub.set(c.subjectId, list);
    }

    return rows.map(r => ({
      id: r.id,
      sectionId: r.sectionId,
      subjectId: r.subjectId,
      maxMarks: r.maxMarks,
      notebookRequired: r.notebookRequired,
      practicalRequired: r.practicalRequired,
      assignmentRequired: r.assignmentRequired,
      active: r.active,
      subject: {
        id: r.subjectId,
        code: r.subCode,
        name: r.subName,
        subjectType: r.subType,
        curriculumVersion: r.subCurrVer,
        maxMarks: r.subMaxMarks,
        subjectFaculty: facBySub.get(r.subjectId) ?? [],
        courseMappings: courseBySub.get(r.subjectId) ?? []
      }
    }));
  }

  @Post('sections/:id/subjects')
  async addSubjectToSection(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const sectionId = input(identifier, id);
    const section = await this.db.queryOne<{ id: string; departmentId: string }>(
      `SELECT s."id", b."departmentId" FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" WHERE s."id" = $1`,
      [sectionId]
    );
    if (!section) throw new NotFoundException('Section not found');
    await this.scopeService.assertDepartmentAuthority(actor, section.departmentId);
    const data = input(z.object({
      subjectId: identifier,
      maxMarks: z.number().int().min(1).max(1000).optional().default(100),
      notebookRequired: z.boolean().optional().default(true),
      practicalRequired: z.boolean().optional().default(false),
      assignmentRequired: z.boolean().optional().default(true)
    }), body);
    return this.db.queryOne(
      `INSERT INTO "section_subjects" ("id", "section_id", "subject_id", "max_marks", "notebook_required", "practical_required", "assignment_required", "active")
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
       ON CONFLICT ("section_id", "subject_id")
       DO UPDATE SET
         "max_marks" = EXCLUDED."max_marks",
         "notebook_required" = EXCLUDED."notebook_required",
         "practical_required" = EXCLUDED."practical_required",
         "assignment_required" = EXCLUDED."assignment_required",
         "active" = TRUE
       RETURNING "id", "section_id" AS "sectionId", "subject_id" AS "subjectId", "max_marks" AS "maxMarks",
                 "notebook_required" AS "notebookRequired", "practical_required" AS "practicalRequired",
                 "assignment_required" AS "assignmentRequired", "active"`,
      [randomUUID(), sectionId, data.subjectId, data.maxMarks, data.notebookRequired, data.practicalRequired, data.assignmentRequired]
    );
  }

  @Get('students/:id/academic-profile')
  async studentAcademicProfile(@Req() req: AuthRequest, @Param('id') idOrPin: string) {
    const actor = userFrom(req);
    const isUuid = identifier.safeParse(idOrPin).success;
    const student = await this.db.queryOne<{
      id: string; name: string; email: string; pin: string | null; mobile: string | null;
      alias: string | null; rankingOptIn: boolean; active: boolean; departmentId: string | null; sectionId: string | null;
      deptId: string | null; deptCode: string | null; deptName: string | null;
    }>(
      `SELECT u."id", u."name", u."email", u."pin", u."mobile", u."alias", u."rankingOptIn", u."active", u."departmentId", u."sectionId",
              d."id" AS "deptId", d."code" AS "deptCode", d."name" AS "deptName"
       FROM "User" u
       LEFT JOIN "Department" d ON d."id" = u."departmentId"
       WHERE ${isUuid ? 'u."id" = $1' : 'u."pin" = $1'} AND 'STUDENT'::"Role" = ANY(u."roles")`,
      [idOrPin]
    );
    if (!student) throw new NotFoundException('Student not found');

    const assignments = await this.db.queryAll<{
      id: string; studentId: string; sectionId: string; academicYearId: string | null; semesterId: string | null;
      active: boolean; startDate: Date; endDate: Date | null;
      ayId: string | null; ayLabel: string | null; semId: string | null; semName: string | null;
      secName: string; secSemester: string; branchId: string; branchName: string;
    }>(
      `SELECT ssa."id", ssa."student_id" AS "studentId", ssa."section_id" AS "sectionId", ssa."academic_year_id" AS "academicYearId",
              ssa."semester_id" AS "semesterId", ssa."active", ssa."start_date" AS "startDate", ssa."end_date" AS "endDate",
              ay."id" AS "ayId", ay."label" AS "ayLabel", sem."id" AS "semId", sem."name" AS "semName",
              sec."name" AS "secName", sec."semester" AS "secSemester", b."id" AS "branchId", b."name" AS "branchName"
       FROM "student_section_assignments" ssa
       JOIN "AcademicSection" sec ON sec."id" = ssa."section_id"
       JOIN "Branch" b ON b."id" = sec."branchId"
       LEFT JOIN "academic_years" ay ON ay."id" = ssa."academic_year_id"
       LEFT JOIN "semesters" sem ON sem."id" = ssa."semester_id"
       WHERE ssa."student_id" = $1
       ORDER BY ssa."active" DESC, ssa."start_date" DESC`,
      [student.id]
    );

    const isSelf = actor.id === student.id;
    const activePlacement = assignments.find(a => a.active);
    if (!isSelf) {
      if (institution(actor)) {
        // permitted
      } else if (has(actor, 'HOD') && actor.departmentId === student.departmentId) {
        // permitted
      } else if (activePlacement) {
        await this.scopeService.assertSectionAccess(actor, activePlacement.sectionId);
      } else {
        throw new ForbiddenException('Student academic profile is outside your scope');
      }
    }

    const activeSectionId = activePlacement?.sectionId ?? null;
    const [
      classTeacher,
      subjectFaculty,
      sectionSubjects,
      enrolledCourses,
      courseLessons,
      progressRows,
      physicalSubmissions,
      submissions,
      practicals,
      evaluationRecords,
      academicResults,
      rankSnapshots,
      certificates,
      history
    ] = await Promise.all([
      activeSectionId
        ? this.db.queryOne<{ id: string; name: string; employeeId: string | null }>(
            `SELECT u."id", u."name", u."employeeId"
             FROM "class_teacher_assignments" cta JOIN "User" u ON u."id" = cta."lecturer_id"
             WHERE cta."section_id" = $1 AND cta."active" = TRUE LIMIT 1`,
            [activeSectionId]
          )
        : Promise.resolve(null),
      activeSectionId
        ? this.db.queryAll<{
            id: string; facultyId: string; sectionId: string; subjectId: string; responsibility: FacultyResponsibility;
            fId: string; fName: string; fEmpId: string | null; sId: string; sCode: string; sName: string;
          }>(
            `SELECT sfa."id", sfa."faculty_id" AS "facultyId", sfa."section_id" AS "sectionId", sfa."subject_id" AS "subjectId", sfa."responsibility",
                    u."id" AS "fId", u."name" AS "fName", u."employeeId" AS "fEmpId", sub."id" AS "sId", sub."code" AS "sCode", sub."name" AS "sName"
             FROM "subject_faculty_assignments" sfa
             JOIN "User" u ON u."id" = sfa."faculty_id"
             JOIN "subjects" sub ON sub."id" = sfa."subject_id"
             WHERE sfa."section_id" = $1 AND sfa."active" = TRUE`,
            [activeSectionId]
          )
        : Promise.resolve([]),
      activeSectionId
        ? this.db.queryAll<{ id: string; code: string; name: string; subjectType: SubjectType }>(
            `SELECT sub."id", sub."code", sub."name", sub."subject_type" AS "subjectType"
             FROM "section_subjects" ss JOIN "subjects" sub ON sub."id" = ss."subject_id"
             WHERE ss."section_id" = $1 AND ss."active" = TRUE`,
            [activeSectionId]
          )
        : Promise.resolve([]),
      this.db.queryAll<{ id: string; title: string; subjectCode: string; status: string; category: string }>(
        `SELECT c."id", c."title", c."subjectCode", c."status", c."category"
         FROM "Enrollment" e JOIN "Course" c ON c."id" = e."courseId"
         WHERE e."userId" = $1`,
        [student.id]
      ),
      this.db.queryAll<{ id: string; courseId: string; duration: number }>(
        `SELECT l."id", l."courseId", l."duration"
         FROM "Lesson" l JOIN "Enrollment" e ON e."courseId" = l."courseId"
         WHERE e."userId" = $1`,
        [student.id]
      ),
      this.db.queryAll<{ lessonId: string; completed: boolean; coverage: unknown }>(
        `SELECT "lessonId", "completed", "coverage" FROM "Progress" WHERE "userId" = $1`,
        [student.id]
      ),
      this.db.queryAll<{
        id: string; requirementId: string; courseId: string; academicDate: string; status: string;
        submissionStatus: string; remarks: string | null; correctionsRequired: string | null;
        awardedMarks: number | null; maxMarks: number; verifiedAt: Date | null;
        courseTitle: string; subCode: string | null; subName: string | null;
        facName: string | null; reqUnit: string | null; reqTopic: string | null;
      }>(
        `SELECT pns."id", pns."requirement_id" AS "requirementId", pns."course_id" AS "courseId", pns."academic_date" AS "academicDate",
                pns."status", pns."submission_status" AS "submissionStatus", pns."remarks", pns."corrections_required" AS "correctionsRequired",
                pns."awarded_marks" AS "awardedMarks", pns."max_marks" AS "maxMarks", pns."verified_at" AS "verifiedAt",
                c."title" AS "courseTitle", sub."code" AS "subCode", sub."name" AS "subName",
                fu."name" AS "facName", r."unit" AS "reqUnit", r."topic" AS "reqTopic"
         FROM "physical_notes_submissions" pns
         JOIN "Course" c ON c."id" = pns."course_id"
         LEFT JOIN "subjects" sub ON sub."id" = pns."subject_id"
         LEFT JOIN "User" fu ON fu."id" = pns."faculty_id"
         LEFT JOIN "Requirement" r ON r."id" = pns."requirement_id"
         WHERE pns."student_id" = $1
         ORDER BY pns."academic_date" DESC
         LIMIT 50`,
        [student.id]
      ),
      this.db.queryAll<{
        id: string; assignmentId: string; body: string; score: number | null; feedback: string | null; submittedAt: Date;
        aId: string; aTitle: string; aMaxMarks: number; cTitle: string;
      }>(
        `SELECT s."id", s."assignmentId", s."body", s."score", s."feedback", s."submittedAt",
                a."id" AS "aId", a."title" AS "aTitle", a."max_marks" AS "aMaxMarks", c."title" AS "cTitle"
         FROM "Submission" s
         JOIN "Assignment" a ON a."id" = s."assignmentId"
         JOIN "Course" c ON c."id" = a."courseId"
         WHERE s."userId" = $1
         ORDER BY s."submittedAt" DESC`,
        [student.id]
      ),
      this.db.queryAll<{
        id: string; topic: string; date: string; observations: string; verifiedAt: Date | null;
        marks: number | null; maxMarks: number; courseTitle: string; subCode: string | null; subName: string | null;
      }>(
        `SELECT pr."id", pr."topic", pr."date", pr."observations", pr."verifiedAt", pr."marks", pr."max_marks" AS "maxMarks",
                c."title" AS "courseTitle", sub."code" AS "subCode", sub."name" AS "subName"
         FROM "PracticalRecord" pr
         JOIN "Course" c ON c."id" = pr."courseId"
         LEFT JOIN "subjects" sub ON sub."id" = pr."subject_id"
         WHERE pr."studentId" = $1
         ORDER BY pr."date" DESC`,
        [student.id]
      ),
      this.db.queryAll<{
        id: string; title: string; maxMarks: number; obtainedMarks: number | null; exempted: boolean;
        isDraft: boolean; publishedAt: Date | null; remarks: string | null; updatedAt: Date;
        catId: string; catCode: string; catName: string; subCode: string | null; subName: string | null; epName: string | null;
      }>(
        `SELECT er."id", er."title", er."max_marks" AS "maxMarks", er."obtained_marks" AS "obtainedMarks", er."exempted",
                er."is_draft" AS "isDraft", er."published_at" AS "publishedAt", er."remarks", er."updated_at" AS "updatedAt",
                ec."id" AS "catId", ec."code" AS "catCode", ec."name" AS "catName",
                sub."code" AS "subCode", sub."name" AS "subName", ep."name" AS "epName"
         FROM "evaluation_records" er
         JOIN "evaluation_categories" ec ON ec."id" = er."category_id"
         LEFT JOIN "subjects" sub ON sub."id" = er."subject_id"
         LEFT JOIN "evaluation_periods" ep ON ep."id" = er."evaluation_period_id"
         WHERE er."student_id" = $1
         ORDER BY er."updated_at" DESC`,
        [student.id]
      ),
      this.db.queryAll<{
        id: string; totalMaxMarks: number; totalObtainedMarks: number; percentage: number;
        resultStatus: string; resultVersion: number; publishedAt: Date | null; updatedAt: Date;
        epId: string | null; epName: string | null; secName: string;
      }>(
        `SELECT sar."id", sar."total_max_marks" AS "totalMaxMarks", sar."total_obtained_marks" AS "totalObtainedMarks",
                sar."percentage", sar."result_status" AS "resultStatus", sar."result_version" AS "resultVersion",
                sar."published_at" AS "publishedAt", sar."updated_at" AS "updatedAt",
                ep."id" AS "epId", ep."name" AS "epName", sec."name" AS "secName"
         FROM "student_academic_results" sar
         JOIN "AcademicSection" sec ON sec."id" = sar."section_id"
         LEFT JOIN "evaluation_periods" ep ON ep."id" = sar."evaluation_period_id"
         WHERE sar."student_id" = $1
         ORDER BY sar."updated_at" DESC`,
        [student.id]
      ),
      this.db.queryAll<{
        id: string; scopeType: string; scopeId: string; obtainedMarks: number; maxMarks: number;
        percentage: number; rank: number; resultStatus: string; calculatedAt: Date; epName: string | null;
      }>(
        `SELECT srs."id", srs."scope_type" AS "scopeType", srs."scope_id" AS "scopeId", srs."obtained_marks" AS "obtainedMarks",
                srs."max_marks" AS "maxMarks", srs."percentage", srs."rank", srs."result_status" AS "resultStatus",
                srs."calculated_at" AS "calculatedAt", ep."name" AS "epName"
         FROM "student_rank_snapshots" srs
         LEFT JOIN "evaluation_periods" ep ON ep."id" = srs."evaluation_period_id"
         WHERE srs."student_id" = $1
         ORDER BY srs."calculated_at" DESC`,
        [student.id]
      ),
      this.db.queryAll<{
        id: string; certificateNumber: string; status: string; issuedAt: Date; cTitle: string; cSubjectCode: string;
      }>(
        `SELECT cc."id", cc."certificate_number" AS "certificateNumber", cc."status", cc."issued_at" AS "issuedAt",
                c."title" AS "cTitle", c."subjectCode" AS "cSubjectCode"
         FROM "course_certificates" cc JOIN "Course" c ON c."id" = cc."course_id"
         WHERE cc."student_id" = $1
         ORDER BY cc."issued_at" DESC`,
        [student.id]
      ),
      this.db.queryAll<{
        id: string; entityType: string; entityId: string; userId: string; sectionId: string | null;
        subjectId: string | null; action: string; details: string | null; actorId: string; createdAt: Date;
      }>(
        `SELECT "id", "entity_type" AS "entityType", "entity_id" AS "entityId", "user_id" AS "userId",
                "section_id" AS "sectionId", "subject_id" AS "subjectId", "action", "details",
                "actor_id" AS "actorId", "created_at" AS "createdAt"
         FROM "academic_assignment_history" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 30`,
        [student.id]
      )
    ]);

    const lessonsByCourse = new Map<string, { id: string; duration: number }[]>();
    for (const l of courseLessons) {
      const list = lessonsByCourse.get(l.courseId) ?? [];
      list.push(l);
      lessonsByCourse.set(l.courseId, list);
    }
    const progressByLesson = new Map(progressRows.map(p => [p.lessonId, p]));
    const courses = enrolledCourses.map(course => {
      const lessons = (lessonsByCourse.get(course.id) ?? []).map(l => {
        const prog = progressByLesson.get(l.id);
        return { duration: l.duration, progress: prog ? [prog] : [] };
      });
      const completedLessons = lessons.filter(l => l.progress.some(p => p.completed)).length;
      return {
        id: course.id,
        title: course.title,
        subjectCode: course.subjectCode,
        category: course.category,
        status: course.status,
        totalLessons: lessons.length,
        completedLessons,
        completed: lessons.length > 0 && completedLessons === lessons.length,
        videoPct: videoCompletionPercent(lessons)
      };
    });

    return {
      personal: {
        id: student.id,
        name: student.name,
        email: student.email,
        mobile: student.mobile,
        pin: student.pin,
        alias: student.alias,
        active: student.active
      },
      institutional: {
        department: student.deptId ? { id: student.deptId, code: student.deptCode!, name: student.deptName! } : null,
        branch: activePlacement ? { id: activePlacement.branchId, name: activePlacement.branchName } : null,
        academicYear: activePlacement?.ayId ? { id: activePlacement.ayId, label: activePlacement.ayLabel! } : null,
        semester: activePlacement?.semName ?? activePlacement?.secSemester ?? null,
        section: activePlacement ? { id: activePlacement.sectionId, name: activePlacement.secName } : null,
        classTeacher,
        subjectFaculty: subjectFaculty.map(sf => ({
          id: sf.id,
          facultyId: sf.facultyId,
          sectionId: sf.sectionId,
          subjectId: sf.subjectId,
          responsibility: sf.responsibility,
          faculty: { id: sf.fId, name: sf.fName, employeeId: sf.fEmpId },
          subject: { id: sf.sId, code: sf.sCode, name: sf.sName }
        })),
        subjects: sectionSubjects
      },
      courses,
      physicalSubmissions: physicalSubmissions.map(p => ({
        id: p.id,
        requirementId: p.requirementId,
        courseId: p.courseId,
        academicDate: p.academicDate,
        status: p.status,
        submissionStatus: p.submissionStatus,
        remarks: p.remarks,
        correctionsRequired: p.correctionsRequired,
        verifiedAt: p.verifiedAt,
        course: { title: p.courseTitle },
        subject: p.subCode ? { code: p.subCode, name: p.subName! } : null,
        faculty: p.facName ? { name: p.facName } : null,
        requirement: p.reqTopic ? { unit: p.reqUnit ?? '', topic: p.reqTopic } : null
      })),
      assignments: submissions.map(s => ({
        id: s.id,
        assignmentId: s.assignmentId,
        body: s.body,
        score: s.score,
        feedback: s.feedback,
        submittedAt: s.submittedAt,
        assignment: { id: s.aId, title: s.aTitle, maxMarks: s.aMaxMarks, course: { title: s.cTitle } }
      })),
      practicals: practicals.map(p => ({
        id: p.id,
        topic: p.topic,
        date: p.date,
        observations: p.observations,
        verifiedAt: p.verifiedAt,
        marks: p.marks,
        maxMarks: p.maxMarks,
        course: { title: p.courseTitle },
        subject: p.subCode ? { code: p.subCode, name: p.subName! } : null
      })),
      evaluationRecords: evaluationRecords.map(er => ({
        id: er.id,
        title: er.title,
        maxMarks: er.maxMarks,
        obtainedMarks: er.obtainedMarks,
        exempted: er.exempted,
        isDraft: er.isDraft,
        publishedAt: er.publishedAt,
        remarks: er.remarks,
        updatedAt: er.updatedAt,
        category: { id: er.catId, code: er.catCode, name: er.catName },
        subject: er.subCode ? { code: er.subCode, name: er.subName! } : null,
        evaluationPeriod: er.epName ? { name: er.epName } : null
      })),
      academicResults: academicResults.map(ar => ({
        id: ar.id,
        totalMaxMarks: ar.totalMaxMarks,
        totalObtainedMarks: ar.totalObtainedMarks,
        percentage: ar.percentage,
        resultStatus: ar.resultStatus,
        resultVersion: ar.resultVersion,
        publishedAt: ar.publishedAt,
        updatedAt: ar.updatedAt,
        evaluationPeriod: ar.epId ? { id: ar.epId, name: ar.epName! } : null,
        section: { name: ar.secName }
      })),
      rankings: rankSnapshots.map(r => ({
        id: r.id,
        scopeType: r.scopeType,
        scopeId: r.scopeId,
        obtainedMarks: r.obtainedMarks,
        maxMarks: r.maxMarks,
        percentage: r.percentage,
        rank: r.rank,
        resultStatus: r.resultStatus,
        calculatedAt: r.calculatedAt,
        evaluationPeriod: r.epName ? { name: r.epName } : null
      })),
      certificates: certificates.map(c => ({
        id: c.id,
        certificateNumber: c.certificateNumber,
        status: c.status,
        issuedAt: c.issuedAt,
        course: { title: c.cTitle, subjectCode: c.cSubjectCode }
      })),
      sectionHistory: assignments.map(a => ({
        id: a.id,
        studentId: a.studentId,
        sectionId: a.sectionId,
        academicYearId: a.academicYearId,
        semesterId: a.semesterId,
        active: a.active,
        startDate: a.startDate,
        endDate: a.endDate,
        academicYear: a.ayId ? { id: a.ayId, label: a.ayLabel! } : null,
        semester: a.semId ? { id: a.semId, name: a.semName! } : null,
        section: {
          id: a.sectionId,
          name: a.secName,
          semester: a.secSemester,
          branch: { id: a.branchId, name: a.branchName }
        }
      })),
      assignmentTimeline: history
    };
  }
}

@Module({
  controllers: [AcademicStructureController, SectionsController],
  providers: [AcademicScopeService],
  exports: [AcademicScopeService]
})
export class AcademicsModule {}
