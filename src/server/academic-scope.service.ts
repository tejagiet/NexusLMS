import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Actor, Db, has, institution } from './core';
import type { FacultyResponsibility } from './types';

export function comparePin(a?: string | null, b?: string | null): number {
  return (a ?? '').localeCompare(b ?? '', undefined, { numeric: true, sensitivity: 'base' });
}

export type ScopedSectionRow = {
  id: string;
  name: string;
  semester: string;
  branchId: string;
  academicYearId: string | null;
  yearOfStudyId: string | null;
  semesterId: string | null;
  active: boolean;
  branch: { id: string; name: string; departmentId: string };
};

@Injectable()
export class AcademicScopeService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async getActorAcademicContext(actor: Actor) {
    const [classTeacherSections, subjectAllocations, labAllocations, studentPlacement] = await Promise.all([
      this.db.queryAll<{ sectionId: string }>(
        `SELECT "section_id" AS "sectionId" FROM "class_teacher_assignments" WHERE "lecturer_id" = $1 AND "active" = true`,
        [actor.id]
      ),
      this.db.queryAll<{ sectionId: string; subjectId: string; responsibility: FacultyResponsibility }>(
        `SELECT "section_id" AS "sectionId", "subject_id" AS "subjectId", "responsibility"
         FROM "subject_faculty_assignments" WHERE "faculty_id" = $1 AND "active" = true`,
        [actor.id]
      ),
      this.db.queryAll<{ sectionId: string; subjectId: string | null }>(
        `SELECT "section_id" AS "sectionId", "subject_id" AS "subjectId"
         FROM "laboratory_technician_assignments" WHERE "technician_id" = $1 AND "active" = true`,
        [actor.id]
      ),
      has(actor, 'STUDENT')
        ? this.db.queryOne<{ sectionId: string }>(
            `SELECT "section_id" AS "sectionId" FROM "student_section_assignments" WHERE "student_id" = $1 AND "active" = true LIMIT 1`,
            [actor.id]
          )
        : Promise.resolve(null)
    ]);

    return {
      isInstitution: institution(actor),
      isHod: has(actor, 'HOD') && Boolean(actor.departmentId),
      classTeacherSectionIds: classTeacherSections.map(item => item.sectionId),
      subjectAllocations,
      labAllocations,
      studentSectionId: studentPlacement?.sectionId ?? null
    };
  }

  async assertDepartmentAuthority(actor: Actor, departmentId: string) {
    if (institution(actor)) return;
    if (has(actor, 'HOD') && actor.departmentId === departmentId) return;
    throw new ForbiddenException('Requires department authority in the target department');
  }

  private async fetchSectionWithBranch(sectionId: string): Promise<ScopedSectionRow | null> {
    const row = await this.db.queryOne<{
      id: string;
      name: string;
      semester: string;
      branchId: string;
      academicYearId: string | null;
      yearOfStudyId: string | null;
      semesterId: string | null;
      active: boolean;
      branchName: string;
      departmentId: string;
    }>(
      `SELECT s."id", s."name", s."semester", s."branchId",
              s."academic_year_id" AS "academicYearId", s."year_of_study_id" AS "yearOfStudyId", s."semester_id" AS "semesterId", s."active",
              b."name" AS "branchName", b."departmentId" AS "departmentId"
       FROM "AcademicSection" s
       JOIN "Branch" b ON b."id" = s."branchId"
       WHERE s."id" = $1 LIMIT 1`,
      [sectionId]
    );
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      semester: row.semester,
      branchId: row.branchId,
      academicYearId: row.academicYearId,
      yearOfStudyId: row.yearOfStudyId,
      semesterId: row.semesterId,
      active: row.active,
      branch: { id: row.branchId, name: row.branchName, departmentId: row.departmentId }
    };
  }

  async assertSectionAccess(actor: Actor, sectionId: string) {
    const section = await this.fetchSectionWithBranch(sectionId);
    if (!section) throw new ForbiddenException('Section not found');
    if (institution(actor)) return section;
    if (has(actor, 'HOD') && actor.departmentId === section.branch.departmentId) return section;

    const [classTeacher, subjectFaculty, labTech, studentPlacement] = await Promise.all([
      this.db.queryOne(`SELECT "id" FROM "class_teacher_assignments" WHERE "section_id" = $1 AND "lecturer_id" = $2 AND "active" = true LIMIT 1`, [sectionId, actor.id]),
      this.db.queryOne(`SELECT "id" FROM "subject_faculty_assignments" WHERE "section_id" = $1 AND "faculty_id" = $2 AND "active" = true LIMIT 1`, [sectionId, actor.id]),
      this.db.queryOne(`SELECT "id" FROM "laboratory_technician_assignments" WHERE "section_id" = $1 AND "technician_id" = $2 AND "active" = true LIMIT 1`, [sectionId, actor.id]),
      has(actor, 'STUDENT')
        ? this.db.queryOne(`SELECT "id" FROM "student_section_assignments" WHERE "section_id" = $1 AND "student_id" = $2 AND "active" = true LIMIT 1`, [sectionId, actor.id])
        : Promise.resolve(null)
    ]);
    if (classTeacher || subjectFaculty || labTech || studentPlacement) return section;

    if (has(actor, 'LECTURER', 'LAB_TECHNICIAN') && actor.departmentId === section.branch.departmentId) {
      const courseOwner = await this.db.queryOne(
        `SELECT c."id" FROM "Course" c
         WHERE c."ownerId" = $1 AND (c."audienceSectionId" = $2 OR EXISTS (SELECT 1 FROM "course_targets" ct WHERE ct."course_id" = c."id" AND ct."section_id" = $2))
         LIMIT 1`,
        [actor.id, sectionId]
      );
      if (courseOwner) return section;
    }
    throw new ForbiddenException('Section is outside your authorized academic scope');
  }

  async assertStudentRegistrationAuthority(actor: Actor, sectionId: string) {
    const section = await this.fetchSectionWithBranch(sectionId);
    if (!section) throw new ForbiddenException('Section not found');
    if (has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL')) return section;
    if (has(actor, 'HOD') && actor.departmentId === section.branch.departmentId) return section;
    if (has(actor, 'LECTURER')) {
      const classTeacher = await this.db.queryOne(
        `SELECT "id" FROM "class_teacher_assignments" WHERE "section_id" = $1 AND "lecturer_id" = $2 AND "active" = true LIMIT 1`,
        [sectionId, actor.id]
      );
      if (classTeacher) return section;
    }
    throw new ForbiddenException('Only assigned class teachers, HODs, or administrators can register students in this section');
  }

  async assertSubjectFacultyGradingAuthority(
    actor: Actor,
    sectionId: string,
    subjectId: string,
    responsibility?: FacultyResponsibility
  ) {
    const section = await this.fetchSectionWithBranch(sectionId);
    if (!section) throw new ForbiddenException('Section not found');
    if (has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL')) return section;
    if (has(actor, 'HOD') && actor.departmentId === section.branch.departmentId) return section;
    if (has(actor, 'LECTURER')) {
      const allocation = await this.db.queryOne(
        `SELECT "id" FROM "subject_faculty_assignments"
         WHERE "faculty_id" = $1 AND "section_id" = $2 AND "subject_id" = $3 AND "active" = true
           AND ($4::text IS NULL OR "responsibility"::text = $4)
         LIMIT 1`,
        [actor.id, sectionId, subjectId, responsibility ?? null]
      );
      if (allocation) return section;
    }
    throw new ForbiddenException('Only authorized subject faculty for this subject and section may evaluate or award marks');
  }

  async assertLabTechAuthority(actor: Actor, sectionId: string, subjectId?: string) {
    const section = await this.fetchSectionWithBranch(sectionId);
    if (!section) throw new ForbiddenException('Section not found');
    if (has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL')) return section;
    if (has(actor, 'HOD') && actor.departmentId === section.branch.departmentId) return section;
    if (has(actor, 'LECTURER')) {
      const allocation = await this.db.queryOne(
        `SELECT "id" FROM "subject_faculty_assignments"
         WHERE "faculty_id" = $1 AND "section_id" = $2 AND "active" = true AND ($3::text IS NULL OR "subject_id" = $3)
         LIMIT 1`,
        [actor.id, sectionId, subjectId ?? null]
      );
      if (allocation) return section;
    }
    if (has(actor, 'LAB_TECHNICIAN')) {
      const lab = await this.db.queryOne(
        `SELECT "id" FROM "laboratory_technician_assignments"
         WHERE "technician_id" = $1 AND "section_id" = $2 AND "active" = true AND ($3::text IS NULL OR "subject_id" IS NULL OR "subject_id" = $3)
         LIMIT 1`,
        [actor.id, sectionId, subjectId ?? null]
      );
      if (lab) return section;
    }
    throw new ForbiddenException('Practical record is outside your assigned laboratory scope');
  }
}
