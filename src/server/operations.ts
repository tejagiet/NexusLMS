import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import jwt from 'jsonwebtoken';
import { hash } from '@node-rs/argon2';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Inject, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { authenticateNotificationPoll, AuthGuard, AuthRequest, invalidateSessionCache } from './auth';
import { academicDate, actorColumns, canCreate, courseAccess, dateInput, Db, deadline, has, identifier, input, institution, type QueryClient, scopeSql, userFrom } from './core';
import { queryMonitoringRows } from './learning';
import { defaultWebsiteUrl, MailerService } from './mailer';
import {
  EMPLOYEE_ROLE_PREFIX,
  encryptUserProfilePayload,
  lettersOnlyNameSchema,
  mobileInputSchema,
  nextEmployeeIdForRole,
  parseStudentPin
} from './security';
import type { Role } from './types';

const ALL_ROLES = ['STUDENT', 'LECTURER', 'LAB_TECHNICIAN', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN'] as const;
const HOD_MANAGEABLE_ROLES = new Set<Role>(['STUDENT', 'LECTURER', 'LAB_TECHNICIAN']);
const ROLE_ALIASES: Record<string, Role> = {
  student: 'STUDENT',
  lecturer: 'LECTURER',
  faculty: 'LECTURER',
  teacher: 'LECTURER',
  professor: 'LECTURER',
  labtechnician: 'LAB_TECHNICIAN',
  labtech: 'LAB_TECHNICIAN',
  technician: 'LAB_TECHNICIAN',
  hod: 'HOD',
  headofdepartment: 'HOD',
  viceprincipal: 'VICE_PRINCIPAL',
  vp: 'VICE_PRINCIPAL',
  principal: 'PRINCIPAL',
  admin: 'ADMIN',
  administrator: 'ADMIN',
  systemadmin: 'ADMIN',
  systemadministration: 'ADMIN'
};
const normalizeManagedRole = (raw?: string, fallback: Role = 'LECTURER'): Role => {
  if (!raw?.trim()) return fallback;
  const key = raw.trim().toLowerCase().replace(/[^a-z]/g, '');
  const matched = ROLE_ALIASES[key];
  if (!matched) {
    throw new BadRequestException(`Unsupported role "${raw.trim()}". Use LECTURER, LAB_TECHNICIAN, HOD, VICE_PRINCIPAL, PRINCIPAL, or ADMIN.`);
  }
  return matched;
};
const isTopManagement = (actor: ReturnType<typeof userFrom>) => has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL');
const assertManageAuthority = (actor: ReturnType<typeof userFrom>) => {
  if (isTopManagement(actor)) return { top: true as const, departmentId: null as string | null };
  if (has(actor, 'HOD') && actor.departmentId) return { top: false as const, departmentId: actor.departmentId };
  throw new ForbiddenException();
};
const formatRoleLabel = (role: Role): string => ({
  STUDENT: 'Student',
  LECTURER: 'Lecturer',
  LAB_TECHNICIAN: 'Lab Technician',
  HOD: 'Head of Department',
  VICE_PRINCIPAL: 'Vice Principal',
  PRINCIPAL: 'Principal',
  ADMIN: 'System Administrator'
}[role] ?? role);
const generateTemporaryPassword = (): string => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#';
  const bytes = randomBytes(12);
  let out = 'Nx';
  for (let i = 0; i < 10; i++) out += chars[bytes[i] % chars.length];
  return out;
};

const NOTICE_TYPES = [
  'ACADEMIC_NOTICE',
  'URGENT_ALERT',
  'PHYSICAL_NOTES',
  'EXAM_SCHEDULE',
  'RESULT_ALERT',
  'ASSIGNMENT_ALERT',
  'PRACTICAL_ALERT',
  'EVENT_CIRCULAR'
] as const;

const NOTICE_AUDIENCES = ['ALL', 'STUDENTS', 'STAFF'] as const;

type DispatchableNotice = {
  id: string;
  authorId: string;
  departmentId: string | null;
  sectionId: string | null;
  title: string;
  body: string;
  noticeType: string;
  targetAudience: string;
};

const optionalSheetText = (max: number) => z.string().trim().max(max).optional();

const studentRegistration = z.object({
  name: lettersOnlyNameSchema,
  pin: z.string().trim().min(1).max(64),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(256),
  mobile: mobileInputSchema,
  departmentId: z.union([identifier, z.literal('')]).optional(),
  department: optionalSheetText(120),
  branchId: z.union([identifier, z.literal('')]).optional(),
  branch: optionalSheetText(120),
  semester: optionalSheetText(80),
  sectionId: z.union([identifier, z.literal('')]).optional(),
  section: optionalSheetText(60),
  academicYear: optionalSheetText(40)
}).strict();

const DEFAULT_MOBILE_RELEASE = {
  appId: 'edu.giet.nexuslms',
  versionCode: 17,
  versionName: '1.7.2',
  apkUrl: 'https://nexusgpoly.in/downloads/NEXUS-LMS.apk',
  releaseNotes: 'Restored direct HTML5 video player settings, added Student Viewing Analytics with real watch metrics and admin-only override, and account/profile update email notifications (v1.7.2).',
  mandatory: false
};

@Controller()
export class OperationsController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(MailerService) private readonly mailer: MailerService
  ) {}

  private async issueEmailVerifyUrl(userId: string): Promise<{ websiteUrl: string; verifyUrl: string }> {
    const verifyToken = randomBytes(32).toString('hex');
    await this.db.execute(
      `UPDATE "User"
       SET "email_verify_token" = $2,
           "email_verify_expires_at" = NOW() + interval '7 days'
       WHERE "id" = $1`,
      [userId, verifyToken]
    );
    const websiteUrl = defaultWebsiteUrl();
    return {
      websiteUrl,
      verifyUrl: `${websiteUrl}/verify-email?token=${encodeURIComponent(verifyToken)}`
    };
  }

  @Get('health')
  async health() {
    await this.db.healthCheck();
    return { status: 'ok' };
  }

  @Get('mobile/version')
  async mobileVersion(@Req() req: AuthRequest) {
    let manifest: Record<string, unknown> = { ...DEFAULT_MOBILE_RELEASE };
    for (const candidate of [
      join(process.cwd(), 'public', 'downloads', 'apk-manifest.json'),
      join(process.cwd(), 'dist', 'downloads', 'apk-manifest.json')
    ]) {
      try {
        const raw = await readFile(candidate, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        manifest = { ...manifest, ...parsed };
        break;
      } catch {}
    }

    let apkSizeBytes: number | null = null;
    for (const apkCandidate of [
      join(process.cwd(), 'public', 'downloads', 'NEXUS-LMS.apk'),
      join(process.cwd(), 'dist', 'downloads', 'NEXUS-LMS.apk')
    ]) {
      try {
        const info = await stat(apkCandidate);
        if (info.isFile()) {
          apkSizeBytes = info.size;
          break;
        }
      } catch {}
    }

    const reqHostRaw = req.headers['x-forwarded-host'] ?? req.headers.host;
    const reqHost = Array.isArray(reqHostRaw) ? reqHostRaw[0] : reqHostRaw;
    const hostClean = reqHost?.split(',')[0]?.trim();
    const protoRaw = req.headers['x-forwarded-proto'];
    const proto = (Array.isArray(protoRaw) ? protoRaw[0] : protoRaw)?.split(',')[0]?.trim() || 'https';
    const configuredBase = (process.env.FRONTEND_URL || 'https://nexusgpoly.in').replace(/\/+$/, '');
    const publicBase = hostClean && !/^(localhost|127\.0\.0\.1)/i.test(hostClean) && !/lms\.gietpoly\.in/i.test(hostClean)
      ? `${proto}://${hostClean}`
      : (configuredBase.includes('lms.gietpoly.in') ? 'https://nexusgpoly.in' : configuredBase);

    return {
      ...manifest,
      apkUrl: `${publicBase}/downloads/NEXUS-LMS.apk`,
      apkSizeBytes
    };
  }

  @UseGuards(AuthGuard)
  @Get('contact/directory')
  async contactDirectory(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const contacts = await this.db.queryAll<{
      id: string;
      name: string;
      email: string;
      mobile: string | null;
      employeeId: string | null;
      role: string;
      departmentId: string | null;
      departmentName: string | null;
    }>(
      `SELECT u."id", u."name", u."email", u."mobile", u."employeeId",
              u."roles"[1]::text AS "role",
              u."departmentId", d."name" AS "departmentName"
       FROM "User" u
       LEFT JOIN "Department" d ON d."id" = u."departmentId"
       WHERE u."active" = TRUE
         AND 'HOD'::"Role" = ANY(u."roles")
         AND NOT ('ADMIN'::"Role" = ANY(u."roles"))
         AND ($1::text IS NULL OR u."departmentId" = $1)
       ORDER BY d."name" ASC NULLS LAST, u."name" ASC
       LIMIT 30`,
      [actor.departmentId ?? null]
    );
    return {
      institution: 'GIET Polytechnic College',
      portalUrl: 'https://nexusgpoly.in',
      appId: 'edu.giet.nexuslms',
      contacts
    };
  }

  @Post('contact/message')
  async submitContactMessage(@Req() req: AuthRequest, @Body() body: unknown) {
    // Optionally resolve signed-in actor without requiring auth.
    let actor: { id: string; name: string; email: string; departmentId: string | null } | null = null;
    try {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        const verified = jwt.verify(authHeader.slice(7), process.env.JWT_ACCESS_SECRET!, {
          issuer: 'nexus-lms',
          algorithms: ['HS256']
        });
        if (typeof verified !== 'string' && typeof verified.sub === 'string') {
          actor = await this.db.queryOne<{ id: string; name: string; email: string; departmentId: string | null }>(
            `SELECT "id", "name", "email", "departmentId" FROM "User" WHERE "id" = $1 AND "active" = TRUE`,
            [verified.sub]
          );
        }
      }
    } catch {}

    const data = input(z.object({
      category: z.string().trim().min(2).max(80),
      subject: z.string().trim().min(3).max(160),
      message: z.string().trim().min(5).max(2000),
      mobile: mobileInputSchema,
      senderName: z.string().trim().min(2).max(120).optional(),
      senderEmail: z.string().trim().email().max(254).toLowerCase().optional()
    }).strict(), body);

    const senderName = actor?.name || data.senderName?.trim() || '';
    const senderEmail = actor?.email || data.senderEmail?.trim() || '';
    if (!actor && (!senderName || !senderEmail)) {
      throw new BadRequestException('Please provide your name and email address to send a message.');
    }

    const recipients = await this.db.queryAll<{ id: string }>(
      `SELECT DISTINCT u."id"
       FROM "User" u
       WHERE u."active" = TRUE
         AND ($1::text IS NULL OR u."id" <> $1)
         AND (
           u."roles" && ARRAY['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL']::"Role"[]
           OR ('HOD'::"Role" = ANY(u."roles") AND ($2::text IS NULL OR u."departmentId" = $2))
         )`,
      [actor?.id ?? null, actor?.departmentId ?? null]
    );

    const senderLine = `${senderName}${data.mobile ? ` (${data.mobile})` : ` (${senderEmail})`}`;
    const fullBody = `[${data.category}] From ${senderLine}: ${data.message}`;
    const snippet = fullBody.length > 260 ? fullBody.slice(0, 257) + '...' : fullBody;
    const title = `Support · ${data.subject}`.slice(0, 160);
    const contactId = randomUUID();

    await this.db.transaction(async tx => {
      await tx.execute(
        `INSERT INTO "contact_messages" ("id", "sender_id", "sender_name", "sender_email", "department_id", "category", "subject", "message", "callback_mobile", "status")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'OPEN')`,
        [
          contactId,
          actor?.id ?? null,
          senderName,
          senderEmail,
          actor?.departmentId ?? null,
          data.category,
          data.subject,
          data.message,
          data.mobile ?? null
        ]
      );
      if (recipients.length) {
        const ids = recipients.map(() => randomUUID());
        const userIds = recipients.map(r => r.id);
        await tx.execute(
          `INSERT INTO "notifications" ("id", "user_id", "kind", "title", "message", "link", "sender_id")
           SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[])`,
          [
            ids,
            userIds,
            userIds.map(() => 'SUPPORT_REQUEST'),
            userIds.map(() => title),
            userIds.map(() => snippet),
            userIds.map(() => '/admin/contact'),
            userIds.map(() => actor?.id ?? null)
          ]
        );
      }
      if (actor) {
        await tx.execute(
          `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CONTACT_SUPPORT', $3)`,
          [randomUUID(), actor.id, data.subject]
        );
      }
    });

    return { ok: true, id: contactId, recipientsNotified: recipients.length };
  }

  @UseGuards(AuthGuard)
  @Get('admin/contact-messages')
  async adminContactMessages(@Req() req: AuthRequest) {
    const scopeAuth = assertManageAuthority(userFrom(req));
    const whereClause = scopeAuth.top ? '' : `WHERE cm."department_id" = $1`;
    const params = scopeAuth.top ? [] : [scopeAuth.departmentId];
    return this.db.queryAll<{
      id: string;
      category: string;
      subject: string;
      message: string;
      callbackMobile: string | null;
      status: string;
      adminReply: string | null;
      reviewedAt: Date | null;
      createdAt: Date;
      senderId: string;
      senderName: string;
      senderEmail: string;
      senderPin: string | null;
      senderEmployeeId: string | null;
      senderMobile: string | null;
      senderRole: string;
      departmentName: string | null;
      reviewedByName: string | null;
    }>(
      `SELECT cm."id", cm."category", cm."subject", cm."message",
              cm."callback_mobile" AS "callbackMobile", cm."status",
              cm."admin_reply" AS "adminReply", cm."reviewed_at" AS "reviewedAt", cm."created_at" AS "createdAt",
              cm."sender_id" AS "senderId",
              COALESCE(u."name", cm."sender_name", 'Guest') AS "senderName",
              COALESCE(u."email", cm."sender_email", '') AS "senderEmail",
              u."pin" AS "senderPin", u."employeeId" AS "senderEmployeeId",
              COALESCE(u."mobile", cm."callback_mobile") AS "senderMobile",
              COALESCE(u."roles"[1]::text, 'GUEST') AS "senderRole",
              d."name" AS "departmentName",
              r."name" AS "reviewedByName"
       FROM "contact_messages" cm
       LEFT JOIN "User" u ON u."id" = cm."sender_id"
       LEFT JOIN "Department" d ON d."id" = COALESCE(cm."department_id", u."departmentId")
       LEFT JOIN "User" r ON r."id" = cm."reviewed_by"
       ${whereClause}
       ORDER BY CASE cm."status" WHEN 'OPEN' THEN 0 WHEN 'REVIEWED' THEN 1 ELSE 2 END, cm."created_at" DESC
       LIMIT 200`,
      params
    );
  }

  @UseGuards(AuthGuard)
  @Patch('admin/contact-messages/:id')
  async updateContactMessage(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const scopeAuth = assertManageAuthority(userFrom(req));
    const actor = userFrom(req);
    const cleanId = input(identifier, id);
    const data = input(z.object({
      status: z.enum(['OPEN', 'REVIEWED', 'RESOLVED']),
      adminReply: z.union([z.string().trim().max(2000), z.null()]).optional()
    }).strict(), body);

    const existing = await this.db.queryOne<{
      id: string; senderId: string; departmentId: string | null; subject: string;
    }>(
      `SELECT "id", "sender_id" AS "senderId", "department_id" AS "departmentId", "subject"
       FROM "contact_messages" WHERE "id" = $1 LIMIT 1`,
      [cleanId]
    );
    if (!existing) throw new NotFoundException('Contact message not found');
    if (!scopeAuth.top && existing.departmentId !== scopeAuth.departmentId) {
      throw new ForbiddenException();
    }

    const replyText = data.adminReply !== undefined ? (data.adminReply?.trim() || null) : undefined;
    return this.db.transaction(async tx => {
      const updated = await tx.queryOne<{
        id: string; status: string; adminReply: string | null; reviewedAt: Date | null;
      }>(
        `UPDATE "contact_messages"
         SET "status" = $2,
             "admin_reply" = CASE WHEN $3::boolean THEN $4 ELSE "admin_reply" END,
             "reviewed_by" = CASE WHEN $2 = 'OPEN' THEN NULL ELSE $5 END,
             "reviewed_at" = CASE WHEN $2 = 'OPEN' THEN NULL ELSE NOW() END
         WHERE "id" = $1
         RETURNING "id", "status", "admin_reply" AS "adminReply", "reviewed_at" AS "reviewedAt"`,
        [cleanId, data.status, replyText !== undefined, replyText ?? null, actor.id]
      );

      if (data.status !== 'OPEN' || replyText) {
        const msg = replyText
          ? `${actor.name} replied: ${replyText.slice(0, 220)}`
          : `Your support message "${existing.subject}" was marked ${data.status.toLowerCase()} by ${actor.name}.`;
        await tx.execute(
          `INSERT INTO "notifications" ("id", "user_id", "kind", "title", "message", "link", "sender_id")
           VALUES ($1, $2, 'SUPPORT_REPLY', $3, $4, '/contact', $5)`,
          [randomUUID(), existing.senderId, `Response · ${existing.subject}`.slice(0, 160), msg, actor.id]
        );
      }

      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'UPDATE_CONTACT_MESSAGE', $3)`,
        [randomUUID(), actor.id, `${cleanId}:${data.status}`]
      );
      return updated;
    });
  }

  @UseGuards(AuthGuard)
  @Get('admin/academic-structure')
  async academicStructure(@Req() req: AuthRequest) {
    const scopeAuth = assertManageAuthority(userFrom(req));
    const deptFilter = scopeAuth.top ? '' : `WHERE "id" = $1`;
    const deptParams = scopeAuth.top ? [] : [scopeAuth.departmentId];
    const [departments, branches, sections] = await Promise.all([
      this.db.queryAll<{ id: string; code: string; name: string; institution_id: string | null }>(
        `SELECT "id", "code", "name", "institution_id" FROM "Department" ${deptFilter} ORDER BY "name" ASC`,
        deptParams
      ),
      this.db.queryAll<{ id: string; name: string; departmentId: string; parentId: string | null; code: string | null }>(
        `SELECT "id", "name", "departmentId", "parentId", "code" FROM "Branch" ${scopeAuth.top ? '' : 'WHERE "departmentId" = $1'} ORDER BY "name" ASC`,
        deptParams
      ),
      this.db.queryAll<{
        id: string; name: string; semester: string; branchId: string;
        academic_year_id: string | null; year_of_study_id: string | null; semester_id: string | null; active: boolean;
      }>(
        `SELECT "id", "name", "semester", "branchId", "academic_year_id", "year_of_study_id", "semester_id", "active"
         FROM "AcademicSection"
         ORDER BY "semester" ASC, "name" ASC`
      )
    ]);

    const sectionsByBranch = new Map<string, typeof sections>();
    for (const s of sections) {
      const list = sectionsByBranch.get(s.branchId) ?? [];
      list.push(s);
      sectionsByBranch.set(s.branchId, list);
    }
    const branchesByDept = new Map<string, (typeof branches[number] & { sections: typeof sections })[]>();
    for (const b of branches) {
      const list = branchesByDept.get(b.departmentId) ?? [];
      list.push({ ...b, sections: sectionsByBranch.get(b.id) ?? [] });
      branchesByDept.set(b.departmentId, list);
    }
    return departments.map(d => ({
      ...d,
      branches: branchesByDept.get(d.id) ?? []
    }));
  }

  @UseGuards(AuthGuard)
  @Post('admin/academic-structure')
  async createAcademicUnit(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const scopeAuth = assertManageAuthority(actor);
    const name = z.string().trim().min(1).max(120);
    const data = input(z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('department'), name, code: z.string().trim().min(1).max(24).toUpperCase() }),
      z.object({ kind: z.literal('branch'), name, departmentId: identifier, parentId: z.union([identifier, z.literal('')]).optional() }),
      z.object({ kind: z.literal('section'), name, branchId: identifier, semester: z.enum(['First year (Semesters 1 and 2)', 'Semester 3', 'Semester 4', 'Semester 5', 'Semester 6']) })
    ]), body);
    if (data.kind === 'department') {
      if (!scopeAuth.top) throw new ForbiddenException('Only institutional administrators and management can create departments');
      return this.db.queryOne(
        `INSERT INTO "Department" ("id", "code", "name") VALUES ($1, $2, $3) RETURNING "id", "code", "name"`,
        [randomUUID(), data.code, data.name]
      );
    }
    if (data.kind === 'branch') {
      if (!scopeAuth.top && data.departmentId !== scopeAuth.departmentId) throw new ForbiddenException();
      if (data.parentId) {
        const parent = await this.db.queryOne<{ id: string }>(
          `SELECT "id" FROM "Branch" WHERE "id" = $1 AND "departmentId" = $2 AND "parentId" IS NULL`,
          [data.parentId, data.departmentId]
        );
        if (!parent) throw new ForbiddenException('Choose a main branch in this department');
      }
      return this.db.queryOne(
        `INSERT INTO "Branch" ("id", "departmentId", "name", "parentId") VALUES ($1, $2, $3, $4)
         RETURNING "id", "departmentId", "name", "parentId"`,
        [randomUUID(), data.departmentId, data.name, data.parentId || null]
      );
    }
    if (!scopeAuth.top) {
      const branch = await this.db.queryOne<{ departmentId: string }>(`SELECT "departmentId" FROM "Branch" WHERE "id" = $1`, [data.branchId]);
      if (!branch || branch.departmentId !== scopeAuth.departmentId) throw new ForbiddenException();
    }
    return this.db.queryOne(
      `INSERT INTO "AcademicSection" ("id", "branchId", "semester", "name") VALUES ($1, $2, $3, $4)
       RETURNING "id", "branchId", "semester", "name"`,
      [randomUUID(), data.branchId, data.semester, data.name]
    );
  }

  @UseGuards(AuthGuard)
  @Delete('admin/academic-structure/:kind/:id')
  async deleteAcademicUnit(@Req() req: AuthRequest, @Param('kind') kind: string, @Param('id') id: string) {
    const actor = userFrom(req);
    const scopeAuth = assertManageAuthority(actor);
    const cleanId = input(identifier, id);
    if (kind !== 'department' && kind !== 'branch' && kind !== 'section') {
      throw new ForbiddenException('Invalid academic unit type');
    }
    if (kind === 'department') {
      if (!scopeAuth.top) throw new ForbiddenException('Only institutional administrators and management can delete departments');
      return this.db.transaction(async tx => {
        const existing = await tx.queryOne<{ id: string }>(`SELECT "id" FROM "Department" WHERE "id" = $1`, [cleanId]);
        if (!existing) throw new NotFoundException('Department not found');
        const branchIds = (await tx.queryAll<{ id: string }>(`SELECT "id" FROM "Branch" WHERE "departmentId" = $1`, [cleanId])).map(b => b.id);
        if (branchIds.length) {
          const secIds = (await tx.queryAll<{ id: string }>(`SELECT "id" FROM "AcademicSection" WHERE "branchId" = ANY($1::text[])`, [branchIds])).map(s => s.id);
          if (secIds.length) {
            await tx.execute(`UPDATE "User" SET "sectionId" = NULL WHERE "sectionId" = ANY($1::text[])`, [secIds]);
            await tx.execute(`UPDATE "Course" SET "audienceSectionId" = NULL WHERE "audienceSectionId" = ANY($1::text[])`, [secIds]);
            await tx.execute(`DELETE FROM "AcademicSection" WHERE "id" = ANY($1::text[])`, [secIds]);
          }
          await tx.execute(`UPDATE "Course" SET "branch_id" = NULL WHERE "branch_id" = ANY($1::text[])`, [branchIds]);
          await tx.execute(`UPDATE "Branch" SET "parentId" = NULL WHERE "parentId" = ANY($1::text[])`, [branchIds]);
          await tx.execute(`DELETE FROM "Branch" WHERE "id" = ANY($1::text[])`, [branchIds]);
        }
        await tx.execute(`UPDATE "User" SET "departmentId" = NULL WHERE "departmentId" = $1`, [cleanId]);
        await tx.execute(`UPDATE "Course" SET "departmentId" = NULL WHERE "departmentId" = $1`, [cleanId]);
        await tx.execute(`DELETE FROM "Department" WHERE "id" = $1`, [cleanId]);
        await tx.execute(`INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'DELETE_DEPARTMENT', $3)`, [randomUUID(), actor.id, cleanId]);
        return { ok: true, id: cleanId };
      });
    }
    if (kind === 'branch') {
      return this.db.transaction(async tx => {
        const existing = await tx.queryOne<{ id: string; departmentId: string }>(`SELECT "id", "departmentId" FROM "Branch" WHERE "id" = $1`, [cleanId]);
        if (!existing) throw new NotFoundException('Branch not found');
        if (!scopeAuth.top && existing.departmentId !== scopeAuth.departmentId) throw new ForbiddenException();
        const childBranches = (await tx.queryAll<{ id: string }>(`SELECT "id" FROM "Branch" WHERE "parentId" = $1`, [cleanId])).map(b => b.id);
        const allBranchIds = [cleanId, ...childBranches];
        const secIds = (await tx.queryAll<{ id: string }>(`SELECT "id" FROM "AcademicSection" WHERE "branchId" = ANY($1::text[])`, [allBranchIds])).map(s => s.id);
        if (secIds.length) {
          await tx.execute(`UPDATE "User" SET "sectionId" = NULL WHERE "sectionId" = ANY($1::text[])`, [secIds]);
          await tx.execute(`UPDATE "Course" SET "audienceSectionId" = NULL WHERE "audienceSectionId" = ANY($1::text[])`, [secIds]);
          await tx.execute(`DELETE FROM "AcademicSection" WHERE "id" = ANY($1::text[])`, [secIds]);
        }
        await tx.execute(`UPDATE "Course" SET "branch_id" = NULL WHERE "branch_id" = ANY($1::text[])`, [allBranchIds]);
        await tx.execute(`DELETE FROM "Branch" WHERE "id" = ANY($1::text[])`, [childBranches]);
        await tx.execute(`DELETE FROM "Branch" WHERE "id" = $1`, [cleanId]);
        await tx.execute(`INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'DELETE_BRANCH', $3)`, [randomUUID(), actor.id, cleanId]);
        return { ok: true, id: cleanId };
      });
    }
    return this.db.transaction(async tx => {
      const existing = await tx.queryOne<{ id: string; departmentId: string }>(
        `SELECT s."id", b."departmentId" FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" WHERE s."id" = $1`,
        [cleanId]
      );
      if (!existing) throw new NotFoundException('Section not found');
      if (!scopeAuth.top && existing.departmentId !== scopeAuth.departmentId) throw new ForbiddenException();
      await tx.execute(`UPDATE "User" SET "sectionId" = NULL WHERE "sectionId" = $1`, [cleanId]);
      await tx.execute(`UPDATE "Course" SET "audienceSectionId" = NULL WHERE "audienceSectionId" = $1`, [cleanId]);
      await tx.execute(`DELETE FROM "AcademicSection" WHERE "id" = $1`, [cleanId]);
      await tx.execute(`INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'DELETE_SECTION', $3)`, [randomUUID(), actor.id, cleanId]);
      return { ok: true, id: cleanId };
    });
  }

  @UseGuards(AuthGuard)
  @Post('rankings/preference')
  rankingPreference(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const { enabled } = input(z.object({ enabled: z.boolean() }), body);
    return this.db.queryOne<{ rankingOptIn: boolean }>(
      `UPDATE "User" SET "rankingOptIn" = $2 WHERE "id" = $1 RETURNING "rankingOptIn"`,
      [actor.id, enabled]
    );
  }

  @UseGuards(AuthGuard)
  @Get('rankings')
  async rankings(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const viewerRow = await this.db.queryOne<{
      rankingOptIn: boolean;
      name: string;
      secId: string | null; secName: string | null; secSemester: string | null; branchName: string | null;
    }>(
      `SELECT u."rankingOptIn", u."name", s."id" AS "secId", s."name" AS "secName", s."semester" AS "secSemester", b."name" AS "branchName"
       FROM "User" u
       LEFT JOIN "AcademicSection" s ON s."id" = u."sectionId"
       LEFT JOIN "Branch" b ON b."id" = s."branchId"
       WHERE u."id" = $1`,
      [actor.id]
    );
    if (!viewerRow) throw new ForbiddenException();
    const viewer = {
      rankingOptIn: viewerRow.rankingOptIn,
      name: viewerRow.name,
      section: viewerRow.secId
        ? { id: viewerRow.secId, name: viewerRow.secName!, semester: viewerRow.secSemester!, branch: { name: viewerRow.branchName! } }
        : null
    };
    if (!viewer.section) return { ...viewer, rankings: [] };

    const peers = await this.db.queryAll<{ name: string; points: number }>(
      `SELECT u."name",
              (
                (SELECT COUNT(*)::int FROM "physical_notes_submissions" pns WHERE pns."student_id" = u."id" AND pns."status" = 'VERIFIED'::"PhysicalNoteStatus" AND pns."verified_at" IS NOT NULL)
                + (SELECT COUNT(*)::int FROM "PracticalRecord" pr WHERE pr."studentId" = u."id" AND pr."verifiedAt" IS NOT NULL)
                + (SELECT COUNT(*)::int FROM "academic_achievements" aa WHERE aa."student_id" = u."id")
              ) AS "points"
       FROM "User" u
       WHERE u."sectionId" = $1 AND u."rankingOptIn" = TRUE AND u."active" = TRUE AND 'STUDENT'::"Role" = ANY(u."roles")`,
      [viewer.section.id]
    );
    const rankings = peers
      .map(entry => ({
        displayName: entry.name,
        points: entry.points
      }))
      .sort((a, b) => b.points - a.points || a.displayName.localeCompare(b.displayName));
    let rank = 0;
    return {
      ...viewer,
      rankings: rankings.map((entry, i) => {
        if (i === 0 || rankings[i - 1].points !== entry.points) rank = i + 1;
        return { name: entry.displayName, points: entry.points, rank };
      })
    };
  }

  private studentScope(actor: ReturnType<typeof userFrom>): { departmentId?: string } {
    if (institution(actor)) return {};
    if (actor.departmentId && has(actor, 'HOD', 'LECTURER')) return { departmentId: actor.departmentId };
    throw new ForbiddenException();
  }

  private studentFilterSql(actor: ReturnType<typeof userFrom>, alias = 'u', startParam = 1) {
    const restriction = this.studentScope(actor);
    const params: unknown[] = [];
    const clauses: string[] = [`'STUDENT'::"Role" = ANY(${alias}."roles")`];
    if (restriction.departmentId) {
      clauses.push(`${alias}."departmentId" = $${startParam + params.length}`);
      params.push(restriction.departmentId);
    }
    if (has(actor, 'LECTURER') && !institution(actor) && !has(actor, 'HOD')) {
      clauses.push(`EXISTS (SELECT 1 FROM "Enrollment" e JOIN "Course" c ON c."id" = e."courseId" WHERE e."userId" = ${alias}."id" AND c."ownerId" = $${startParam + params.length})`);
      params.push(actor.id);
    }
    return { sql: clauses.join(' AND '), params, restriction };
  }

  @UseGuards(AuthGuard)
  @Get('students')
  async directory(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const filter = this.studentFilterSql(actor, 'u', 1);
    const rows = await this.db.queryAll<{
      id: string; name: string; pin: string | null; email: string; mobile: string | null;
      active: boolean; sectionId: string | null;
      deptId: string | null; deptCode: string | null; deptName: string | null;
      secId: string | null; secName: string | null; secSemester: string | null;
      branchId: string | null; branchName: string | null;
      enrollmentsCount: number; verifiedNotesCount: number;
    }>(
      `SELECT u."id", u."name", u."pin", u."email", u."mobile", u."active", u."sectionId",
              d."id" AS "deptId", d."code" AS "deptCode", d."name" AS "deptName",
              s."id" AS "secId", s."name" AS "secName", s."semester" AS "secSemester",
              b."id" AS "branchId", b."name" AS "branchName",
              (SELECT COUNT(*)::int FROM "Enrollment" e WHERE e."userId" = u."id") AS "enrollmentsCount",
              (SELECT COUNT(*)::int FROM "physical_notes_submissions" pns WHERE pns."student_id" = u."id" AND pns."status" = 'VERIFIED'::"PhysicalNoteStatus") AS "verifiedNotesCount"
       FROM "User" u
       LEFT JOIN "Department" d ON d."id" = u."departmentId"
       LEFT JOIN "AcademicSection" s ON s."id" = u."sectionId"
       LEFT JOIN "Branch" b ON b."id" = s."branchId"
       WHERE ${filter.sql}
       ORDER BY u."name" ASC`,
      filter.params
    );

    return rows
      .map(row => ({
        id: row.id,
        name: row.name,
        pin: row.pin,
        pinDetails: row.pin ? parseStudentPin(row.pin) : null,
        email: row.email,
        mobile: row.mobile,
        active: row.active,
        sectionId: row.sectionId,
        department: row.deptId ? { id: row.deptId, code: row.deptCode!, name: row.deptName! } : null,
        section: row.secId
          ? { id: row.secId, name: row.secName!, semester: row.secSemester!, branch: { id: row.branchId!, name: row.branchName! } }
          : null,
        _count: {
          enrollments: row.enrollmentsCount,
          physicalSubmissions: row.verifiedNotesCount
        }
      }))
      .sort((a, b) => (a.pin ?? '').localeCompare(b.pin ?? '', undefined, { numeric: true, sensitivity: 'base' }) || a.name.localeCompare(b.name));
  }

  @UseGuards(AuthGuard)
  @Get('students/analytics')
  async studentAnalyticsSummary(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const filter = this.studentFilterSql(actor, 'u', 1);
    const students = await this.db.queryAll<{
      id: string; name: string; pin: string | null; active: boolean;
      deptId: string | null; deptCode: string | null; deptName: string | null;
      secId: string | null; secName: string | null; secSemester: string | null; branchName: string | null;
    }>(
      `SELECT u."id", u."name", u."pin", u."active",
              d."id" AS "deptId", d."code" AS "deptCode", d."name" AS "deptName",
              s."id" AS "secId", s."name" AS "secName", s."semester" AS "secSemester", b."name" AS "branchName"
       FROM "User" u
       LEFT JOIN "Department" d ON d."id" = u."departmentId"
       LEFT JOIN "AcademicSection" s ON s."id" = u."sectionId"
       LEFT JOIN "Branch" b ON b."id" = s."branchId"
       WHERE ${filter.sql}
       ORDER BY u."name" ASC, u."id" ASC`,
      filter.params
    );
    const studentIds = students.map(s => s.id);
    if (!studentIds.length) return [];

    const sc = scopeSql(actor, 'c', 2);
    const [enrollments, progressCounts, submissions, physicalCounts, practicalCounts] = await Promise.all([
      this.db.queryAll<{ userId: string; courseId: string }>(
        `SELECT e."userId", e."courseId"
         FROM "Enrollment" e
         JOIN "Course" c ON c."id" = e."courseId"
         WHERE e."userId" = ANY($1::text[]) AND (${sc.sql})`,
        [studentIds, ...sc.params]
      ),
      this.db.queryAll<{ userId: string; count: number }>(
        `SELECT p."userId", COUNT(*)::int AS "count"
         FROM "Progress" p
         JOIN "Lesson" l ON l."id" = p."lessonId"
         JOIN "Course" c ON c."id" = l."courseId"
         WHERE p."userId" = ANY($1::text[]) AND p."completed" = TRUE AND (${sc.sql})
         GROUP BY p."userId"`,
        [studentIds, ...sc.params]
      ),
      this.db.queryAll<{ userId: string; score: number | null }>(
        `SELECT s."userId", s."score"
         FROM "Submission" s
         JOIN "Assignment" a ON a."id" = s."assignmentId"
         JOIN "Course" c ON c."id" = a."courseId"
         WHERE s."userId" = ANY($1::text[]) AND (${sc.sql})`,
        [studentIds, ...sc.params]
      ),
      this.db.queryAll<{ studentId: string; count: number }>(
        `SELECT pns."student_id" AS "studentId", COUNT(*)::int AS "count"
         FROM "physical_notes_submissions" pns
         JOIN "Course" c ON c."id" = pns."course_id"
         WHERE pns."student_id" = ANY($1::text[]) AND pns."status" = 'VERIFIED'::"PhysicalNoteStatus" AND pns."verified_at" IS NOT NULL AND (${sc.sql})
         GROUP BY pns."student_id"`,
        [studentIds, ...sc.params]
      ),
      this.db.queryAll<{ studentId: string; count: number }>(
        `SELECT pr."studentId", COUNT(*)::int AS "count"
         FROM "PracticalRecord" pr
         JOIN "Course" c ON c."id" = pr."courseId"
         WHERE pr."studentId" = ANY($1::text[]) AND pr."verifiedAt" IS NOT NULL AND (${sc.sql})
         GROUP BY pr."studentId"`,
        [studentIds, ...sc.params]
      )
    ]);

    const courseIds = [...new Set(enrollments.map(e => e.courseId))];
    const lessonCounts = courseIds.length
      ? await this.db.queryAll<{ courseId: string; count: number }>(
          `SELECT "courseId", COUNT(*)::int AS "count" FROM "Lesson" WHERE "courseId" = ANY($1::text[]) GROUP BY "courseId"`,
          [courseIds]
        )
      : [];

    const lessonCountByCourse = new Map(lessonCounts.map(l => [l.courseId, l.count]));
    const enrByStudent = new Map<string, string[]>();
    for (const e of enrollments) {
      const list = enrByStudent.get(e.userId);
      if (list) list.push(e.courseId);
      else enrByStudent.set(e.userId, [e.courseId]);
    }
    const progressByStudent = new Map(progressCounts.map(p => [p.userId, p.count]));
    const subsByStudent = new Map<string, { count: number; grades: number[] }>();
    for (const s of submissions) {
      let entry = subsByStudent.get(s.userId);
      if (!entry) {
        entry = { count: 0, grades: [] };
        subsByStudent.set(s.userId, entry);
      }
      entry.count += 1;
      if (s.score !== null) entry.grades.push(s.score);
    }
    const notesByStudent = new Map(physicalCounts.map(n => [n.studentId, n.count]));
    const practicalsByStudent = new Map(practicalCounts.map(p => [p.studentId, p.count]));

    const mapped = students.map(student => {
      const enrolledCourses = enrByStudent.get(student.id) ?? [];
      const totalLessons = enrolledCourses.reduce((sum, cId) => sum + (lessonCountByCourse.get(cId) ?? 0), 0);
      const subInfo = subsByStudent.get(student.id);
      const grades = subInfo?.grades ?? [];
      return {
        id: student.id,
        name: student.name,
        pin: student.pin,
        active: student.active,
        department: student.deptId ? { id: student.deptId, code: student.deptCode!, name: student.deptName! } : null,
        section: student.secId ? { id: student.secId, name: student.secName!, semester: student.secSemester!, branch: { name: student.branchName! } } : null,
        courses: enrolledCourses.length,
        lessons: progressByStudent.get(student.id) ?? 0,
        totalLessons,
        assignments: subInfo?.count ?? 0,
        average: grades.length ? Math.round(grades.reduce((sum, score) => sum + score, 0) / grades.length) : null,
        notebooks: notesByStudent.get(student.id) ?? 0,
        practicals: practicalsByStudent.get(student.id) ?? 0
      };
    });
    return mapped.sort((a, b) => (a.pin ?? '').localeCompare(b.pin ?? '', undefined, { numeric: true, sensitivity: 'base' }) || a.name.localeCompare(b.name));
  }

  @UseGuards(AuthGuard)
  @Get('students/:id/analytics')
  async studentAnalytics(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    const studentId = input(identifier, id);
    const filter = this.studentFilterSql(actor, 'u', 2);
    const student = await this.db.queryOne<{
      id: string; name: string; pin: string | null; email: string;
      deptCode: string | null; deptName: string | null;
      secId: string | null; secName: string | null; secSemester: string | null; branchName: string | null;
    }>(
      `SELECT u."id", u."name", u."pin", u."email",
              d."code" AS "deptCode", d."name" AS "deptName",
              s."id" AS "secId", s."name" AS "secName", s."semester" AS "secSemester", b."name" AS "branchName"
       FROM "User" u
       LEFT JOIN "Department" d ON d."id" = u."departmentId"
       LEFT JOIN "AcademicSection" s ON s."id" = u."sectionId"
       LEFT JOIN "Branch" b ON b."id" = s."branchId"
       WHERE u."id" = $1 AND ${filter.sql}`,
      [studentId, ...filter.params]
    );
    if (!student) throw new ForbiddenException();

    const sc = scopeSql(actor, 'c', 2);
    const [enrollments, progressRows, submissionRows, physicalRows, practicalRows] = await Promise.all([
      this.db.queryAll<{ createdAt: Date; id: string; title: string; status: string; lessonsCount: number }>(
        `SELECT e."createdAt", c."id", c."title", c."status",
                (SELECT COUNT(*)::int FROM "Lesson" l WHERE l."courseId" = c."id") AS "lessonsCount"
         FROM "Enrollment" e
         JOIN "Course" c ON c."id" = e."courseId"
         WHERE e."userId" = $1 AND (${sc.sql})
         ORDER BY e."createdAt" DESC`,
        [studentId, ...sc.params]
      ),
      this.db.queryAll<{ courseId: string }>(
        `SELECT l."courseId"
         FROM "Progress" p
         JOIN "Lesson" l ON l."id" = p."lessonId"
         JOIN "Course" c ON c."id" = l."courseId"
         WHERE p."userId" = $1 AND p."completed" = TRUE AND (${sc.sql})`,
        [studentId, ...sc.params]
      ),
      this.db.queryAll<{ score: number | null; courseId: string }>(
        `SELECT s."score", a."courseId"
         FROM "Submission" s
         JOIN "Assignment" a ON a."id" = s."assignmentId"
         JOIN "Course" c ON c."id" = a."courseId"
         WHERE s."userId" = $1 AND (${sc.sql})`,
        [studentId, ...sc.params]
      ),
      this.db.queryAll<{ courseId: string }>(
        `SELECT pns."course_id" AS "courseId"
         FROM "physical_notes_submissions" pns
         JOIN "Course" c ON c."id" = pns."course_id"
         WHERE pns."student_id" = $1 AND pns."status" = 'VERIFIED'::"PhysicalNoteStatus" AND pns."verified_at" IS NOT NULL AND (${sc.sql})`,
        [studentId, ...sc.params]
      ),
      this.db.queryAll<{ courseId: string }>(
        `SELECT pr."courseId"
         FROM "PracticalRecord" pr
         JOIN "Course" c ON c."id" = pr."courseId"
         WHERE pr."studentId" = $1 AND pr."verifiedAt" IS NOT NULL AND (${sc.sql})`,
        [studentId, ...sc.params]
      )
    ]);

    return {
      id: student.id,
      name: student.name,
      pin: student.pin,
      email: student.email,
      department: student.deptCode ? { code: student.deptCode, name: student.deptName! } : null,
      section: student.secId
        ? { id: student.secId, name: student.secName!, semester: student.secSemester!, branch: { name: student.branchName! } }
        : null,
      courses: enrollments.map(course => ({
        id: course.id,
        title: course.title,
        status: course.status,
        createdAt: course.createdAt,
        lessons: course.lessonsCount,
        completedLessons: progressRows.filter(p => p.courseId === course.id).length,
        assignments: submissionRows.filter(s => s.courseId === course.id).length,
        grades: submissionRows.filter(s => s.courseId === course.id && s.score !== null).map(s => s.score!),
        notebooks: physicalRows.filter(n => n.courseId === course.id).length,
        practicals: practicalRows.filter(p => p.courseId === course.id).length
      }))
    };
  }

  @UseGuards(AuthGuard)
  @Get('students/departments')
  async departments(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const restriction = this.studentScope(actor);
    const params: unknown[] = restriction.departmentId ? [restriction.departmentId] : [];
    const whereClause = restriction.departmentId ? `WHERE "id" = $1` : '';

    const departments = await this.db.queryAll<{ id: string; name: string }>(
      `SELECT "id", "name" FROM "Department" ${whereClause} ORDER BY "name" ASC`,
      params
    );
    if (!departments.length) return [];

    const deptIds = departments.map(d => d.id);
    const branches = await this.db.queryAll<{ id: string; parentId: string | null; name: string; departmentId: string }>(
      `SELECT "id", "parentId", "name", "departmentId" FROM "Branch" WHERE "departmentId" = ANY($1::text[])`,
      [deptIds]
    );
    const branchIds = branches.map(b => b.id);
    const sections = branchIds.length
      ? await this.db.queryAll<{ id: string; name: string; semester: string; branchId: string }>(
          `SELECT "id", "name", "semester", "branchId" FROM "AcademicSection" WHERE "branchId" = ANY($1::text[])`,
          [branchIds]
        )
      : [];

    const secByBranch = new Map<string, { id: string; name: string; semester: string }[]>();
    for (const s of sections) {
      const list = secByBranch.get(s.branchId) ?? [];
      list.push({ id: s.id, name: s.name, semester: s.semester });
      secByBranch.set(s.branchId, list);
    }
    const branchByDept = new Map<string, { id: string; parentId: string | null; name: string; sections: { id: string; name: string; semester: string }[] }[]>();
    for (const b of branches) {
      const list = branchByDept.get(b.departmentId) ?? [];
      list.push({ id: b.id, parentId: b.parentId, name: b.name, sections: secByBranch.get(b.id) ?? [] });
      branchByDept.set(b.departmentId, list);
    }
    return departments.map(d => ({
      id: d.id,
      name: d.name,
      branches: branchByDept.get(d.id) ?? []
    }));
  }

  @UseGuards(AuthGuard)
  @Post('students')
  async registerStudent(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const restriction = this.studentScope(actor);
    const raw = (body && typeof body === 'object') ? body as Record<string, unknown> : {};
    const { sendCredentials: sendCredsRaw, ...studentBody } = raw;
    const sendCredentials = sendCredsRaw !== false;
    const data = input(studentRegistration, studentBody);
    const created = (await this.registerStudents(actor, restriction, [{ ...data, mobile: data.mobile ?? null }]))[0];
    if (sendCredentials && created && this.mailer.isConfigured()) {
      const { websiteUrl, verifyUrl } = await this.issueEmailVerifyUrl(created.id);
      const mail = await this.mailer.sendCredentialEmail({
        to: data.email,
        name: data.name,
        roleLabel: 'Student',
        loginIdentifier: data.pin,
        pin: data.pin,
        password: data.password,
        websiteUrl,
        verifyUrl
      });
      return { ...created, emailSent: mail.sent, emailError: mail.error };
    }
    return created;
  }

  @UseGuards(AuthGuard)
  @Post('students/bulk')
  async bulkRegister(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const restriction = this.studentScope(actor);
    const payload = input(z.object({
      departmentId: z.union([identifier, z.literal('')]).optional(),
      sectionId: z.union([identifier, z.literal('')]).optional(),
      sendCredentials: z.boolean().optional().default(true),
      students: z.array(studentRegistration).min(1).max(500)
    }), body);
    const students = payload.students.map(s => ({
      ...s,
      mobile: s.mobile ?? null,
      departmentId: s.departmentId || payload.departmentId || undefined,
      sectionId: s.sectionId || (!s.branch && !s.section && !s.semester ? payload.sectionId : undefined) || undefined
    }));
    const created = await this.registerStudents(actor, restriction, students, { skipDuplicates: true });
    if (payload.sendCredentials && created.length && this.mailer.isConfigured()) {
      const createdIds = created.map(c => c.id);
      const createdRows = await this.db.queryAll<{ id: string; name: string; email: string; pin: string | null }>(
        `SELECT "id", "name", "email", "pin" FROM "User" WHERE "id" = ANY($1::text[])`,
        [createdIds]
      );
      const pwByEmail = new Map(students.map(s => [s.email.toLowerCase(), s.password]));
      const pwByPin = new Map(students.map(s => [s.pin.toLowerCase(), s.password]));
      const credsToSend: Array<{
        to: string; name: string; roleLabel: string; loginIdentifier: string;
        pin: string | null; password: string; websiteUrl: string; verifyUrl: string;
      }> = [];
      for (const row of createdRows) {
        const password = pwByEmail.get(row.email.toLowerCase()) || (row.pin ? pwByPin.get(row.pin.toLowerCase()) : undefined);
        if (!password) continue;
        const { websiteUrl, verifyUrl } = await this.issueEmailVerifyUrl(row.id);
        credsToSend.push({
          to: row.email,
          name: row.name,
          roleLabel: 'Student',
          loginIdentifier: row.pin || row.email,
          pin: row.pin,
          password,
          websiteUrl,
          verifyUrl
        });
      }
      if (credsToSend.length) {
        await this.mailer.sendBulkCredentials(credsToSend).catch(() => undefined);
      }
    }
    return created;
  }

  private parseSemesterNumber(raw?: string): number | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (/^first\s*year|^1st\s*year|^year\s*1$/i.test(trimmed)) return 1;
    const digitMatch = trimmed.match(/(?:^|\b)(?:sem(?:ester)?[-\s]*)?([1-8])(?:\b|$)/i);
    if (digitMatch) return Number(digitMatch[1]);
    const romanMap: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8 };
    const romanMatch = trimmed.toUpperCase().match(/\b(VIII|VII|VI|IV|V|III|II|I)\b/);
    return romanMatch ? romanMap[romanMatch[1]] ?? null : null;
  }

  private deriveAcademicCode(raw: string, fallback: string, maxLen = 12): string {
    const cleaned = raw.replace(/[^a-zA-Z0-9]+/g, '').toUpperCase().slice(0, maxLen);
    return cleaned || fallback;
  }

  private async registerStudents(
    actor: ReturnType<typeof userFrom>,
    restriction: { departmentId?: string },
    students: z.infer<typeof studentRegistration>[],
    options?: { skipDuplicates?: boolean }
  ) {
    const skipDuplicates = Boolean(options?.skipDuplicates);
    const seenEmails = new Set<string>();
    const seenPins = new Set<string>();
    const dedupedStudents: z.infer<typeof studentRegistration>[] = [];
    for (let i = 0; i < students.length; i++) {
      const s = students[i];
      if (s.departmentId && restriction.departmentId && s.departmentId !== restriction.departmentId) {
        throw new ForbiddenException();
      }
      const emailKey = s.email.toLowerCase();
      const pinKey = s.pin.trim().toLowerCase();
      if (seenEmails.has(emailKey)) {
        if (skipDuplicates) continue;
        throw new ConflictException(`Row ${i + 1}: duplicate email "${s.email}" inside sheet`);
      }
      if (seenPins.has(pinKey)) {
        if (skipDuplicates) continue;
        throw new ConflictException(`Row ${i + 1}: duplicate PIN "${s.pin}" inside sheet`);
      }
      seenEmails.add(emailKey);
      seenPins.add(pinKey);
      dedupedStudents.push(s);
    }

    if (!dedupedStudents.length) return [];

    const existingConflicts = await this.db.queryAll<{ email: string; pin: string | null }>(
      `SELECT "email", "pin" FROM "User"
       WHERE LOWER("email") = ANY($1::text[])
          OR LOWER(COALESCE("pin", '')) = ANY($2::text[])`,
      [[...seenEmails], [...seenPins]]
    );
    const existingEmails = new Set(existingConflicts.map(c => c.email.toLowerCase()));
    const existingPins = new Set(existingConflicts.map(c => c.pin?.trim().toLowerCase()).filter(Boolean) as string[]);

    if (existingConflicts.length && !skipDuplicates) {
      const first = existingConflicts[0];
      const reason = seenEmails.has(first.email.toLowerCase()) ? `email "${first.email}"` : `PIN "${first.pin}"`;
      throw new ConflictException(`A user with ${reason} is already registered`);
    }

    const toInsert = skipDuplicates
      ? dedupedStudents.filter(s => !existingEmails.has(s.email.toLowerCase()) && !existingPins.has(s.pin.trim().toLowerCase()))
      : dedupedStudents;

    if (!toInsert.length) return [];

    const passwordHashes = await Promise.all(toInsert.map(data => hash(data.password)));

    return this.db.transaction(async tx => {
      const conflicts = await tx.queryAll<{ email: string; pin: string | null }>(
        `SELECT "email", "pin" FROM "User"
         WHERE LOWER("email") = ANY($1::text[])
            OR LOWER(COALESCE("pin", '')) = ANY($2::text[])`,
        [toInsert.map(s => s.email.toLowerCase()), toInsert.map(s => s.pin.trim().toLowerCase())]
      );
      if (conflicts.length && !skipDuplicates) {
        const first = conflicts[0];
        const reason = toInsert.some(s => s.email.toLowerCase() === first.email.toLowerCase()) ? `email "${first.email}"` : `PIN "${first.pin}"`;
        throw new ConflictException(`A user with ${reason} is already registered`);
      }
      const txExistingEmails = new Set(conflicts.map(c => c.email.toLowerCase()));
      const txExistingPins = new Set(conflicts.map(c => c.pin?.trim().toLowerCase()).filter(Boolean) as string[]);
      const finalRows: { record: z.infer<typeof studentRegistration>; passwordHash: string }[] = [];
      for (let i = 0; i < toInsert.length; i++) {
        const s = toInsert[i];
        if (skipDuplicates && (txExistingEmails.has(s.email.toLowerCase()) || txExistingPins.has(s.pin.trim().toLowerCase()))) {
          continue;
        }
        finalRows.push({ record: s, passwordHash: passwordHashes[i] });
      }
      if (!finalRows.length) return [];
      students = finalRows.map(r => r.record);
      const finalHashes = finalRows.map(r => r.passwordHash);
      passwordHashes.length = 0;
      passwordHashes.push(...finalHashes);

      const actorDept = restriction.departmentId
        ? await tx.queryOne<{ id: string; code: string; name: string }>(
            `SELECT "id", "code", "name" FROM "Department" WHERE "id" = $1`,
            [restriction.departmentId]
          )
        : null;
      if (restriction.departmentId && !actorDept) throw new ForbiddenException();

      const defaultInst = await tx.queryOne<{ id: string }>(`SELECT "id" FROM "institutions" ORDER BY "created_at" ASC LIMIT 1`);
      const semesterCatalog = await tx.queryAll<{
        id: string; number: number; name: string; yearOfStudyId: string;
        academicYearId: string; academicYearLabel: string; ayActive: boolean;
      }>(
        `SELECT s."id", s."number", s."name", s."year_of_study_id" AS "yearOfStudyId",
                ay."id" AS "academicYearId", ay."label" AS "academicYearLabel", ay."active" AS "ayActive"
         FROM "semesters" s
         JOIN "years_of_study" yos ON yos."id" = s."year_of_study_id"
         JOIN "academic_years" ay ON ay."id" = yos."academic_year_id"
         ORDER BY ay."active" DESC, ay."start_date" DESC, s."number" ASC`
      );
      const academicYearRows = await tx.queryAll<{ id: string; label: string; active: boolean }>(
        `SELECT "id", "label", "active" FROM "academic_years" ORDER BY "active" DESC, "start_date" DESC`
      );

      const resolveAcademicYearId = (rawYear?: string): string | null => {
        if (!academicYearRows.length) return null;
        if (rawYear?.trim()) {
          const needle = rawYear.trim().toLowerCase();
          const matched = academicYearRows.find(ay => {
            const label = ay.label.toLowerCase();
            return label === needle || label.includes(needle) || needle.includes(label);
          });
          if (matched) return matched.id;
        }
        return academicYearRows.find(ay => ay.active)?.id ?? academicYearRows[0]?.id ?? null;
      };

      const resolveSemesterInfo = (rawSemester?: string, rawAcademicYear?: string) => {
        const cleanSem = rawSemester?.trim();
        const ayIdOverride = resolveAcademicYearId(rawAcademicYear);
        const preferredAyRows = rawAcademicYear?.trim()
          ? semesterCatalog.filter(s => {
              const label = s.academicYearLabel.toLowerCase();
              const needle = rawAcademicYear.trim().toLowerCase();
              return label === needle || label.includes(needle) || needle.includes(label);
            })
          : [];
        const pool = preferredAyRows.length ? preferredAyRows : semesterCatalog;
        if (cleanSem && pool.length) {
          const semNum = this.parseSemesterNumber(cleanSem);
          const matched = pool.find(s => s.name.toLowerCase() === cleanSem.toLowerCase())
            ?? (semNum ? pool.find(s => s.number === semNum) : undefined);
          if (matched) {
            return {
              label: matched.name,
              semesterId: matched.id,
              yearOfStudyId: matched.yearOfStudyId,
              academicYearId: matched.academicYearId
            };
          }
        }
        const semNum = this.parseSemesterNumber(cleanSem);
        const fallbackLabel = cleanSem
          ? (semNum && /^(?:sem(?:ester)?[-\s]*)?\d+$/i.test(cleanSem) ? `Semester ${semNum}` : cleanSem)
          : (pool[0]?.name ?? 'Semester 1');
        const fallbackRow = !cleanSem ? (pool[0] ?? null) : null;
        return {
          label: fallbackLabel,
          semesterId: fallbackRow?.id ?? null,
          yearOfStudyId: fallbackRow?.yearOfStudyId ?? null,
          academicYearId: fallbackRow?.academicYearId ?? ayIdOverride
        };
      };

      const ensureDepartment = async (rawDept: string): Promise<string> => {
        const existing = await tx.queryOne<{ id: string }>(
          `SELECT "id" FROM "Department" WHERE LOWER("code") = LOWER($1) OR LOWER("name") = LOWER($1) LIMIT 1`,
          [rawDept]
        );
        if (existing) {
          if (restriction.departmentId && existing.id !== restriction.departmentId) {
            throw new ForbiddenException(`Department "${rawDept}" is outside your department scope`);
          }
          return existing.id;
        }
        if (restriction.departmentId) {
          throw new ForbiddenException(`Department "${rawDept}" is outside your department scope`);
        }
        const base = this.deriveAcademicCode(rawDept, 'DEPT', 12);
        let code = base;
        for (let suffix = 2; suffix < 100; suffix++) {
          const clash = await tx.queryOne<{ id: string }>(`SELECT "id" FROM "Department" WHERE UPPER("code") = $1`, [code]);
          if (!clash) break;
          code = `${base.slice(0, 10)}${suffix}`;
        }
        const created = (await tx.queryOne<{ id: string }>(
          `INSERT INTO "Department" ("id", "code", "name", "institution_id")
           VALUES ($1, $2, $3, $4)
           RETURNING "id"`,
          [randomUUID(), code, rawDept, defaultInst?.id ?? null]
        ))!;
        return created.id;
      };

      const ensureBranch = async (deptId: string, rawBranch: string): Promise<string> => {
        const existing = await tx.queryOne<{ id: string }>(
          `SELECT "id" FROM "Branch"
           WHERE "departmentId" = $1 AND (LOWER("name") = LOWER($2) OR LOWER(COALESCE("code", '')) = LOWER($2))
           LIMIT 1`,
          [deptId, rawBranch]
        );
        if (existing) return existing.id;
        const created = (await tx.queryOne<{ id: string }>(
          `INSERT INTO "Branch" ("id", "departmentId", "name", "code", "parentId")
           VALUES ($1, $2, $3, $4, NULL)
           RETURNING "id"`,
          [randomUUID(), deptId, rawBranch, this.deriveAcademicCode(rawBranch, 'BR', 16)]
        ))!;
        return created.id;
      };

      const users: { id: string; name: string; departmentId: string; sectionId: string | null }[] = [];

      for (let idx = 0; idx < students.length; idx++) {
        const record = students[idx];
        const pinInfo = parseStudentPin(record.pin);
        const inferredBranch = record.branch?.trim() || (!record.sectionId && !record.branchId && pinInfo.branchCode ? pinInfo.branchCode : '');
        const passwordHash = passwordHashes[idx];
        let resolvedDepartmentId: string | null = null;
        let resolvedSectionId: string | null = null;
        let resolvedAcademicYearId: string | null = null;
        let resolvedSemesterId: string | null = null;

        if (record.sectionId) {
          const sec = await tx.queryOne<{
            id: string; departmentId: string; academicYearId: string | null; semesterId: string | null;
          }>(
            `SELECT s."id", b."departmentId", s."academic_year_id" AS "academicYearId", s."semester_id" AS "semesterId"
             FROM "AcademicSection" s
             JOIN "Branch" b ON b."id" = s."branchId"
             WHERE s."id" = $1`,
            [record.sectionId]
          );
          if (!sec) throw new ForbiddenException('The selected section is outside the chosen department');
          if (restriction.departmentId && sec.departmentId !== restriction.departmentId) throw new ForbiddenException();
          if (record.departmentId && sec.departmentId !== record.departmentId) {
            throw new ForbiddenException('The selected section is outside the chosen department');
          }
          resolvedDepartmentId = sec.departmentId;
          resolvedSectionId = sec.id;
          resolvedAcademicYearId = sec.academicYearId;
          resolvedSemesterId = sec.semesterId;
        } else {
          if (record.departmentId) {
            if (restriction.departmentId && record.departmentId !== restriction.departmentId) throw new ForbiddenException();
            const dept = await tx.queryOne<{ id: string }>(`SELECT "id" FROM "Department" WHERE "id" = $1`, [record.departmentId]);
            if (!dept) throw new ForbiddenException();
            resolvedDepartmentId = dept.id;
          } else if (record.department?.trim()) {
            const deptName = record.department.trim();
            if (actorDept) {
              const matchesActorDept =
                actorDept.code.toLowerCase() === deptName.toLowerCase()
                || actorDept.name.toLowerCase() === deptName.toLowerCase();
              if (!matchesActorDept) {
                throw new ForbiddenException(`Row ${idx + 1}: department "${deptName}" is outside your department scope`);
              }
              resolvedDepartmentId = actorDept.id;
            } else {
              resolvedDepartmentId = await ensureDepartment(deptName);
            }
          } else if (restriction.departmentId) {
            resolvedDepartmentId = restriction.departmentId;
          } else if (record.branchId) {
            const branchRow = await tx.queryOne<{ departmentId: string }>(`SELECT "departmentId" FROM "Branch" WHERE "id" = $1`, [record.branchId]);
            if (!branchRow) throw new BadRequestException(`Row ${idx + 1}: selected branch was not found`);
            resolvedDepartmentId = branchRow.departmentId;
          } else if (inferredBranch) {
            const existingBranch = await tx.queryOne<{ departmentId: string }>(
              `SELECT "departmentId" FROM "Branch" WHERE LOWER("name") = LOWER($1) OR LOWER(COALESCE("code", '')) = LOWER($1) LIMIT 1`,
              [inferredBranch]
            );
            resolvedDepartmentId = existingBranch ? existingBranch.departmentId : await ensureDepartment(inferredBranch);
          } else {
            throw new BadRequestException(`Row ${idx + 1}: include department or branch in the student sheet`);
          }

          let resolvedBranchId: string | null = null;
          if (record.branchId) {
            const br = await tx.queryOne<{ id: string; departmentId: string }>(
              `SELECT "id", "departmentId" FROM "Branch" WHERE "id" = $1`,
              [record.branchId]
            );
            if (!br || br.departmentId !== resolvedDepartmentId) {
              throw new ForbiddenException('The selected branch is outside the chosen department');
            }
            resolvedBranchId = br.id;
          } else if (inferredBranch) {
            resolvedBranchId = await ensureBranch(resolvedDepartmentId, inferredBranch);
          } else if (record.section?.trim() || record.semester?.trim()) {
            const fallbackBranch = await tx.queryOne<{ id: string }>(
              `SELECT "id" FROM "Branch" WHERE "departmentId" = $1 ORDER BY "parentId" NULLS FIRST, "name" ASC LIMIT 1`,
              [resolvedDepartmentId]
            );
            if (fallbackBranch) {
              resolvedBranchId = fallbackBranch.id;
            } else {
              const deptInfo = await tx.queryOne<{ name: string }>(`SELECT "name" FROM "Department" WHERE "id" = $1`, [resolvedDepartmentId]);
              resolvedBranchId = await ensureBranch(resolvedDepartmentId, deptInfo?.name || 'General');
            }
          }

          if (resolvedBranchId && (inferredBranch || record.branchId || record.section?.trim() || record.semester?.trim())) {
            const sectionName = record.section?.trim() || 'A';
            let existingSection = record.semester?.trim()
              ? null
              : await tx.queryOne<{ id: string; academicYearId: string | null; semesterId: string | null }>(
                  `SELECT "id", "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId"
                   FROM "AcademicSection"
                   WHERE "branchId" = $1 AND LOWER("name") = LOWER($2)
                   ORDER BY "active" DESC, "semester" ASC
                   LIMIT 1`,
                  [resolvedBranchId, sectionName]
                );

            if (!existingSection) {
              const semInfo = resolveSemesterInfo(record.semester, record.academicYear);
              existingSection = await tx.queryOne<{ id: string; academicYearId: string | null; semesterId: string | null }>(
                `SELECT "id", "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId"
                 FROM "AcademicSection"
                 WHERE "branchId" = $1 AND LOWER("semester") = LOWER($2) AND LOWER("name") = LOWER($3)
                 LIMIT 1`,
                [resolvedBranchId, semInfo.label, sectionName]
              );
              if (!existingSection) {
                existingSection = (await tx.queryOne<{ id: string; academicYearId: string | null; semesterId: string | null }>(
                  `INSERT INTO "AcademicSection" ("id", "branchId", "name", "semester", "academic_year_id", "year_of_study_id", "semester_id", "active")
                   VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
                   RETURNING "id", "academic_year_id" AS "academicYearId", "semester_id" AS "semesterId"`,
                  [randomUUID(), resolvedBranchId, sectionName, semInfo.label, semInfo.academicYearId, semInfo.yearOfStudyId, semInfo.semesterId]
                ))!;
              }
            }
            resolvedSectionId = existingSection.id;
            resolvedAcademicYearId = existingSection.academicYearId;
            resolvedSemesterId = existingSection.semesterId;
          }
        }

        const userId = randomUUID();
        const mobileVal = record.mobile ?? null;
        const encryptedProfile = encryptUserProfilePayload({
          name: record.name,
          email: record.email,
          mobile: mobileVal,
          pin: pinInfo.normalizedPin,
          roles: ['STUDENT']
        });
        const user = await tx.queryOne<{ id: string; name: string }>(
          `INSERT INTO "User" (
             "id", "name", "pin", "joined_year", "college_code", "branch_code", "pin_serial",
             "email", "mobile", "encrypted_profile", "departmentId", "sectionId", "password", "roles"
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, ARRAY['STUDENT'::"Role"])
           RETURNING "id", "name"`,
          [
            userId,
            record.name,
            pinInfo.normalizedPin,
            pinInfo.joinedYear,
            pinInfo.collegeCode,
            pinInfo.branchCode,
            pinInfo.pinNumber,
            record.email,
            mobileVal,
            encryptedProfile,
            resolvedDepartmentId,
            resolvedSectionId,
            passwordHash
          ]
        );
        if (!user) throw new ForbiddenException('Unable to register student');
        users.push({ ...user, departmentId: resolvedDepartmentId, sectionId: resolvedSectionId });

        if (resolvedSectionId) {
          const assignmentId = randomUUID();
          await tx.execute(
            `INSERT INTO "student_section_assignments" ("id", "student_id", "section_id", "academic_year_id", "semester_id", "assigned_by_id", "active")
             VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
            [assignmentId, user.id, resolvedSectionId, resolvedAcademicYearId, resolvedSemesterId, actor.id]
          );
          await tx.execute(
            `INSERT INTO "academic_assignment_history" ("id", "entity_type", "entity_id", "user_id", "section_id", "action", "actor_id")
             VALUES ($1, 'STUDENT_SECTION', $2, $3, $4, 'REGISTERED_IN_SECTION', $5)`,
            [randomUUID(), assignmentId, user.id, resolvedSectionId, actor.id]
          );
        }

        await tx.execute(
          `INSERT INTO "Enrollment" ("id", "courseId", "userId")
           SELECT md5(c."id" || ':' || $1)::text, c."id", $1
           FROM "Course" c
           WHERE c."college_wide" = true AND c."status" IN ('PUBLISHED', 'ACTIVE')
           ON CONFLICT ("courseId", "userId") DO NOTHING`,
          [user.id]
        );

        await tx.execute(
          `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'REGISTER_STUDENT', $3)`,
          [randomUUID(), actor.id, user.id]
        );
      }
      return users;
    });
  }

  private async dispatchNoticeNotifications(
    client: QueryClient,
    notice: DispatchableNotice,
    senderId: string,
    link = '/notices'
  ): Promise<number> {
    const params: unknown[] = [senderId];
    const clauses: string[] = ['u."active" = TRUE', 'u."id" <> $1'];

    if (notice.targetAudience === 'STUDENTS') {
      clauses.push(`'STUDENT'::"Role" = ANY(u."roles")`);
    } else if (notice.targetAudience === 'STAFF') {
      clauses.push(`u."roles" && ARRAY['LECTURER', 'LAB_TECHNICIAN', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN']::"Role"[]`);
    }

    if (notice.sectionId) {
      const secParam = `$${params.push(notice.sectionId)}`;
      const audienceParam = `$${params.push(notice.targetAudience)}`;
      clauses.push(
        `(
          u."sectionId" = ${secParam}
          OR EXISTS (SELECT 1 FROM "student_section_assignments" ssa WHERE ssa."student_id" = u."id" AND ssa."section_id" = ${secParam} AND ssa."active" = TRUE)
          OR EXISTS (SELECT 1 FROM "class_teacher_assignments" cta WHERE cta."lecturer_id" = u."id" AND cta."section_id" = ${secParam} AND cta."active" = TRUE)
          OR EXISTS (SELECT 1 FROM "subject_faculty_assignments" sfa WHERE sfa."faculty_id" = u."id" AND sfa."section_id" = ${secParam} AND sfa."active" = TRUE)
          OR EXISTS (SELECT 1 FROM "laboratory_technician_assignments" lta WHERE lta."technician_id" = u."id" AND lta."section_id" = ${secParam} AND lta."active" = TRUE)
          OR (${audienceParam} <> 'STUDENTS' AND u."roles" && ARRAY['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL']::"Role"[])
        )`
      );
    } else if (notice.departmentId) {
      const deptParam = `$${params.push(notice.departmentId)}`;
      const audienceParam = `$${params.push(notice.targetAudience)}`;
      clauses.push(
        `(
          u."departmentId" = ${deptParam}
          OR (${audienceParam} <> 'STUDENTS' AND u."roles" && ARRAY['ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL']::"Role"[])
        )`
      );
    }

    const recipients = await client.queryAll<{ id: string; name: string; email: string }>(
      `SELECT DISTINCT u."id", u."name", u."email"
       FROM "User" u
       WHERE ${clauses.join(' AND ')}
         AND NOT EXISTS (
           SELECT 1 FROM "notifications" n WHERE n."notice_id" = $${params.push(notice.id)} AND n."user_id" = u."id"
         )`,
      params
    );

    if (!recipients.length) return 0;

    const snippet = notice.body.length > 260 ? notice.body.slice(0, 257) + '...' : notice.body;
    const ids = recipients.map(() => randomUUID());
    const userIds = recipients.map(r => r.id);
    const insertedCount = await client.execute(
      `INSERT INTO "notifications" ("id", "user_id", "kind", "title", "message", "link", "sender_id", "notice_id")
       SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])`,
      [
        ids,
        userIds,
        userIds.map(() => notice.noticeType),
        userIds.map(() => notice.title),
        userIds.map(() => snippet),
        userIds.map(() => link),
        userIds.map(() => senderId),
        userIds.map(() => notice.id)
      ]
    );

    if (insertedCount > 0 && this.mailer.isConfigured()) {
      const websiteUrl = defaultWebsiteUrl();
      const emailItems = recipients
        .filter(r => Boolean(r.email))
        .map(r => ({
          to: r.email,
          name: r.name,
          noticeType: notice.noticeType,
          title: notice.title,
          body: notice.body,
          linkPath: link,
          websiteUrl
        }));
      if (emailItems.length) {
        void this.mailer.sendBulkNoticeEmails(emailItems).catch(() => undefined);
      }
    }

    return insertedCount;
  }

  @UseGuards(AuthGuard)
  @Get('academic-notices')
  async notices(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const selectCols = `n."id", n."authorId", n."departmentId", n."title", n."body", n."published", n."createdAt",
                        n."section_id" AS "sectionId", n."notice_type" AS "noticeType",
                        n."target_audience" AS "targetAudience", n."dispatched_at" AS "dispatchedAt",
                        u."name" AS "authorName", u."roles"[1]::text AS "authorRole",
                        (SELECT COUNT(*)::int FROM "notifications" nf WHERE nf."notice_id" = n."id") AS "dispatchedCount"`;

    if (institution(actor)) {
      return this.db.queryAll(
        `SELECT ${selectCols}
         FROM "Notice" n
         LEFT JOIN "User" u ON u."id" = n."authorId"
         WHERE n."authorId" = $1 OR n."published" = TRUE
         ORDER BY n."createdAt" DESC
         LIMIT 100`,
        [actor.id]
      );
    }

    if (canCreate(actor)) {
      return this.db.queryAll(
        `SELECT ${selectCols}
         FROM "Notice" n
         LEFT JOIN "User" u ON u."id" = n."authorId"
         WHERE n."authorId" = $1
            OR (
              n."published" = TRUE
              AND n."target_audience" IN ('ALL', 'STAFF')
              AND (n."departmentId" IS NULL OR n."departmentId" = $2)
            )
         ORDER BY n."createdAt" DESC
         LIMIT 100`,
        [actor.id, actor.departmentId]
      );
    }

    const studentRow = await this.db.queryOne<{ sectionId: string | null }>(
      `SELECT COALESCE(
         (SELECT ssa."section_id" FROM "student_section_assignments" ssa WHERE ssa."student_id" = $1 AND ssa."active" = TRUE LIMIT 1),
         (SELECT u."sectionId" FROM "User" u WHERE u."id" = $1)
       ) AS "sectionId"`,
      [actor.id]
    );
    return this.db.queryAll(
      `SELECT ${selectCols}
       FROM "Notice" n
       LEFT JOIN "User" u ON u."id" = n."authorId"
       WHERE n."published" = TRUE
         AND n."target_audience" IN ('ALL', 'STUDENTS')
         AND (n."departmentId" IS NULL OR n."departmentId" = $1)
         AND (n."section_id" IS NULL OR n."section_id" = $2)
       ORDER BY n."createdAt" DESC
       LIMIT 100`,
      [actor.departmentId, studentRow?.sectionId ?? null]
    );
  }

  @UseGuards(AuthGuard)
  @Post('academic-notices')
  async notice(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor) || (!actor.departmentId && !institution(actor))) throw new ForbiddenException();
    const data = input(z.object({
      title: z.string().trim().min(1).max(160),
      body: z.string().trim().min(1).max(10000),
      published: z.boolean().optional(),
      noticeType: z.enum(NOTICE_TYPES).optional().default('ACADEMIC_NOTICE'),
      targetAudience: z.enum(NOTICE_AUDIENCES).optional().default('ALL'),
      departmentId: z.union([identifier, z.literal(''), z.null()]).optional(),
      sectionId: z.union([identifier, z.literal(''), z.null()]).optional()
    }), body);
    const deptId = institution(actor)
      ? (data.departmentId ? data.departmentId : null)
      : actor.departmentId;
    const sectionId = data.sectionId ? data.sectionId : null;
    const isPublished = Boolean(data.published);

    return this.db.transaction(async tx => {
      const inserted = await tx.queryOne<DispatchableNotice & { published: boolean; createdAt: Date; dispatchedAt: Date | null }>(
        `INSERT INTO "Notice" ("id", "title", "body", "published", "departmentId", "authorId", "section_id", "notice_type", "target_audience", "dispatched_at")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $4 THEN NOW() ELSE NULL END)
         RETURNING "id", "authorId", "departmentId", "section_id" AS "sectionId", "title", "body", "published", "createdAt",
                   "notice_type" AS "noticeType", "target_audience" AS "targetAudience", "dispatched_at" AS "dispatchedAt"`,
        [randomUUID(), data.title, data.body, isPublished, deptId, actor.id, sectionId, data.noticeType, data.targetAudience]
      );
      const dispatchedCount = isPublished && inserted
        ? await this.dispatchNoticeNotifications(tx, inserted, actor.id)
        : 0;
      return { ...inserted, dispatchedCount };
    });
  }

  @UseGuards(AuthGuard)
  @Post('academic-notices/:id/publish')
  async publish(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const cleanId = input(identifier, id);
    return this.db.transaction(async tx => {
      const notice = await tx.queryOne<DispatchableNotice>(
        institution(actor)
          ? `UPDATE "Notice" SET "published" = TRUE, "dispatched_at" = COALESCE("dispatched_at", NOW())
             WHERE "id" = $1
             RETURNING "id", "authorId", "departmentId", "section_id" AS "sectionId", "title", "body",
                       "notice_type" AS "noticeType", "target_audience" AS "targetAudience"`
          : `UPDATE "Notice" SET "published" = TRUE, "dispatched_at" = COALESCE("dispatched_at", NOW())
             WHERE "id" = $1 AND "authorId" = $2
             RETURNING "id", "authorId", "departmentId", "section_id" AS "sectionId", "title", "body",
                       "notice_type" AS "noticeType", "target_audience" AS "targetAudience"`,
        institution(actor) ? [cleanId] : [cleanId, actor.id]
      );
      if (!notice) throw new ForbiddenException();
      const dispatchedCount = await this.dispatchNoticeNotifications(tx, notice, actor.id);
      return { ok: true, dispatchedCount };
    });
  }

  @UseGuards(AuthGuard)
  @Post('academic-notices/generate-daily')
  async generateDailyNotice(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor) || (!actor.departmentId && !institution(actor))) throw new ForbiddenException();
    const data = input(z.object({
      date: dateInput.optional(),
      published: z.boolean().optional(),
      noticeType: z.enum(NOTICE_TYPES).optional().default('PHYSICAL_NOTES'),
      targetAudience: z.enum(NOTICE_AUDIENCES).optional().default('ALL')
    }), body ?? {});
    const targetDate = data.date ?? academicDate();
    const rows = await queryMonitoringRows(this.db, targetDate, scopeSql(actor, 'c', 1));
    const pending = rows.filter(r => ['Learning Pending', 'Physical Notes Pending', 'Overdue'].includes(r.status)).length;
    const awaitingVerification = rows.filter(r => ['Physical Notes Received', 'Under Verification'].includes(r.status)).length;
    const corrections = rows.filter(r => ['Corrections Required', 'Resubmission Required'].includes(r.status)).length;
    const verified = rows.filter(r => r.status === 'Faculty Verified').length;
    const title = `Daily Physical Notes Status — ${targetDate}`;
    const summary = rows.length
      ? `Academic date ${targetDate}: ${rows.length} student record(s) tracked. Faculty Verified: ${verified}, Awaiting Verification: ${awaitingVerification}, Corrections/Resubmissions: ${corrections}, Pending Physical Submissions: ${pending}. Students with pending or correction statuses should submit their physical notebooks to faculty.`
      : `Academic date ${targetDate}: No daily learning requirements assigned in your scope yet.`;
    const isPublished = Boolean(data.published);
    return this.db.transaction(async tx => {
      const inserted = await tx.queryOne<DispatchableNotice & { published: boolean; createdAt: Date; dispatchedAt: Date | null }>(
        `INSERT INTO "Notice" ("id", "title", "body", "published", "departmentId", "authorId", "notice_type", "target_audience", "dispatched_at")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $4 THEN NOW() ELSE NULL END)
         RETURNING "id", "authorId", "departmentId", "section_id" AS "sectionId", "title", "body", "published", "createdAt",
                   "notice_type" AS "noticeType", "target_audience" AS "targetAudience", "dispatched_at" AS "dispatchedAt"`,
        [randomUUID(), title, summary, isPublished, actor.departmentId, actor.id, data.noticeType, data.targetAudience]
      );
      const dispatchedCount = isPublished && inserted
        ? await this.dispatchNoticeNotifications(tx, inserted, actor.id, '/notices')
        : 0;
      return { ...inserted, dispatchedCount };
    });
  }

  @Get('notifications/device-feed')
  async deviceNotificationFeed(@Req() req: AuthRequest) {
    const actor = await authenticateNotificationPoll(this.db, req);
    return this.db.queryAll<{
      id: string;
      kind: string;
      title: string;
      message: string;
      link: string;
      createdAt: Date;
    }>(
      `SELECT "id", "kind", "title", "message", "link", "created_at" AS "createdAt"
       FROM "notifications"
       WHERE "user_id" = $1 AND "read_at" IS NULL
       ORDER BY "created_at" DESC
       LIMIT 25`,
      [actor.id]
    );
  }

  @UseGuards(AuthGuard)
  @Post('notifications/dispatch')
  async dispatchNotification(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor) || (!actor.departmentId && !institution(actor))) throw new ForbiddenException();
    const data = input(z.object({
      title: z.string().trim().min(1).max(160),
      message: z.string().trim().min(1).max(10000),
      noticeType: z.enum(NOTICE_TYPES).optional().default('ACADEMIC_NOTICE'),
      targetAudience: z.enum(NOTICE_AUDIENCES).optional().default('ALL'),
      departmentId: z.union([identifier, z.literal(''), z.null()]).optional(),
      sectionId: z.union([identifier, z.literal(''), z.null()]).optional(),
      link: z.string().trim().max(240).optional()
    }), body);
    const deptId = institution(actor)
      ? (data.departmentId ? data.departmentId : null)
      : actor.departmentId;
    const sectionId = data.sectionId ? data.sectionId : null;
    const safeLink = data.link && data.link.startsWith('/') ? data.link : '/notices';

    return this.db.transaction(async tx => {
      const inserted = await tx.queryOne<DispatchableNotice & { published: boolean; createdAt: Date; dispatchedAt: Date | null }>(
        `INSERT INTO "Notice" ("id", "title", "body", "published", "departmentId", "authorId", "section_id", "notice_type", "target_audience", "dispatched_at")
         VALUES ($1, $2, $3, TRUE, $4, $5, $6, $7, $8, NOW())
         RETURNING "id", "authorId", "departmentId", "section_id" AS "sectionId", "title", "body", "published", "createdAt",
                   "notice_type" AS "noticeType", "target_audience" AS "targetAudience", "dispatched_at" AS "dispatchedAt"`,
        [randomUUID(), data.title, data.message, deptId, actor.id, sectionId, data.noticeType, data.targetAudience]
      );
      const dispatchedCount = inserted
        ? await this.dispatchNoticeNotifications(tx, inserted, actor.id, safeLink)
        : 0;
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'DISPATCH_NOTIFICATION', $3)`,
        [randomUUID(), actor.id, inserted!.id]
      );
      return { notice: inserted, dispatchedCount };
    });
  }

  @UseGuards(AuthGuard)
  @Get('courses/:id/assignments')
  async assignments(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    await courseAccess(this.db, actor, id);
    const list = await this.db.queryAll<{
      id: string; courseId: string; title: string; instructions: string; deadline: Date;
    }>(
      `SELECT "id", "courseId", "title", "instructions", "deadline"
       FROM "Assignment"
       WHERE "courseId" = $1
       ORDER BY "deadline" ASC
       LIMIT 100`,
      [id]
    );
    if (!list.length) return [];

    const aIds = list.map(a => a.id);
    const params: unknown[] = [aIds];
    const userClause = canCreate(actor) ? '' : `AND s."userId" = $${params.push(actor.id)}`;
    const subs = await this.db.queryAll<{
      id: string; assignmentId: string; userId: string; body: string;
      score: number | null; feedback: string | null; submittedAt: Date; userName: string;
    }>(
      `SELECT s."id", s."assignmentId", s."userId", s."body", s."score", s."feedback", s."submittedAt", u."name" AS "userName"
       FROM "Submission" s
       JOIN "User" u ON u."id" = s."userId"
       WHERE s."assignmentId" = ANY($1::text[]) ${userClause}`,
      params
    );
    const subsByAssignment = new Map<string, {
      id: string; assignmentId: string; userId: string; body: string;
      score: number | null; feedback: string | null; submittedAt: Date; user: { name: string };
    }[]>();
    for (const s of subs) {
      const arr = subsByAssignment.get(s.assignmentId) ?? [];
      arr.push({
        id: s.id,
        assignmentId: s.assignmentId,
        userId: s.userId,
        body: s.body,
        score: s.score,
        feedback: s.feedback,
        submittedAt: s.submittedAt,
        user: { name: s.userName }
      });
      subsByAssignment.set(s.assignmentId, arr);
    }
    return list.map(a => ({ ...a, submissions: subsByAssignment.get(a.id) ?? [] }));
  }

  @UseGuards(AuthGuard)
  @Post('courses/:id/assignments')
  async assign(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    await courseAccess(this.db, actor, id);
    const data = input(z.object({ title: z.string().trim().min(1).max(160), instructions: z.string().trim().min(1).max(10000), deadline }), body);
    return this.db.queryOne(
      `INSERT INTO "Assignment" ("id", "courseId", "title", "instructions", "deadline")
       VALUES ($1, $2, $3, $4, $5)
       RETURNING "id", "courseId", "title", "instructions", "deadline"`,
      [randomUUID(), id, data.title, data.instructions, new Date(data.deadline)]
    );
  }

  @UseGuards(AuthGuard)
  @Post('assignments/:id/submit')
  async submit(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'STUDENT')) throw new ForbiddenException();
    const data = input(z.object({ body: z.string().trim().min(1).max(25000) }), body);
    const assignment = await this.db.queryOne<{ id: string }>(
      `SELECT a."id" FROM "Assignment" a
       JOIN "Course" c ON c."id" = a."courseId"
       WHERE a."id" = $1 AND a."deadline" > NOW()
         AND c."status" IN ('PUBLISHED'::"CourseStatus", 'ACTIVE'::"CourseStatus", 'COMPLETED'::"CourseStatus")
         AND EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."courseId" = c."id" AND e."userId" = $2)`,
      [id, actor.id]
    );
    if (!assignment) throw new ForbiddenException('Assignment is unavailable or the deadline has passed');
    return this.db.queryOne(
      `INSERT INTO "Submission" ("id", "assignmentId", "userId", "body")
       VALUES ($1, $2, $3, $4)
       RETURNING "id", "assignmentId", "userId", "body", "score", "feedback", "submittedAt"`,
      [randomUUID(), id, actor.id, data.body]
    );
  }

  @UseGuards(AuthGuard)
  @Patch('submissions/:id/grade')
  async grade(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN')) throw new ForbiddenException();
    const data = input(z.object({ score: z.number().int().min(0).max(100), feedback: z.string().max(5000) }), body);
    const submission = await this.db.queryOne<{ id: string; courseId: string }>(
      `SELECT s."id", a."courseId"
       FROM "Submission" s
       JOIN "Assignment" a ON a."id" = s."assignmentId"
       WHERE s."id" = $1`,
      [id]
    );
    if (!submission) throw new ForbiddenException();
    await courseAccess(this.db, actor, submission.courseId);
    return this.db.transaction(async tx => {
      const updated = await tx.queryOne(
        `UPDATE "Submission" SET "score" = $2, "feedback" = $3 WHERE "id" = $1
         RETURNING "id", "assignmentId", "userId", "body", "score", "feedback", "submittedAt"`,
        [id, data.score, data.feedback]
      );
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'GRADE_ASSIGNMENT', $3)`,
        [randomUUID(), actor.id, id]
      );
      return updated;
    });
  }

  @UseGuards(AuthGuard)
  @Get('courses/:id/practicals')
  async practicals(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    await courseAccess(this.db, actor, id);
    const params: unknown[] = [id];
    const studentClause = canCreate(actor) ? '' : `AND pr."studentId" = $${params.push(actor.id)}`;
    const rows = await this.db.queryAll<{
      id: string; courseId: string; studentId: string; recorderId: string;
      topic: string; date: string; observations: string; verifiedAt: Date | null;
      sectionId: string | null; subjectId: string | null; lecturerId: string | null;
      notebookReceived: boolean; marks: number | null; maxMarks: number;
      stName: string; stPin: string | null; secName: string | null; subCode: string | null; subName: string | null;
    }>(
      `SELECT pr."id", pr."courseId", pr."studentId", pr."recorderId", pr."topic", pr."date", pr."observations", pr."verifiedAt",
              pr."section_id" AS "sectionId", pr."subject_id" AS "subjectId", pr."lecturer_id" AS "lecturerId",
              pr."notebook_received" AS "notebookReceived", pr."marks", pr."max_marks" AS "maxMarks",
              u."name" AS "stName", u."pin" AS "stPin",
              sec."name" AS "secName",
              sub."code" AS "subCode", sub."name" AS "subName"
       FROM "PracticalRecord" pr
       JOIN "User" u ON u."id" = pr."studentId"
       LEFT JOIN "AcademicSection" sec ON sec."id" = pr."section_id"
       LEFT JOIN "subjects" sub ON sub."id" = pr."subject_id"
       WHERE pr."courseId" = $1 ${studentClause}
       ORDER BY pr."date" DESC
       LIMIT 100`,
      params
    );
    return rows.map(r => ({
      id: r.id,
      courseId: r.courseId,
      studentId: r.studentId,
      recorderId: r.recorderId,
      topic: r.topic,
      date: r.date,
      observations: r.observations,
      verifiedAt: r.verifiedAt,
      sectionId: r.sectionId,
      subjectId: r.subjectId,
      lecturerId: r.lecturerId,
      notebookReceived: r.notebookReceived,
      marks: r.marks,
      maxMarks: r.maxMarks,
      student: { id: r.studentId, name: r.stName, pin: r.stPin },
      section: r.sectionId ? { id: r.sectionId, name: r.secName! } : null,
      subject: r.subjectId ? { id: r.subjectId, code: r.subCode!, name: r.subName! } : null
    }));
  }

  @UseGuards(AuthGuard)
  @Post('courses/:id/practicals')
  async practical(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      studentId: identifier,
      sectionId: identifier.optional(),
      subjectId: identifier.optional(),
      date: dateInput,
      topic: z.string().trim().min(1).max(160),
      observations: z.string().trim().min(1).max(5000),
      notebookReceived: z.boolean().optional().default(false),
      maxMarks: z.number().positive().max(1000).optional().default(20)
    }), body);
    const isLabTechOnly = has(actor, 'LAB_TECHNICIAN') && !has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN');
    const course = isLabTechOnly
      ? await this.db.queryOne<{ id: string; audienceSectionId: string | null; subject_id: string | null }>(
          `SELECT "id", "audienceSectionId", "subject_id" FROM "Course"
           WHERE "id" = $1 AND "status" IN ('PUBLISHED'::"CourseStatus", 'ACTIVE'::"CourseStatus", 'COMPLETED'::"CourseStatus")`,
          [id]
        )
      : await courseAccess(this.db, actor, id);
    if (!course) throw new ForbiddenException();

    const [enrolled, placement] = await Promise.all([
      this.db.queryOne<{ id: string }>(`SELECT "id" FROM "Enrollment" WHERE "courseId" = $1 AND "userId" = $2`, [id, data.studentId]),
      this.db.queryOne<{ section_id: string }>(`SELECT "section_id" FROM "student_section_assignments" WHERE "student_id" = $1 AND "active" = TRUE`, [data.studentId])
    ]);
    if (!enrolled) throw new ForbiddenException();
    const sectionId = data.sectionId ?? placement?.section_id ?? course.audienceSectionId ?? null;
    const subjectId = data.subjectId ?? course.subject_id ?? null;

    if (isLabTechOnly) {
      if (!sectionId || !subjectId || (course.subject_id && course.subject_id !== subjectId) ||
        (course.audienceSectionId && course.audienceSectionId !== sectionId) ||
        (placement?.section_id && placement.section_id !== sectionId)) {
        throw new ForbiddenException('Practical record is outside your assigned laboratory scope');
      }
      const labTechAssignment = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "laboratory_technician_assignments"
         WHERE "technician_id" = $1 AND "section_id" = $2 AND "active" = TRUE
           AND ("subject_id" IS NULL OR "subject_id" = $3)
         LIMIT 1`,
        [actor.id, sectionId, subjectId]
      );
      if (!labTechAssignment) throw new ForbiddenException('Practical record is outside your assigned laboratory scope');
    }

    return this.db.queryOne(
      `INSERT INTO "PracticalRecord" ("id", "studentId", "date", "topic", "observations", "notebook_received", "max_marks", "courseId", "section_id", "subject_id", "recorderId")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING "id", "courseId", "studentId", "recorderId", "topic", "date", "observations", "verifiedAt",
                 "section_id" AS "sectionId", "subject_id" AS "subjectId", "lecturer_id" AS "lecturerId",
                 "notebook_received" AS "notebookReceived", "marks", "max_marks" AS "maxMarks"`,
      [randomUUID(), data.studentId, data.date, data.topic, data.observations, data.notebookReceived, data.maxMarks, id, sectionId, subjectId, actor.id]
    );
  }

  @UseGuards(AuthGuard)
  @Patch('practicals/:id/grade')
  async gradePractical(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'LECTURER', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN')) throw new ForbiddenException('Only authorized academic faculty may award final practical marks');
    const record = await this.db.queryOne<{ id: string; courseId: string; maxMarks: number }>(
      `SELECT "id", "courseId", "max_marks" AS "maxMarks" FROM "PracticalRecord" WHERE "id" = $1`,
      [id]
    );
    if (!record) throw new ForbiddenException();
    await courseAccess(this.db, actor, record.courseId);
    const data = input(z.object({ marks: z.number().min(0).max(1000), observations: z.string().trim().max(5000).optional() }), body);
    if (data.marks > record.maxMarks) throw new ForbiddenException(`Marks cannot exceed ${record.maxMarks}`);
    return this.db.transaction(async tx => {
      const updated = data.observations
        ? await tx.queryOne(
            `UPDATE "PracticalRecord" SET "marks" = $2, "lecturer_id" = $3, "observations" = $4 WHERE "id" = $1
             RETURNING "id", "courseId", "studentId", "recorderId", "topic", "date", "observations", "verifiedAt",
                       "section_id" AS "sectionId", "subject_id" AS "subjectId", "lecturer_id" AS "lecturerId",
                       "notebook_received" AS "notebookReceived", "marks", "max_marks" AS "maxMarks"`,
            [id, data.marks, actor.id, data.observations]
          )
        : await tx.queryOne(
            `UPDATE "PracticalRecord" SET "marks" = $2, "lecturer_id" = $3 WHERE "id" = $1
             RETURNING "id", "courseId", "studentId", "recorderId", "topic", "date", "observations", "verifiedAt",
                       "section_id" AS "sectionId", "subject_id" AS "subjectId", "lecturer_id" AS "lecturerId",
                       "notebook_received" AS "notebookReceived", "marks", "max_marks" AS "maxMarks"`,
            [id, data.marks, actor.id]
          );
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'GRADE_PRACTICAL', $3)`,
        [randomUUID(), actor.id, id]
      );
      return updated;
    });
  }

  @UseGuards(AuthGuard)
  @Post('practicals/:id/verify')
  async verify(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const record = await this.db.queryOne<{ id: string; courseId: string }>(
      `SELECT "id", "courseId" FROM "PracticalRecord" WHERE "id" = $1`,
      [id]
    );
    if (!record) throw new ForbiddenException();
    await courseAccess(this.db, actor, record.courseId);
    return this.db.transaction(async tx => {
      const count = await tx.execute(
        `UPDATE "PracticalRecord" SET "verifiedAt" = NOW() WHERE "id" = $1 AND "verifiedAt" IS NULL`,
        [id]
      );
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'VERIFY_PRACTICAL', $3)`,
        [randomUUID(), actor.id, id]
      );
      return { count };
    });
  }

  @UseGuards(AuthGuard)
  @Get('admin/next-employee-id')
  async previewEmployeeId(@Req() req: AuthRequest, @Query('role') rawRole?: string) {
    assertManageAuthority(userFrom(req));
    const role = normalizeManagedRole(rawRole, 'LECTURER');
    const employeeId = role === 'STUDENT' ? null : await nextEmployeeIdForRole(this.db, role);
    return { role, prefix: EMPLOYEE_ROLE_PREFIX[role], employeeId };
  }

  @UseGuards(AuthGuard)
  @Post('admin/faculty')
  async createFaculty(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN')) throw new ForbiddenException();
    const data = input(z.object({
      name: lettersOnlyNameSchema,
      email: z.string().trim().email().max(254).toLowerCase(),
      employeeId: z.string().trim().max(64).optional(),
      mobile: mobileInputSchema,
      departmentId: identifier,
      role: z.enum(['LECTURER', 'LAB_TECHNICIAN', 'HOD']),
      password: z.string().min(8).max(256)
    }).strict(), body);
    const department = await this.db.queryOne<{ id: string }>(`SELECT "id" FROM "Department" WHERE "id" = $1`, [data.departmentId]);
    if (!department) throw new ForbiddenException('Choose an existing department');
    const password = await hash(data.password);
    return this.db.transaction(async tx => {
      const empId = data.employeeId?.trim() || await nextEmployeeIdForRole(tx, data.role);
      const mobileVal = data.mobile ?? null;
      const encryptedProfile = encryptUserProfilePayload({
        name: data.name,
        email: data.email,
        mobile: mobileVal,
        employeeId: empId,
        roles: [data.role]
      });
      const faculty = await tx.queryOne<{ id: string; name: string; email: string; employeeId: string; mobile: string | null; departmentId: string; roles: Role[] }>(
        `INSERT INTO "User" ("id", "name", "email", "employeeId", "mobile", "encrypted_profile", "departmentId", "password", "roles")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ARRAY[$9::"Role"])
         RETURNING "id", "name", "email", "employeeId", "mobile", "departmentId", "roles"::text[] AS "roles"`,
        [randomUUID(), data.name, data.email, empId, mobileVal, encryptedProfile, data.departmentId, password, data.role]
      );
      await tx.execute(`INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CREATE_FACULTY', $3)`, [randomUUID(), actor.id, faculty!.id]);
      return faculty;
    });
  }

  @UseGuards(AuthGuard)
  @Get('admin/users')
  users(@Req() req: AuthRequest) {
    const scopeAuth = assertManageAuthority(userFrom(req));
    const params: unknown[] = [];
    const whereClause = scopeAuth.top ? '' : `WHERE u."departmentId" = $${params.push(scopeAuth.departmentId)}`;
    return this.db.queryAll<{
      id: string;
      name: string;
      email: string;
      employeeId: string | null;
      pin: string | null;
      mobile: string | null;
      roles: Role[];
      departmentId: string | null;
      sectionId: string | null;
      sectionName: string | null;
      sectionSemester: string | null;
      branchName: string | null;
      active: boolean;
    }>(
      `SELECT u."id", u."name", u."email", u."roles"::text[] AS "roles", u."departmentId",
              u."employeeId", u."pin", u."mobile", u."sectionId", u."active",
              s."name" AS "sectionName", s."semester" AS "sectionSemester", b."name" AS "branchName"
       FROM "User" u
       LEFT JOIN "AcademicSection" s ON s."id" = u."sectionId"
       LEFT JOIN "Branch" b ON b."id" = s."branchId"
       ${whereClause}
       ORDER BY u."name" ASC
       LIMIT 1000`,
      params
    );
  }

  @UseGuards(AuthGuard)
  @Post('admin/users')
  async createManagedUser(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const scopeAuth = assertManageAuthority(actor);
    const data = input(z.object({
      name: lettersOnlyNameSchema,
      email: z.string().trim().email().max(254).toLowerCase(),
      password: z.string().min(8).max(256),
      role: z.enum(ALL_ROLES).optional(),
      roles: z.array(z.enum(ALL_ROLES)).min(1).optional(),
      pin: z.union([z.string().trim().max(64), z.null()]).optional(),
      employeeId: z.union([z.string().trim().max(64), z.null()]).optional(),
      mobile: mobileInputSchema,
      departmentId: z.union([identifier, z.literal(''), z.null()]).optional(),
      sectionId: z.union([identifier, z.literal(''), z.null()]).optional(),
      active: z.boolean().optional().default(true),
      sendCredentials: z.boolean().optional().default(true)
    }), body);

    const assignedRoles = [...new Set(data.roles?.length ? data.roles : data.role ? [data.role] : ['STUDENT' as const])] as Role[];
    const departmentId = scopeAuth.top ? (data.departmentId || null) : scopeAuth.departmentId;
    const sectionId = data.sectionId || null;

    if (!scopeAuth.top) {
      if (assignedRoles.some(r => !HOD_MANAGEABLE_ROLES.has(r))) {
        throw new ForbiddenException('HOD can create Student, Lecturer, and Lab Technician accounts in their department');
      }
      if (data.departmentId && data.departmentId !== scopeAuth.departmentId) {
        throw new ForbiddenException('Department is outside your HOD scope');
      }
    }

    if (departmentId) {
      const dept = await this.db.queryOne<{ id: string }>(`SELECT "id" FROM "Department" WHERE "id" = $1`, [departmentId]);
      if (!dept) throw new ForbiddenException('Choose an existing department');
    }
    if (sectionId) {
      const sec = await this.db.queryOne<{ id: string; departmentId: string }>(
        `SELECT s."id", b."departmentId" FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" WHERE s."id" = $1`,
        [sectionId]
      );
      if (!sec) throw new ForbiddenException('Choose an existing section');
      if (departmentId && sec.departmentId !== departmentId) {
        throw new ForbiddenException('The selected section does not belong to the chosen department');
      }
    }

    const rawPin = data.pin?.trim() || null;
    const pinInfo = rawPin ? parseStudentPin(rawPin) : null;
    const pin = pinInfo ? pinInfo.normalizedPin : null;
    const mobile = data.mobile ?? null;
    const passwordHash = await hash(data.password);

    const result = await this.db.transaction(async tx => {
      const primaryStaffRole = assignedRoles.find(r => r !== 'STUDENT');
      const employeeId = data.employeeId?.trim() || (primaryStaffRole ? await nextEmployeeIdForRole(tx, primaryStaffRole) : null);
      const encryptedProfile = encryptUserProfilePayload({
        name: data.name,
        email: data.email,
        mobile,
        pin,
        employeeId,
        roles: assignedRoles
      });
      const userId = randomUUID();
      const created = await tx.queryOne<{
        id: string; name: string; email: string; employeeId: string | null; pin: string | null;
        mobile: string | null; roles: Role[]; departmentId: string | null; sectionId: string | null; active: boolean;
      }>(
        `INSERT INTO "User" (
           "id", "name", "email", "pin", "joined_year", "college_code", "branch_code", "pin_serial",
           "employeeId", "mobile", "encrypted_profile", "departmentId", "sectionId", "password", "roles", "active"
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::"Role"[], $16)
         RETURNING "id", "name", "email", "employeeId", "pin", "mobile", "departmentId", "sectionId", "active", "roles"::text[] AS "roles"`,
        [
          userId,
          data.name,
          data.email,
          pin,
          pinInfo?.joinedYear ?? null,
          pinInfo?.collegeCode ?? null,
          pinInfo?.branchCode ?? null,
          pinInfo?.pinNumber ?? null,
          employeeId,
          mobile,
          encryptedProfile,
          departmentId,
          sectionId,
          passwordHash,
          assignedRoles,
          data.active
        ]
      );
      if (!created) throw new ConflictException('Unable to create user');

      if (assignedRoles.includes('STUDENT') && sectionId) {
        const assignId = randomUUID();
        await tx.execute(
          `INSERT INTO "student_section_assignments" ("id", "student_id", "section_id", "assigned_by_id", "active")
           VALUES ($1, $2, $3, $4, TRUE)`,
          [assignId, userId, sectionId, actor.id]
        );
        await tx.execute(
          `INSERT INTO "academic_assignment_history" ("id", "entity_type", "entity_id", "user_id", "section_id", "action", "actor_id")
           VALUES ($1, 'STUDENT_SECTION', $2, $3, $4, 'REGISTERED_IN_SECTION', $5)`,
          [randomUUID(), assignId, userId, sectionId, actor.id]
        );
      }

      if (assignedRoles.includes('STUDENT')) {
        await tx.execute(
          `INSERT INTO "Enrollment" ("id", "courseId", "userId")
           SELECT md5(c."id" || ':' || $1)::text, c."id", $1
           FROM "Course" c
           WHERE c."college_wide" = true AND c."status" IN ('PUBLISHED', 'ACTIVE')
           ON CONFLICT ("courseId", "userId") DO NOTHING`,
          [userId]
        );
      }

      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CREATE_USER', $3)`,
        [randomUUID(), actor.id, userId]
      );
      return created;
    });

    if (data.sendCredentials && result && this.mailer.isConfigured()) {
      const primaryRole = assignedRoles[0] ?? 'LECTURER';
      const { websiteUrl, verifyUrl } = await this.issueEmailVerifyUrl(result.id);
      const mail = await this.mailer.sendCredentialEmail({
        to: result.email,
        name: result.name,
        roleLabel: formatRoleLabel(primaryRole),
        loginIdentifier: result.employeeId || result.pin || result.email,
        employeeId: result.employeeId,
        pin: result.pin,
        password: data.password,
        websiteUrl,
        verifyUrl
      });
      return { ...result, emailSent: mail.sent, emailError: mail.error };
    }
    return result;
  }

  @UseGuards(AuthGuard)
  @Post('admin/users/bulk')
  async bulkCreateManagedUsers(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const scopeAuth = assertManageAuthority(actor);
    const bulkUserSchema = z.object({
      name: lettersOnlyNameSchema,
      email: z.string().trim().email().max(254).toLowerCase(),
      password: z.string().min(8).max(256),
      role: z.string().trim().max(64).optional(),
      employeeId: z.union([z.string().trim().max(64), z.null()]).optional(),
      pin: z.union([z.string().trim().max(64), z.null()]).optional(),
      mobile: mobileInputSchema,
      departmentId: z.union([identifier, z.literal(''), z.null()]).optional(),
      department: z.string().trim().max(120).optional(),
      active: z.boolean().optional().default(true)
    });
    const { users: rows, sendCredentials } = input(z.object({
      sendCredentials: z.boolean().optional().default(true),
      users: z.array(bulkUserSchema).min(1).max(500)
    }), body);

    const seenEmails = new Set<string>();
    const seenEmpIds = new Set<string>();
    const seenPins = new Set<string>();
    let skippedCount = 0;
    const normalizedRows: Array<{
      name: string; email: string; password: string; role?: string; employeeId?: string | null;
      pin?: string | null; mobile?: string | null; departmentId?: string | null; department?: string;
      active: boolean; assignedRole: Role; empId: string | null; pinVal: string | null; mobileVal: string | null;
    }> = [];
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      const assignedRole = normalizeManagedRole(row.role, 'LECTURER');
      if (!scopeAuth.top && !HOD_MANAGEABLE_ROLES.has(assignedRole)) {
        throw new ForbiddenException(`Row ${idx + 1}: HOD can create Student, Lecturer, and Lab Technician accounts in their department`);
      }
      if (!scopeAuth.top && row.departmentId && row.departmentId !== scopeAuth.departmentId) {
        throw new ForbiddenException(`Row ${idx + 1}: department is outside your HOD scope`);
      }

      const emailKey = row.email.toLowerCase();
      const empId = row.employeeId?.trim() || null;
      const empKey = empId?.toLowerCase() ?? null;
      const pinVal = row.pin?.trim() || null;
      const pinKey = pinVal?.toLowerCase() ?? null;

      if (seenEmails.has(emailKey) || (empKey && seenEmpIds.has(empKey)) || (pinKey && seenPins.has(pinKey))) {
        skippedCount += 1;
        continue;
      }
      seenEmails.add(emailKey);
      if (empKey) seenEmpIds.add(empKey);
      if (pinKey) seenPins.add(pinKey);

      normalizedRows.push({
        ...row,
        active: row.active ?? true,
        assignedRole,
        empId,
        pinVal,
        mobileVal: row.mobile?.trim() || null
      });
    }

    if (!normalizedRows.length) {
      return { createdCount: 0, skippedCount, users: [] };
    }

    const preConflicts = await this.db.queryAll<{ email: string; employeeId: string | null; pin: string | null }>(
      `SELECT "email", "employeeId", "pin" FROM "User"
       WHERE LOWER("email") = ANY($1::text[])
          OR ($2::text[] <> '{}'::text[] AND LOWER(COALESCE("employeeId", '')) = ANY($2::text[]))
          OR ($3::text[] <> '{}'::text[] AND LOWER(COALESCE("pin", '')) = ANY($3::text[]))`,
      [[...seenEmails], [...seenEmpIds], [...seenPins]]
    );
    const existingEmails = new Set(preConflicts.map(c => c.email.toLowerCase()));
    const existingEmpIds = new Set(preConflicts.map(c => c.employeeId?.trim().toLowerCase()).filter(Boolean) as string[]);
    const existingPins = new Set(preConflicts.map(c => c.pin?.trim().toLowerCase()).filter(Boolean) as string[]);

    const rowsToInsert = normalizedRows.filter(r => {
      const dup = existingEmails.has(r.email.toLowerCase())
        || (r.empId && existingEmpIds.has(r.empId.toLowerCase()))
        || (r.pinVal && existingPins.has(r.pinVal.toLowerCase()));
      if (dup) skippedCount += 1;
      return !dup;
    });

    if (!rowsToInsert.length) {
      return { createdCount: 0, skippedCount, users: [] };
    }

    const passwordHashes = await Promise.all(rowsToInsert.map(r => hash(r.password)));

    const result = await this.db.transaction(async tx => {
      const txConflicts = await tx.queryAll<{ email: string; employeeId: string | null; pin: string | null }>(
        `SELECT "email", "employeeId", "pin" FROM "User"
         WHERE LOWER("email") = ANY($1::text[])
            OR ($2::text[] <> '{}'::text[] AND LOWER(COALESCE("employeeId", '')) = ANY($2::text[]))
            OR ($3::text[] <> '{}'::text[] AND LOWER(COALESCE("pin", '')) = ANY($3::text[]))`,
        [
          rowsToInsert.map(r => r.email.toLowerCase()),
          rowsToInsert.map(r => r.empId?.toLowerCase()).filter(Boolean) as string[],
          rowsToInsert.map(r => r.pinVal?.toLowerCase()).filter(Boolean) as string[]
        ]
      );
      const txExistingEmails = new Set(txConflicts.map(c => c.email.toLowerCase()));
      const txExistingEmpIds = new Set(txConflicts.map(c => c.employeeId?.trim().toLowerCase()).filter(Boolean) as string[]);
      const txExistingPins = new Set(txConflicts.map(c => c.pin?.trim().toLowerCase()).filter(Boolean) as string[]);
      const filteredRows: typeof rowsToInsert = [];
      const filteredHashes: string[] = [];
      for (let i = 0; i < rowsToInsert.length; i++) {
        const r = rowsToInsert[i];
        const dup = txExistingEmails.has(r.email.toLowerCase())
          || (r.empId && txExistingEmpIds.has(r.empId.toLowerCase()))
          || (r.pinVal && txExistingPins.has(r.pinVal.toLowerCase()));
        if (dup) {
          skippedCount += 1;
          continue;
        }
        filteredRows.push(r);
        filteredHashes.push(passwordHashes[i]);
      }
      if (!filteredRows.length) {
        return { createdCount: 0, skippedCount, users: [] };
      }
      normalizedRows.length = 0;
      normalizedRows.push(...filteredRows);
      passwordHashes.length = 0;
      passwordHashes.push(...filteredHashes);

      const actorDept = scopeAuth.departmentId
        ? await tx.queryOne<{ id: string; code: string; name: string }>(
            `SELECT "id", "code", "name" FROM "Department" WHERE "id" = $1`,
            [scopeAuth.departmentId]
          )
        : null;
      if (!scopeAuth.top && !actorDept) throw new ForbiddenException();

      const defaultInst = await tx.queryOne<{ id: string }>(`SELECT "id" FROM "institutions" ORDER BY "created_at" ASC LIMIT 1`);
      const resolveDeptId = async (row: typeof normalizedRows[number], idx: number): Promise<string | null> => {
        if (!scopeAuth.top) {
          const rawDept = row.department?.trim();
          if (rawDept && actorDept) {
            const matches = actorDept.code.toLowerCase() === rawDept.toLowerCase() || actorDept.name.toLowerCase() === rawDept.toLowerCase();
            if (!matches) throw new ForbiddenException(`Row ${idx + 1}: department "${rawDept}" is outside your HOD scope`);
          }
          return scopeAuth.departmentId;
        }
        if (row.departmentId) {
          const dept = await tx.queryOne<{ id: string }>(`SELECT "id" FROM "Department" WHERE "id" = $1`, [row.departmentId]);
          if (!dept) throw new ForbiddenException(`Row ${idx + 1}: choose an existing department`);
          return dept.id;
        }
        const rawDept = row.department?.trim();
        if (!rawDept || /^(?:institution|all|college|none)$/i.test(rawDept)) {
          return null;
        }
        const existing = await tx.queryOne<{ id: string }>(
          `SELECT "id" FROM "Department" WHERE LOWER("code") = LOWER($1) OR LOWER("name") = LOWER($1) LIMIT 1`,
          [rawDept]
        );
        if (existing) return existing.id;

        const base = this.deriveAcademicCode(rawDept, 'DEPT', 12);
        let code = base;
        for (let suffix = 2; suffix < 100; suffix++) {
          const clash = await tx.queryOne<{ id: string }>(`SELECT "id" FROM "Department" WHERE UPPER("code") = $1`, [code]);
          if (!clash) break;
          code = `${base.slice(0, 10)}${suffix}`;
        }
        const createdDept = (await tx.queryOne<{ id: string }>(
          `INSERT INTO "Department" ("id", "code", "name", "institution_id")
           VALUES ($1, $2, $3, $4)
           RETURNING "id"`,
          [randomUUID(), code, rawDept, defaultInst?.id ?? null]
        ))!;
        return createdDept.id;
      };

      const created: {
        id: string; name: string; email: string; employeeId: string | null; pin: string | null;
        mobile: string | null; roles: Role[]; departmentId: string | null; active: boolean;
      }[] = [];
      const reservedEmpIds = new Set<string>([...seenEmpIds]);

      for (let idx = 0; idx < normalizedRows.length; idx++) {
        const row = normalizedRows[idx];
        const deptId = await resolveDeptId(row, idx);
        const empId = row.empId || (row.assignedRole !== 'STUDENT' ? await nextEmployeeIdForRole(tx, row.assignedRole, reservedEmpIds) : null);
        const pinInfo = row.pinVal ? parseStudentPin(row.pinVal) : null;
        const pinVal = pinInfo ? pinInfo.normalizedPin : null;
        const encryptedProfile = encryptUserProfilePayload({
          name: row.name,
          email: row.email,
          mobile: row.mobileVal,
          pin: pinVal,
          employeeId: empId,
          roles: [row.assignedRole]
        });
        const userId = randomUUID();
        const inserted = await tx.queryOne<{
          id: string; name: string; email: string; employeeId: string | null; pin: string | null;
          mobile: string | null; roles: Role[]; departmentId: string | null; active: boolean;
        }>(
          `INSERT INTO "User" (
             "id", "name", "email", "pin", "joined_year", "college_code", "branch_code", "pin_serial",
             "employeeId", "mobile", "encrypted_profile", "departmentId", "password", "roles", "active"
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, ARRAY[$14::"Role"], $15)
           RETURNING "id", "name", "email", "employeeId", "pin", "mobile", "departmentId", "active", "roles"::text[] AS "roles"`,
          [
            userId,
            row.name,
            row.email,
            pinVal,
            pinInfo?.joinedYear ?? null,
            pinInfo?.collegeCode ?? null,
            pinInfo?.branchCode ?? null,
            pinInfo?.pinNumber ?? null,
            empId,
            row.mobileVal,
            encryptedProfile,
            deptId,
            passwordHashes[idx],
            row.assignedRole,
            row.active
          ]
        );
        if (!inserted) throw new ConflictException('Unable to create user');
        created.push(inserted);
        await tx.execute(
          `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'CREATE_USER', $3)`,
          [randomUUID(), actor.id, userId]
        );
      }

      return { createdCount: created.length, skippedCount, users: created };
    });

    let emailSentCount = 0;
    let emailFailedCount = 0;
    if (sendCredentials && result.users.length && this.mailer.isConfigured()) {
      const pwByEmail = new Map(normalizedRows.map(r => [r.email.toLowerCase(), r.password]));
      const items: Array<{
        to: string; name: string; roleLabel: string; loginIdentifier: string;
        employeeId: string | null; pin: string | null; password: string;
        websiteUrl: string; verifyUrl: string;
      }> = [];
      for (const u of result.users) {
        const password = pwByEmail.get(u.email.toLowerCase());
        if (!password) continue;
        const primaryRole = u.roles[0] ?? 'LECTURER';
        const { websiteUrl, verifyUrl } = await this.issueEmailVerifyUrl(u.id);
        items.push({
          to: u.email,
          name: u.name,
          roleLabel: formatRoleLabel(primaryRole),
          loginIdentifier: u.employeeId || u.pin || u.email,
          employeeId: u.employeeId,
          pin: u.pin,
          password,
          websiteUrl,
          verifyUrl
        });
      }
      if (items.length) {
        const mailSummary = await this.mailer.sendBulkCredentials(items);
        emailSentCount = mailSummary.sentCount;
        emailFailedCount = mailSummary.failedCount;
      }
    }
    return { ...result, emailSentCount, emailFailedCount };
  }

  @UseGuards(AuthGuard)
  @Get('admin/smtp/status')
  async getSmtpStatus(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    if (!isTopManagement(actor)) throw new ForbiddenException('Only administration and leadership can view SMTP settings');
    return this.mailer.getStatus();
  }

  @UseGuards(AuthGuard)
  @Post('admin/smtp/test')
  async testSmtp(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!isTopManagement(actor)) throw new ForbiddenException('Only administration and leadership can test SMTP settings');
    const data = input(z.object({
      to: z.union([z.string().trim().email().max(254).toLowerCase(), z.literal('')]).optional()
    }), body ?? {});
    if (!this.mailer.isConfigured()) {
      return { ok: false, configured: false, sent: false, error: 'SMTP is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS in your environment.' };
    }
    const verify = await this.mailer.verify();
    if (!verify.ok) {
      return { ok: false, configured: true, sent: false, error: verify.error };
    }
    const targetEmail = data.to || actor.email;
    const sent = await this.mailer.sendTestEmail(targetEmail, actor.name);
    return { ok: sent.sent, configured: true, sent: sent.sent, to: targetEmail, messageId: sent.messageId, error: sent.error };
  }

  @UseGuards(AuthGuard)
  @Post('admin/users/:id/send-credentials')
  async sendUserCredentials(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const scopeAuth = assertManageAuthority(actor);
    const cleanId = input(identifier, id);
    const data = input(z.object({
      password: z.string().min(8).max(256).optional()
    }), body ?? {});
    if (!this.mailer.isConfigured()) {
      throw new BadRequestException('SMTP server is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS first.');
    }
    const target = await this.db.queryOne<{
      id: string; name: string; email: string; employeeId: string | null; pin: string | null;
      departmentId: string | null; roles: Role[]; active: boolean;
    }>(
      `SELECT "id", "name", "email", "employeeId", "pin", "departmentId", "active", "roles"::text[] AS "roles"
       FROM "User" WHERE "id" = $1`,
      [cleanId]
    );
    if (!target) throw new NotFoundException('User not found');
    if (!scopeAuth.top) {
      if (target.departmentId !== scopeAuth.departmentId || target.roles.some(r => !HOD_MANAGEABLE_ROLES.has(r))) {
        throw new ForbiddenException('You can only share credentials for students, lecturers, and lab technicians in your department');
      }
    }
    const tempPassword = data.password || generateTemporaryPassword();
    if (!data.password) {
      const passwordHash = await hash(tempPassword);
      await this.db.execute(`UPDATE "User" SET "password" = $2 WHERE "id" = $1`, [target.id, passwordHash]);
      invalidateSessionCache({ userId: target.id });
    }
    const primaryRole = target.roles[0] ?? 'STUDENT';
    const { websiteUrl, verifyUrl } = await this.issueEmailVerifyUrl(target.id);
    const mail = await this.mailer.sendCredentialEmail({
      to: target.email,
      name: target.name,
      roleLabel: formatRoleLabel(primaryRole),
      loginIdentifier: target.employeeId || target.pin || target.email,
      employeeId: target.employeeId,
      pin: target.pin,
      password: tempPassword,
      websiteUrl,
      verifyUrl
    });
    if (!mail.sent) {
      throw new BadRequestException(mail.error || 'Failed to send credentials email');
    }
    await this.db.execute(
      `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'SEND_CREDENTIALS', $3)`,
      [randomUUID(), actor.id, target.id]
    );
    return { sent: true, to: target.email, messageId: mail.messageId, passwordReset: !data.password };
  }

  @UseGuards(AuthGuard)
  @Patch('admin/users/:id')
  async updateManagedUser(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const scopeAuth = assertManageAuthority(actor);
    const cleanId = input(identifier, id);
    const data = input(z.object({
      active: z.boolean().optional(),
      name: lettersOnlyNameSchema.optional(),
      email: z.string().trim().email().max(254).toLowerCase().optional(),
      pin: z.union([z.string().trim().max(64), z.null()]).optional(),
      employeeId: z.union([z.string().trim().max(64), z.null()]).optional(),
      mobile: mobileInputSchema,
      roles: z.array(z.enum(ALL_ROLES)).min(1).optional(),
      departmentId: z.union([identifier, z.literal(''), z.null()]).optional(),
      sectionId: z.union([identifier, z.literal(''), z.null()]).optional(),
      password: z.union([z.string().min(8).max(256), z.literal('')]).optional(),
      sendUpdateEmail: z.boolean().optional().default(true)
    }), body);

    if (actor.id === cleanId && data.active === false) {
      throw new ForbiddenException('You cannot deactivate your own account');
    }

    const existing = await this.db.queryOne<{
      id: string; name: string; email: string; pin: string | null; employeeId: string | null; mobile: string | null;
      roles: Role[]; departmentId: string | null; sectionId: string | null; active: boolean;
    }>(
      `SELECT "id", "name", "email", "pin", "employeeId", "mobile", "roles"::text[] AS "roles", "departmentId", "sectionId", "active"
       FROM "User" WHERE "id" = $1`,
      [cleanId]
    );
    if (!existing) throw new NotFoundException('User not found');

    if (!scopeAuth.top) {
      if (existing.departmentId !== scopeAuth.departmentId || existing.roles.some(r => !HOD_MANAGEABLE_ROLES.has(r))) {
        throw new ForbiddenException('User is outside your department management scope');
      }
      if (data.roles && data.roles.some(r => !HOD_MANAGEABLE_ROLES.has(r))) {
        throw new ForbiddenException('HOD cannot assign institutional management roles');
      }
      if (data.departmentId !== undefined && (data.departmentId || null) !== scopeAuth.departmentId) {
        throw new ForbiddenException('Cannot move user outside your department');
      }
    }

    if (existing.roles.includes('ADMIN')) {
      const willDropAdmin = (data.roles && !data.roles.includes('ADMIN')) || data.active === false;
      if (willDropAdmin) {
        const otherAdmins = await this.db.queryOne<{ cnt: number }>(
          `SELECT COUNT(*)::int AS "cnt" FROM "User" WHERE "id" <> $1 AND "active" = TRUE AND 'ADMIN'::"Role" = ANY("roles")`,
          [cleanId]
        );
        if ((otherAdmins?.cnt ?? 0) === 0) {
          throw new ForbiddenException('At least one active Administrator account must remain in the system');
        }
      }
    }

    const nextDeptId = data.departmentId !== undefined ? (data.departmentId || null) : existing.departmentId;
    const nextSectionId = data.sectionId !== undefined ? (data.sectionId || null) : existing.sectionId;
    let nextDeptName: string | null | undefined;
    let nextSectionLabel: string | null | undefined;
    if (data.departmentId !== undefined && nextDeptId) {
      const dept = await this.db.queryOne<{ id: string; name: string }>(`SELECT "id", "name" FROM "Department" WHERE "id" = $1`, [nextDeptId]);
      if (!dept) throw new ForbiddenException('Choose an existing department');
      nextDeptName = dept.name;
    } else if (data.departmentId !== undefined) {
      nextDeptName = null;
    }
    if (data.sectionId !== undefined && nextSectionId) {
      const sec = await this.db.queryOne<{ id: string; departmentId: string; branchName: string; semester: string; name: string }>(
        `SELECT s."id", b."departmentId", b."name" AS "branchName", s."semester", s."name"
         FROM "AcademicSection" s JOIN "Branch" b ON b."id" = s."branchId" WHERE s."id" = $1`,
        [nextSectionId]
      );
      if (!sec) throw new ForbiddenException('Choose an existing section');
      if (nextDeptId && sec.departmentId !== nextDeptId) {
        throw new ForbiddenException('Selected section belongs to a different department');
      }
      nextSectionLabel = `${sec.branchName} · ${sec.semester} · ${sec.name}`;
    } else if (data.sectionId !== undefined) {
      nextSectionLabel = null;
    }

    const passwordHash = data.password ? await hash(data.password) : null;
    const nextName = data.name ?? existing.name;
    const nextEmail = data.email ?? existing.email;
    const nextRoles = data.roles ? [...new Set(data.roles)] : existing.roles;
    const nextPinInfo = data.pin !== undefined ? (data.pin?.trim() ? parseStudentPin(data.pin) : null) : undefined;
    const nextPin = nextPinInfo !== undefined ? (nextPinInfo?.normalizedPin ?? null) : existing.pin;
    const nextMobile = data.mobile !== undefined ? data.mobile : existing.mobile;
    const setClauses: string[] = [];
    const params: unknown[] = [cleanId];
    if (data.name !== undefined) setClauses.push(`"name" = $${params.push(nextName)}`);
    if (data.email !== undefined) setClauses.push(`"email" = $${params.push(nextEmail)}`);
    if (nextPinInfo !== undefined) {
      setClauses.push(`"pin" = $${params.push(nextPin)}`);
      setClauses.push(`"joined_year" = $${params.push(nextPinInfo?.joinedYear ?? null)}`);
      setClauses.push(`"college_code" = $${params.push(nextPinInfo?.collegeCode ?? null)}`);
      setClauses.push(`"branch_code" = $${params.push(nextPinInfo?.branchCode ?? null)}`);
      setClauses.push(`"pin_serial" = $${params.push(nextPinInfo?.pinNumber ?? null)}`);
    }
    if (data.employeeId !== undefined) setClauses.push(`"employeeId" = $${params.push(data.employeeId?.trim() || null)}`);
    if (data.mobile !== undefined) setClauses.push(`"mobile" = $${params.push(nextMobile)}`);
    if (data.roles !== undefined) setClauses.push(`"roles" = $${params.push(nextRoles)}::"Role"[]`);
    if (data.departmentId !== undefined) setClauses.push(`"departmentId" = $${params.push(nextDeptId)}`);
    if (data.sectionId !== undefined) setClauses.push(`"sectionId" = $${params.push(nextSectionId)}`);
    if (data.active !== undefined) setClauses.push(`"active" = $${params.push(data.active)}`);
    if (passwordHash) setClauses.push(`"password" = $${params.push(passwordHash)}`);
    if (!setClauses.length) return existing;

    const nextEmployeeId = data.employeeId !== undefined ? (data.employeeId?.trim() || null) : existing.employeeId;
    setClauses.push(
      `"encrypted_profile" = $${params.push(
        encryptUserProfilePayload({
          name: nextName,
          email: nextEmail,
          mobile: nextMobile,
          pin: nextPin,
          employeeId: nextEmployeeId,
          roles: nextRoles
        })
      )}`
    );

    const updated = await this.db.transaction(async tx => {
      const user = await tx.queryOne<{
        id: string; name: string; email: string; roles: Role[]; departmentId: string | null;
        sectionId: string | null; employeeId: string | null; pin: string | null; mobile: string | null; active: boolean;
      }>(
        `UPDATE "User" SET ${setClauses.join(', ')} WHERE "id" = $1
         RETURNING ${actorColumns}, "employeeId", "pin", "mobile", "sectionId", "active"`,
        params
      );
      if (data.sectionId !== undefined && nextSectionId !== existing.sectionId) {
        await tx.execute(`UPDATE "student_section_assignments" SET "active" = FALSE WHERE "student_id" = $1 AND "active" = TRUE`, [cleanId]);
        if (nextSectionId) {
          const assignId = randomUUID();
          await tx.execute(
            `INSERT INTO "student_section_assignments" ("id", "student_id", "section_id", "assigned_by_id", "active")
             VALUES ($1, $2, $3, $4, TRUE)`,
            [assignId, cleanId, nextSectionId, actor.id]
          );
        }
      }
      if (data.active === false || passwordHash || data.roles !== undefined) {
        if (data.active === false || passwordHash) {
          await tx.execute(`UPDATE "Session" SET "revokedAt" = NOW() WHERE "userId" = $1 AND "revokedAt" IS NULL`, [cleanId]);
        }
        invalidateSessionCache({ userId: cleanId });
      }
      const changedKeys = Object.keys(data).filter(k => k !== 'sendUpdateEmail');
      const auditAction =
        changedKeys.length === 1 && data.active !== undefined
          ? (data.active ? 'ACTIVATE_ACCOUNT' : 'DEACTIVATE_ACCOUNT')
          : 'UPDATE_USER';
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "target", "action") VALUES ($1, $2, $3, $4)`,
        [randomUUID(), actor.id, cleanId, auditAction]
      );
      return user;
    });

    let emailSent = false;
    let emailError: string | undefined;
    if (updated && data.sendUpdateEmail !== false) {
      const changes: Array<{ label: string; value: string }> = [];
      if (data.name !== undefined && nextName !== existing.name) changes.push({ label: 'Full Name', value: nextName });
      if (data.email !== undefined && nextEmail !== existing.email) changes.push({ label: 'Email ID', value: nextEmail });
      if (nextPinInfo !== undefined && nextPin !== existing.pin) changes.push({ label: 'Student PIN', value: nextPin || 'Removed' });
      if (data.employeeId !== undefined && nextEmployeeId !== existing.employeeId) changes.push({ label: 'Employee ID', value: nextEmployeeId || 'Removed' });
      if (data.mobile !== undefined && nextMobile !== existing.mobile) changes.push({ label: 'Mobile Number', value: nextMobile || 'Removed' });
      if (data.departmentId !== undefined && nextDeptId !== existing.departmentId) {
        changes.push({ label: 'Department', value: nextDeptName || 'Unassigned' });
      }
      if (data.sectionId !== undefined && nextSectionId !== existing.sectionId) {
        changes.push({ label: 'Section', value: nextSectionLabel || 'Unassigned' });
      }
      const prevRolesKey = [...existing.roles].sort().join(',');
      const nextRolesKey = [...nextRoles].sort().join(',');
      if (data.roles !== undefined && nextRolesKey !== prevRolesKey) {
        changes.push({ label: 'Role(s)', value: nextRoles.map(formatRoleLabel).join(', ') });
      }
      if (data.active !== undefined && data.active !== existing.active) changes.push({ label: 'Account Status', value: data.active ? 'Active' : 'Deactivated' });
      if (data.password) changes.push({ label: 'New Password', value: data.password });

      if (changes.length) {
        if (!this.mailer.isConfigured()) {
          emailError = 'SMTP server is not configured';
        } else {
          const websiteUrl = defaultWebsiteUrl();
          const mailResult = await this.mailer.sendAccountUpdatedEmail({
            to: updated.email,
            name: updated.name,
            heading: 'Account Information Updated',
            summary: 'Your NEXUS LMS account details have been updated by Administration. Here is a summary of your updated information:',
            changes,
            websiteUrl
          });
          emailSent = mailResult.sent;
          emailError = mailResult.error;

          if (data.email !== undefined && existing.email && existing.email.toLowerCase() !== updated.email.toLowerCase()) {
            await this.mailer.sendAccountUpdatedEmail({
              to: existing.email,
              name: updated.name,
              heading: 'Email Address Changed',
              summary: `Your NEXUS LMS login email was changed to ${updated.email} by Administration.`,
              changes: [{ label: 'New Email ID', value: updated.email }],
              websiteUrl
            }).catch(() => undefined);
          }
        }
      }
    }

    return updated ? { ...updated, emailSent, emailError } : null;
  }

  @UseGuards(AuthGuard)
  @Delete('admin/users/:id')
  async deleteManagedUser(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    const scopeAuth = assertManageAuthority(actor);
    const cleanId = input(identifier, id);
    if (actor.id === cleanId) {
      throw new ForbiddenException('You cannot delete your own currently signed-in account');
    }

    const target = await this.db.queryOne<{ id: string; roles: Role[]; departmentId: string | null }>(
      `SELECT "id", "roles"::text[] AS "roles", "departmentId" FROM "User" WHERE "id" = $1`,
      [cleanId]
    );
    if (!target) throw new NotFoundException('User not found');

    if (!scopeAuth.top) {
      if (target.departmentId !== scopeAuth.departmentId || target.roles.some(r => !HOD_MANAGEABLE_ROLES.has(r))) {
        throw new ForbiddenException('User is outside your department management scope');
      }
    }

    if (target.roles.includes('ADMIN')) {
      const otherAdmins = await this.db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*)::int AS "cnt" FROM "User" WHERE "id" <> $1 AND "active" = TRUE AND 'ADMIN'::"Role" = ANY("roles")`,
        [cleanId]
      );
      if ((otherAdmins?.cnt ?? 0) === 0) {
        throw new ForbiddenException('Cannot delete the last remaining active Administrator account');
      }
    }

    await this.db.transaction(async tx => {
      await tx.execute(`UPDATE "Course" SET "ownerId" = $2 WHERE "ownerId" = $1`, [cleanId, actor.id]);
      await tx.execute(`UPDATE "Notice" SET "authorId" = $2 WHERE "authorId" = $1`, [cleanId, actor.id]);
      await tx.execute(`UPDATE "PracticalRecord" SET "recorderId" = $2 WHERE "recorderId" = $1`, [cleanId, actor.id]);
      await tx.execute(`UPDATE "physical_notes_verifications" SET "faculty_id" = $2 WHERE "faculty_id" = $1`, [cleanId, actor.id]);
      await tx.execute(`UPDATE "physical_notes_evaluations" SET "evaluator_id" = $2 WHERE "evaluator_id" = $1`, [cleanId, actor.id]);
      await tx.execute(`UPDATE "evaluation_records" SET "evaluator_id" = $2 WHERE "evaluator_id" = $1`, [cleanId, actor.id]);
      await tx.execute(`UPDATE "result_publications" SET "published_by_id" = $2 WHERE "published_by_id" = $1`, [cleanId, actor.id]);
      await tx.execute(`UPDATE "result_corrections" SET "requested_by_id" = $2 WHERE "requested_by_id" = $1`, [cleanId, actor.id]);
      await tx.execute(`UPDATE "video_assets" SET "uploaded_by" = $2 WHERE "uploaded_by" = $1`, [cleanId, actor.id]);

      await tx.execute(`DELETE FROM "Session" WHERE "userId" = $1`, [cleanId]);
      await tx.execute(`DELETE FROM "Enrollment" WHERE "userId" = $1`, [cleanId]);
      await tx.execute(`DELETE FROM "Progress" WHERE "userId" = $1`, [cleanId]);
      await tx.execute(`DELETE FROM "Submission" WHERE "userId" = $1`, [cleanId]);
      await tx.execute(`DELETE FROM "PracticalRecord" WHERE "studentId" = $1`, [cleanId]);
      await tx.execute(`DELETE FROM "User" WHERE "id" = $1`, [cleanId]);
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "target", "action") VALUES ($1, $2, $3, 'DELETE_USER')`,
        [randomUUID(), actor.id, cleanId]
      );
    });

    invalidateSessionCache({ userId: cleanId });
    return { ok: true, id: cleanId };
  }

  @UseGuards(AuthGuard)
  @Get('monitoring/viewing-analytics')
  async viewingAnalytics(
    @Req() req: AuthRequest,
    @Query('courseId') courseId?: string,
    @Query('status') statusFilter?: string,
    @Query('search') search?: string
  ) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const topExec = isTopManagement(actor);
    const deptScope = topExec ? null : actor.departmentId;

    const courses = await this.db.queryAll<{
      id: string; title: string; videoCount: number; enrolledCount: number;
    }>(
      `SELECT c."id", c."title",
              (SELECT COUNT(*)::int FROM "video_assets" va WHERE va."course_id" = c."id" AND va."deleted_at" IS NULL) AS "videoCount",
              (SELECT COUNT(*)::int FROM "Enrollment" e WHERE e."courseId" = c."id") AS "enrolledCount"
       FROM "Course" c
       WHERE c."status" IN ('PUBLISHED', 'ACTIVE', 'DRAFT')
         AND ($1::text IS NULL OR c."departmentId" = $1 OR c."college_wide" = TRUE)
       ORDER BY c."title" ASC`,
      [deptScope]
    );

    const selectedCourseId = courseId?.trim() && courses.some(c => c.id === courseId.trim()) ? courseId.trim() : null;
    const cleanSearch = search?.trim().toLowerCase() || '';

    const rawRows = await this.db.queryAll<{
      studentId: string;
      studentName: string;
      pin: string | null;
      email: string;
      departmentName: string | null;
      branchName: string | null;
      sectionName: string | null;
      courseId: string;
      courseTitle: string;
      enrolled: boolean;
      totalVideos: number;
      completedVideos: number;
      inProgressVideos: number;
      sumVideoPct: number;
      maxVideoPct: number;
      watchedSeconds: number;
      lastWatchedAt: Date | null;
    }>(
      `WITH course_videos AS (
         SELECT va."course_id", COUNT(*)::int AS "totalVideos"
         FROM "video_assets" va
         WHERE va."deleted_at" IS NULL
         GROUP BY va."course_id"
       ),
       student_video_stats AS (
         SELECT vp."student_id",
                va."course_id",
                COUNT(*) FILTER (WHERE vp."is_completed" = TRUE OR vp."completion_percentage" >= 90)::int AS "completedVideos",
                COUNT(*) FILTER (WHERE vp."is_completed" = FALSE AND (vp."playback_position" > 0 OR vp."watched_duration" > 0 OR vp."completion_percentage" > 0))::int AS "inProgressVideos",
                COALESCE(SUM(CASE WHEN vp."is_completed" = TRUE THEN 100 ELSE LEAST(100, GREATEST(0, vp."completion_percentage")) END), 0)::int AS "sumVideoPct",
                COALESCE(MAX(LEAST(100, GREATEST(0, vp."completion_percentage"))), 0)::int AS "maxVideoPct",
                COALESCE(SUM(vp."watched_duration"), 0)::int AS "watchedSeconds",
                MAX(vp."last_watched_at") AS "lastWatchedAt"
         FROM "video_progress" vp
         JOIN "video_assets" va ON va."id" = vp."video_id"
         WHERE va."deleted_at" IS NULL
         GROUP BY vp."student_id", va."course_id"
       )
       SELECT u."id" AS "studentId",
              u."name" AS "studentName",
              u."pin",
              u."email",
              d."name" AS "departmentName",
              b."name" AS "branchName",
              s."name" AS "sectionName",
              c."id" AS "courseId",
              c."title" AS "courseTitle",
              (e."id" IS NOT NULL) AS "enrolled",
              COALESCE(cv."totalVideos", 0)::int AS "totalVideos",
              COALESCE(svs."completedVideos", 0)::int AS "completedVideos",
              COALESCE(svs."inProgressVideos", 0)::int AS "inProgressVideos",
              COALESCE(svs."sumVideoPct", 0)::int AS "sumVideoPct",
              COALESCE(svs."maxVideoPct", 0)::int AS "maxVideoPct",
              COALESCE(svs."watchedSeconds", 0)::int AS "watchedSeconds",
              svs."lastWatchedAt"
       FROM "User" u
       JOIN "Enrollment" e ON e."userId" = u."id"
       JOIN "Course" c ON c."id" = e."courseId"
       LEFT JOIN "Department" d ON d."id" = u."departmentId"
       LEFT JOIN "AcademicSection" s ON s."id" = u."sectionId"
       LEFT JOIN "Branch" b ON b."id" = s."branchId"
       LEFT JOIN course_videos cv ON cv."course_id" = c."id"
       LEFT JOIN student_video_stats svs ON svs."student_id" = u."id" AND svs."course_id" = c."id"
       WHERE u."active" = TRUE
         AND 'STUDENT'::"Role" = ANY(u."roles")
         AND ($1::text IS NULL OR c."id" = $1)
         AND ($2::text IS NULL OR u."departmentId" = $2 OR c."departmentId" = $2)
       ORDER BY c."title" ASC, COALESCE(u."pin", u."name") ASC
       LIMIT 1000`,
      [selectedCourseId, deptScope]
    );

    const mapped = rawRows
      .map(r => {
        const remainingVideos = Math.max(0, r.totalVideos - r.completedVideos);
        const completionPct = r.totalVideos > 0 ? Math.min(100, Math.round(r.sumVideoPct / r.totalVideos)) : 0;
        const status: 'COMPLETED' | 'IN_PROGRESS' | 'NOT_STARTED' =
          r.totalVideos > 0 && r.completedVideos >= r.totalVideos
            ? 'COMPLETED'
            : r.completedVideos > 0 || r.inProgressVideos > 0
              ? 'IN_PROGRESS'
              : 'NOT_STARTED';
        return {
          ...r,
          remainingVideos,
          completionPct,
          status,
          lastWatchedAt: r.lastWatchedAt ? new Date(r.lastWatchedAt).toISOString() : null
        };
      })
      .filter(r => {
        if (cleanSearch) {
          const hay = `${r.studentName} ${r.pin ?? ''} ${r.email} ${r.departmentName ?? ''} ${r.sectionName ?? ''} ${r.courseTitle}`.toLowerCase();
          if (!hay.includes(cleanSearch)) return false;
        }
        if (statusFilter === 'completed') return r.status === 'COMPLETED';
        if (statusFilter === 'in_progress') return r.status === 'IN_PROGRESS';
        if (statusFilter === 'not_started') return r.status === 'NOT_STARTED';
        if (statusFilter === '1_plus') return r.completedVideos > 0 || r.inProgressVideos > 0;
        if (statusFilter === '1_2') return (r.completedVideos >= 1 && r.completedVideos <= 2) || (r.completedVideos === 0 && r.inProgressVideos >= 1 && r.inProgressVideos <= 2);
        if (statusFilter === '3_4') return r.completedVideos >= 3;
        return true;
      });

    const completedCount = mapped.filter(r => r.status === 'COMPLETED').length;
    const inProgressCount = mapped.filter(r => r.status === 'IN_PROGRESS').length;
    const notStartedCount = mapped.filter(r => r.status === 'NOT_STARTED').length;
    const avgCompletionPct = mapped.length
      ? Math.round(mapped.reduce((sum, r) => sum + r.completionPct, 0) / mapped.length)
      : 0;
    const uniqueStudents = new Set(mapped.map(r => r.studentId)).size;

    return {
      courses,
      summary: {
        totalRows: mapped.length,
        enrolledStudents: uniqueStudents,
        completedCount,
        inProgressCount,
        notStartedCount,
        avgCompletionPct
      },
      rows: mapped
    };
  }

  @UseGuards(AuthGuard)
  @Post('monitoring/courses/:courseId/enroll-all')
  async enrollAllStudentsInCourse(@Req() req: AuthRequest, @Param('courseId') courseId: string) {
    const actor = userFrom(req);
    const scopeAuth = assertManageAuthority(actor);
    const cleanCourseId = input(identifier, courseId);
    const course = await this.db.queryOne<{ id: string; title: string; departmentId: string | null }>(
      `SELECT "id", "title", "departmentId" FROM "Course" WHERE "id" = $1`,
      [cleanCourseId]
    );
    if (!course) throw new NotFoundException('Course not found');
    if (!scopeAuth.top && course.departmentId && course.departmentId !== scopeAuth.departmentId) {
      throw new ForbiddenException('Course is outside your department scope');
    }
    const inserted = await this.db.execute(
      `INSERT INTO "Enrollment" ("id", "courseId", "userId")
       SELECT md5($1 || ':' || u."id")::text, $1, u."id"
       FROM "User" u
       WHERE u."active" = TRUE
         AND 'STUDENT'::"Role" = ANY(u."roles")
         AND ($2::text IS NULL OR u."departmentId" = $2)
       ON CONFLICT ("courseId", "userId") DO NOTHING`,
      [cleanCourseId, scopeAuth.top ? null : scopeAuth.departmentId]
    );
    return { ok: true, courseId: cleanCourseId, courseTitle: course.title, newlyEnrolled: inserted };
  }

  @UseGuards(AuthGuard)
  @Post('monitoring/viewing-analytics/override')
  async overrideStudentVideoCompletion(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN')) {
      throw new ForbiddenException('Only System Administrators can manually update video completion');
    }
    const data = input(z.object({
      studentId: identifier,
      courseId: identifier,
      completedCount: z.coerce.number().int().min(0).max(500)
    }).strict(), body);

    const student = await this.db.queryOne<{ id: string; departmentId: string | null }>(
      `SELECT "id", "departmentId" FROM "User" WHERE "id" = $1 AND "active" = TRUE`,
      [data.studentId]
    );
    if (!student) throw new NotFoundException('Student not found');

    const videos = await this.db.queryAll<{ id: string; duration: number | null }>(
      `SELECT "id", "duration" FROM "video_assets"
       WHERE "course_id" = $1 AND "deleted_at" IS NULL
       ORDER BY "created_at" ASC`,
      [data.courseId]
    );
    if (!videos.length) throw new BadRequestException('No videos found for this course');

    const targetCount = Math.min(data.completedCount, videos.length);
    await this.db.transaction(async tx => {
      for (let i = 0; i < videos.length; i++) {
        const v = videos[i];
        if (i < targetCount) {
          const dur = Number(v.duration ?? 0) || 0;
          await tx.execute(
            `INSERT INTO "video_progress" (
               "id", "student_id", "video_id", "playback_position", "watched_duration",
               "completion_percentage", "is_completed", "last_watched_at"
             ) VALUES ($1, $2, $3, $4, $4, 100, TRUE, NOW())
             ON CONFLICT ("student_id", "video_id") DO UPDATE SET
               "playback_position" = GREATEST("video_progress"."playback_position", EXCLUDED."playback_position"),
               "watched_duration" = GREATEST("video_progress"."watched_duration", EXCLUDED."watched_duration"),
               "completion_percentage" = 100,
               "is_completed" = TRUE,
               "last_watched_at" = NOW()`,
            [randomUUID(), data.studentId, v.id, dur]
          );
        } else if (data.completedCount === 0) {
          await tx.execute(
            `UPDATE "video_progress"
             SET "is_completed" = FALSE, "completion_percentage" = 0, "last_watched_at" = NOW()
             WHERE "student_id" = $1 AND "video_id" = $2`,
            [data.studentId, v.id]
          );
        }
      }
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'MANUAL_VIDEO_COMPLETION_OVERRIDE', $3)`,
        [randomUUID(), actor.id, `${data.studentId}:${data.courseId}:${targetCount}`]
      );
    });

    return { ok: true, studentId: data.studentId, courseId: data.courseId, completedCount: targetCount, totalVideos: videos.length };
  }
}
