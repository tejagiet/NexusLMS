import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import { Db } from './db';
import type { Category, CourseStatus, Role } from './types';

export { Db, type QueryClient, isPgError } from './db';

export type Actor = { id: string; name: string; email: string; roles: Role[]; departmentId: string | null };
export const actorColumns = '"id", "name", "email", "roles"::text[] AS "roles", "departmentId"';
export const has = (actor: Actor, ...roles: Role[]) => roles.some(role => actor.roles.includes(role));
export const institution = (actor: Actor) => has(actor, 'PRINCIPAL', 'VICE_PRINCIPAL', 'ADMIN');
export const canCreate = (actor: Actor) => has(actor, 'LECTURER', 'LAB_TECHNICIAN', 'HOD', 'VICE_PRINCIPAL', 'PRINCIPAL', 'ADMIN');

export function input<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException(result.error.issues.map(issue => issue.path.join('.') + ': ' + issue.message));
  return result.data;
}

export function scope(actor: Actor): Record<string, string> {
  if (institution(actor)) return {};
  if (has(actor, 'HOD') && actor.departmentId) return { departmentId: actor.departmentId };
  if (canCreate(actor)) return { ownerId: actor.id };
  throw new ForbiddenException();
}

export function scopeSql(actor: Actor, alias = 'c', startParam = 1): { sql: string; params: unknown[] } {
  if (institution(actor)) return { sql: 'TRUE', params: [] };
  if (has(actor, 'HOD') && actor.departmentId) return { sql: `${alias}."departmentId" = $${startParam}`, params: [actor.departmentId] };
  if (canCreate(actor)) return { sql: `${alias}."ownerId" = $${startParam}`, params: [actor.id] };
  throw new ForbiddenException();
}

export type CourseRecord = {
  id: string;
  title: string;
  description: string;
  subjectCode: string;
  semester: string;
  branch: string;
  category: Category;
  status: CourseStatus;
  ownerId: string;
  departmentId: string | null;
  createdAt: Date;
  audienceSectionId: string | null;
  college_wide: boolean;
  sequential_unlock: boolean;
  subject_id: string | null;
};

export async function courseAccess(db: Db, actor: Actor, id: string): Promise<CourseRecord> {
  if (canCreate(actor)) {
    const sc = scopeSql(actor, 'c', 2);
    const params: unknown[] = [id, ...sc.params];
    const actorParam = `$${params.length + 1}`;
    params.push(actor.id);
    const course = await db.queryOne<CourseRecord>(
      `SELECT c.* FROM "Course" c
       WHERE c."id" = $1
         AND (
           (${sc.sql})
           OR (
             c."status" NOT IN ('DELETED', 'ARCHIVED')
             AND (
               EXISTS (SELECT 1 FROM "laboratory_technician_assignments" lt WHERE lt."section_id" = c."audienceSectionId" AND lt."technician_id" = ${actorParam} AND lt."active" = true)
               OR EXISTS (SELECT 1 FROM "subject_faculty_assignments" sf WHERE sf."section_id" = c."audienceSectionId" AND sf."faculty_id" = ${actorParam} AND sf."active" = true)
               OR EXISTS (SELECT 1 FROM "class_teacher_assignments" ct WHERE ct."section_id" = c."audienceSectionId" AND ct."lecturer_id" = ${actorParam} AND ct."active" = true)
               OR EXISTS (
                 SELECT 1 FROM "course_targets" ct2
                 JOIN "laboratory_technician_assignments" lt2 ON lt2."section_id" = ct2."section_id"
                 WHERE ct2."course_id" = c."id" AND lt2."technician_id" = ${actorParam} AND lt2."active" = true
               )
               OR EXISTS (
                 SELECT 1 FROM "course_targets" ct3
                 JOIN "subject_faculty_assignments" sf2 ON sf2."section_id" = ct3."section_id"
                 WHERE ct3."course_id" = c."id" AND sf2."faculty_id" = ${actorParam} AND sf2."active" = true
               )
               OR EXISTS (SELECT 1 FROM "subject_faculty_assignments" sf3 WHERE sf3."subject_id" = c."subject_id" AND sf3."faculty_id" = ${actorParam} AND sf3."active" = true)
             )
           )
         )
       LIMIT 1`,
      params
    );
    if (course) return course;
    throw new ForbiddenException();
  }
  const course = await db.queryOne<CourseRecord>(
    `SELECT c.* FROM "Course" c
     WHERE c."id" = $1
       AND c."status" IN ('PUBLISHED', 'ACTIVE', 'COMPLETED')
       AND EXISTS (SELECT 1 FROM "Enrollment" e WHERE e."courseId" = c."id" AND e."userId" = $2)
     LIMIT 1`,
    [id, actor.id]
  );
  if (!course) throw new ForbiddenException();
  return course;
}

export function userFrom(request: { actor?: Actor }): Actor {
  if (!request.actor) throw new UnauthorizedException();
  return request.actor;
}

export function academicDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-');
}

export const dateInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}, 'Invalid calendar date');

export const identifier = z.string().uuid();
export const deadline = z.string().datetime({ offset: true });

export function allowedOrigins(): string[] {
  const origins: string[] = [];
  const base = process.env.FRONTEND_URL;
  if (base) origins.push(base);
  for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (host?.trim()) origins.push(`https://${host.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`);
  }
  if (process.env.NODE_ENV !== 'production') {
    if (base) {
      try {
        const parsed = new URL(base);
        if (parsed.hostname === '127.0.0.1') {
          parsed.hostname = 'localhost';
          origins.push(parsed.origin);
        } else if (parsed.hostname === 'localhost') {
          parsed.hostname = '127.0.0.1';
          origins.push(parsed.origin);
        }
      } catch {}
    }
  }
  return [...new Set(origins)];
}

function expandHostSiblings(origin: string): string[] {
  const result = [origin];
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'https:' && parsed.hostname.includes('.')) {
      const sibling = parsed.hostname.startsWith('www.') ? parsed.hostname.slice(4) : `www.${parsed.hostname}`;
      result.push(`https://${sibling}${parsed.port ? `:${parsed.port}` : ''}`);
    }
  } catch {}
  return result;
}

function firstHeaderValue(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw ? raw.split(',')[0].trim() : '';
}

export function permittedOrigins(): string[] {
  const base = allowedOrigins().flatMap(expandHostSiblings);
  const extra = (process.env.CORS_EXTRA_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean).flatMap(expandHostSiblings);
  const domains = ['https://nexusgpoly.in', 'https://www.nexusgpoly.in'];
  const mobile = ['http://localhost', 'https://localhost', 'capacitor://localhost'];
  return [...new Set([...base, ...extra, ...domains, ...mobile])];
}

export function isPermittedOrigin(origin?: string, requestHeaders?: Record<string, string | string[] | undefined>): boolean {
  if (!origin) return true;
  if (permittedOrigins().includes(origin)) return true;
  if (requestHeaders) {
    const reqHost = (firstHeaderValue(requestHeaders['x-forwarded-host']) || firstHeaderValue(requestHeaders.host)).toLowerCase();
    if (reqHost) {
      try {
        const parsed = new URL(origin);
        const protoOk = parsed.protocol === 'https:' || (process.env.NODE_ENV !== 'production' && parsed.protocol === 'http:');
        if (protoOk && parsed.host.toLowerCase() === reqHost) return true;
      } catch {}
    }
  }
  if (process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|[a-z0-9-]+\.local)(:\d+)?$/i.test(origin)) {
    return true;
  }
  return /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(origin);
}
