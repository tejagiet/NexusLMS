import { Body, CanActivate, Controller, ExecutionContext, Get, HttpException, Inject, Injectable, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Db, input, permittedOrigins, userFrom } from './core';
import type { Actor } from './core';
import type { Role } from './types';

export type AuthRequest = Request & { actor?: Actor; sessionId?: string };
const expiry = 7 * 24 * 60 * 60 * 1000;
const refreshCookie = 'nexus_refresh';
const cookieOptions = () => ({ path: '/api/auth', httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const });
const digest = (secret: string) => createHmac('sha256', process.env.JWT_REFRESH_SECRET!).update(secret).digest('hex');
const token = (userId: string, sessionId: string) => jwt.sign({ sid: sessionId }, process.env.JWT_ACCESS_SECRET!, {
  subject: userId, issuer: 'nexus-lms', audience: 'nexus-web', expiresIn: '15m', algorithm: 'HS256'
});

function readRefresh(request: Request) {
  const value = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(refreshCookie + '='))?.slice(refreshCookie.length + 1);
  if (!value || !/^[0-9a-f-]{36}\.[0-9a-f]{64}$/.test(value)) throw new UnauthorizedException();
  return value.split('.');
}

function checkOrigin(request: Request) {
  if (request.headers.origin && !permittedOrigins().includes(request.headers.origin)) {
    throw new UnauthorizedException('Origin is not permitted');
  }
}

const parseRoles = (raw: Role[] | string): Role[] =>
  (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.replace(/^\{|\}$/g, '').split(',').filter(Boolean) : []) as Role[];

export function createStreamTicket(userId: string, sessionId: string, videoId: string, expiresInSeconds = 3600): string {
  return jwt.sign({ sid: sessionId, vid: videoId }, process.env.JWT_ACCESS_SECRET!, {
    subject: userId,
    issuer: 'nexus-lms',
    audience: 'nexus-drive-stream',
    expiresIn: expiresInSeconds,
    algorithm: 'HS256'
  });
}

export async function authenticateStreamRequest(db: Db, request: AuthRequest, expectedVideoId?: string): Promise<Actor> {
  const rawTicket = typeof request.query?.ticket === 'string' ? request.query.ticket : undefined;
  if (rawTicket) {
    let payload: jwt.JwtPayload;
    try {
      const decoded = jwt.verify(rawTicket, process.env.JWT_ACCESS_SECRET!, {
        algorithms: ['HS256'],
        issuer: 'nexus-lms',
        audience: 'nexus-drive-stream'
      });
      if (typeof decoded === 'string' || !decoded.sub || typeof decoded.sid !== 'string') throw new Error();
      if (expectedVideoId && decoded.vid !== expectedVideoId) throw new Error();
      payload = decoded;
    } catch {
      throw new UnauthorizedException();
    }
    const row = await db.queryOne<{ id: string; name: string; email: string; roles: Role[] | string; departmentId: string | null }>(
      `SELECT u."id", u."name", u."email", u."roles"::text[] AS "roles", u."departmentId"
       FROM "Session" s JOIN "User" u ON u."id" = s."userId"
       WHERE s."id" = $1 AND s."userId" = $2 AND s."revokedAt" IS NULL AND s."expiresAt" > NOW() AND u."active" = true LIMIT 1`,
      [payload.sid, payload.sub]
    );
    if (!row) throw new UnauthorizedException();
    return { id: row.id, name: row.name, email: row.email, roles: parseRoles(row.roles), departmentId: row.departmentId };
  }
  const authorization = request.headers.authorization;
  if (authorization?.startsWith('Bearer ')) {
    let payload: jwt.JwtPayload;
    try {
      const decoded = jwt.verify(authorization.slice(7), process.env.JWT_ACCESS_SECRET!, { algorithms: ['HS256'], issuer: 'nexus-lms', audience: 'nexus-web' });
      if (typeof decoded === 'string' || !decoded.sub || typeof decoded.sid !== 'string') throw new Error();
      payload = decoded;
    } catch {
      throw new UnauthorizedException();
    }
    const row = await db.queryOne<{ id: string; name: string; email: string; roles: Role[] | string; departmentId: string | null }>(
      `SELECT u."id", u."name", u."email", u."roles"::text[] AS "roles", u."departmentId"
       FROM "Session" s JOIN "User" u ON u."id" = s."userId"
       WHERE s."id" = $1 AND s."userId" = $2 AND s."revokedAt" IS NULL AND s."expiresAt" > NOW() AND u."active" = true LIMIT 1`,
      [payload.sid, payload.sub]
    );
    if (!row) throw new UnauthorizedException();
    return { id: row.id, name: row.name, email: row.email, roles: parseRoles(row.roles), departmentId: row.departmentId };
  }
  const [sid, secret] = readRefresh(request);
  const row = await db.queryOne<{ secretHash: string; id: string; name: string; email: string; roles: Role[] | string; departmentId: string | null }>(
    `SELECT s."secretHash", u."id", u."name", u."email", u."roles"::text[] AS "roles", u."departmentId"
     FROM "Session" s JOIN "User" u ON u."id" = s."userId"
     WHERE s."id" = $1 AND s."revokedAt" IS NULL AND s."expiresAt" > NOW() AND u."active" = true LIMIT 1`,
    [sid]
  );
  if (!row || row.secretHash !== digest(secret)) throw new UnauthorizedException();
  return { id: row.id, name: row.name, email: row.email, roles: parseRoles(row.roles), departmentId: row.departmentId };
}

type CachedSession = { userId: string; actor: Actor; expiresAtMs: number; cachedUntil: number };
const SESSION_CACHE_TTL_MS = 15_000;
const SESSION_CACHE_MAX = 2000;
const sessionCache = new Map<string, CachedSession>();

export function invalidateSessionCache(target: { sessionId?: string; userId?: string }) {
  if (target.sessionId) sessionCache.delete(target.sessionId);
  if (target.userId) {
    for (const [sid, entry] of sessionCache.entries()) {
      if (entry.userId === target.userId) sessionCache.delete(sid);
    }
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Db) private readonly db: Db) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    let payload: jwt.JwtPayload;
    try {
      const authorization = request.headers.authorization;
      if (!authorization?.startsWith('Bearer ')) throw new Error();
      const decoded = jwt.verify(authorization.slice(7), process.env.JWT_ACCESS_SECRET!, { algorithms: ['HS256'], issuer: 'nexus-lms', audience: 'nexus-web' });
      if (typeof decoded === 'string' || !decoded.sub || typeof decoded.sid !== 'string') throw new Error();
      payload = decoded;
    } catch {
      throw new UnauthorizedException();
    }

    const now = Date.now();
    const cached = sessionCache.get(payload.sid);
    let actor: Actor | undefined;
    if (cached && cached.userId === payload.sub && now < cached.expiresAtMs && now < cached.cachedUntil) {
      actor = cached.actor;
    } else {
      const row = await this.db.queryOne<{
        sid: string;
        expiresAt: Date;
        id: string;
        name: string;
        email: string;
        roles: Role[] | string;
        departmentId: string | null;
      }>(
        `SELECT s."id" AS "sid", s."expiresAt", u."id", u."name", u."email", u."roles"::text[] AS "roles", u."departmentId"
         FROM "Session" s
         JOIN "User" u ON u."id" = s."userId"
         WHERE s."id" = $1 AND s."userId" = $2 AND s."revokedAt" IS NULL AND s."expiresAt" > $3 AND u."active" = true
         LIMIT 1`,
        [payload.sid, payload.sub, new Date(now)]
      );
      if (!row) {
        sessionCache.delete(payload.sid);
        throw new UnauthorizedException();
      }
      actor = { id: row.id, name: row.name, email: row.email, roles: parseRoles(row.roles), departmentId: row.departmentId };
      if (sessionCache.size >= SESSION_CACHE_MAX) {
        const oldest = sessionCache.keys().next().value;
        if (oldest) sessionCache.delete(oldest);
      }
      sessionCache.set(row.sid, {
        userId: row.id,
        actor,
        expiresAtMs: new Date(row.expiresAt).getTime(),
        cachedUntil: now + SESSION_CACHE_TTL_MS
      });
    }

    const selectedRole = request.headers['x-nexus-role'];
    if (selectedRole !== undefined && (typeof selectedRole !== 'string' || !actor.roles.includes(selectedRole as Role))) throw new UnauthorizedException();
    request.actor = selectedRole ? { ...actor, roles: [selectedRole as Role] } : actor;
    request.sessionId = payload.sid;
    return true;
  }
}

@Controller('auth')
export class AuthController {
  private readonly dummyPassword = hash(randomBytes(32).toString('hex'));
  constructor(@Inject(Db) private readonly db: Db) {}

  @Post('login')
  async login(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    checkOrigin(request);
    const data = input(z.object({ identifier: z.string().trim().min(1).max(254), password: z.string().min(1).max(256) }), body);
    const identity = data.identifier.toLowerCase();
    const user = await this.db.queryOne<{
      id: string; name: string; email: string; password: string; roles: Role[] | string; active: boolean; departmentId: string | null;
    }>(
      `SELECT "id", "name", "email", "password", "roles"::text[] AS "roles", "active", "departmentId"
       FROM "User"
       WHERE "email" = $1 OR "pin" = $2 OR "employeeId" = $2
       LIMIT 1`,
      [identity, data.identifier]
    );
    const target = digest(identity);
    const failRow = await this.db.queryOne<{ cnt: string }>(
      `SELECT COUNT(*)::text AS "cnt" FROM "Audit" WHERE "action" = 'LOGIN_FAILED' AND "target" = $1 AND "createdAt" >= $2`,
      [target, new Date(Date.now() - 900_000)]
    );
    if (Number(failRow?.cnt ?? 0) >= 8) throw new HttpException('Retry after 15 minutes', 429);
    const valid = await verify(user?.password ?? await this.dummyPassword, data.password);
    if (!valid || !user?.active) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "action", "target") VALUES ($1, 'LOGIN_FAILED', $2)`,
        [randomUUID(), target]
      );
      throw new UnauthorizedException('Invalid credentials');
    }
    const id = randomUUID();
    const secret = randomBytes(32).toString('hex');
    await this.db.transaction(async tx => {
      await tx.execute(
        `INSERT INTO "Session" ("id", "userId", "digest", "expiresAt") VALUES ($1, $2, $3, $4)`,
        [id, user.id, digest(secret), new Date(Date.now() + expiry)]
      );
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action") VALUES ($1, $2, 'LOGIN')`,
        [randomUUID(), user.id]
      );
    });
    response.cookie(refreshCookie, id + '.' + secret, { ...cookieOptions(), maxAge: expiry });
    const { name, email, roles, departmentId } = user;
    return { token: token(user.id, id), user: { id: user.id, name, email, roles: parseRoles(roles), departmentId } };
  }

  @Post('refresh')
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    checkOrigin(request);
    const [id, current] = readRefresh(request);
    const secret = randomBytes(32).toString('hex');
    const user = await this.db.transaction(async tx => {
      const count = await tx.execute(
        `UPDATE "Session" s SET "digest" = $1
         FROM "User" u
         WHERE s."id" = $2 AND s."userId" = u."id" AND s."digest" = $3 AND s."revokedAt" IS NULL AND s."expiresAt" > $4 AND u."active" = true`,
        [digest(secret), id, digest(current), new Date()]
      );
      if (count !== 1) throw new UnauthorizedException();
      const actor = await tx.queryOne<{ id: string; name: string; email: string; roles: Role[] | string; departmentId: string | null }>(
        `SELECT u."id", u."name", u."email", u."roles"::text[] AS "roles", u."departmentId"
         FROM "User" u
         JOIN "Session" s ON s."userId" = u."id"
         WHERE s."id" = $1
         LIMIT 1`,
        [id]
      );
      if (!actor) throw new UnauthorizedException();
      return { ...actor, roles: parseRoles(actor.roles) };
    });
    response.cookie(refreshCookie, id + '.' + secret, { ...cookieOptions(), maxAge: expiry });
    return { token: token(user.id, id), user };
  }

  @Post('logout')
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    checkOrigin(request);
    if (request.headers.cookie?.includes(refreshCookie + '=')) {
      const [id, current] = readRefresh(request);
      await this.db.execute(
        `UPDATE "Session" SET "revokedAt" = $1 WHERE "id" = $2 AND "digest" = $3`,
        [new Date(), id, digest(current)]
      );
      invalidateSessionCache({ sessionId: id });
    }
    response.clearCookie(refreshCookie, cookieOptions());
    return { ok: true };
  }

  @Get('student-profile')
  @UseGuards(AuthGuard)
  async studentProfile(@Req() req: AuthRequest) {
    const row = await this.db.queryOne<{
      pin: string | null; mobile: string | null; deptName: string | null;
      secName: string | null; secSemester: string | null; branchName: string | null;
    }>(
      `SELECT u."pin", u."mobile", d."name" AS "deptName",
              s."name" AS "secName", s."semester" AS "secSemester", b."name" AS "branchName"
       FROM "User" u
       LEFT JOIN "Department" d ON d."id" = u."departmentId"
       LEFT JOIN "AcademicSection" s ON s."id" = u."sectionId"
       LEFT JOIN "Branch" b ON b."id" = s."branchId"
       WHERE u."id" = $1
       LIMIT 1`,
      [userFrom(req).id]
    );
    if (!row) throw new UnauthorizedException();
    return {
      pin: row.pin,
      mobile: row.mobile,
      department: row.deptName ? { name: row.deptName } : null,
      section: row.secName ? { name: row.secName, semester: row.secSemester!, branch: { name: row.branchName! } } : null
    };
  }

  @Post('student-contact')
  @UseGuards(AuthGuard)
  async studentContact(@Req() req: AuthRequest, @Body() body: unknown) {
    const { mobile } = input(z.object({ mobile: z.string().trim().regex(/^(?:\+?[0-9]{7,15})?$/, 'Enter a valid mobile number or leave it empty') }).strict(), body);
    return this.db.queryOne<{ mobile: string | null }>(
      `UPDATE "User" SET "mobile" = $1 WHERE "id" = $2 RETURNING "mobile"`,
      [mobile || null, userFrom(req).id]
    );
  }

  @Post('profile')
  @UseGuards(AuthGuard)
  async profile(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const check = await this.db.queryOne<{ id: string; password: string; roles: Role[] | string }>(
      `SELECT "id", "password", "roles"::text[] AS "roles" FROM "User" WHERE "id" = $1`,
      [actor.id]
    );
    if (!check) throw new UnauthorizedException();
    if (actor.roles.includes('STUDENT') || parseRoles(check.roles).includes('STUDENT')) {
      throw new HttpException('Institutional profile corrections require authorized staff', 403);
    }
    const data = input(z.object({ name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254).toLowerCase(), currentPassword: z.string().max(256) }).strict(), body);
    if (!await verify(check.password, data.currentPassword)) throw new UnauthorizedException('Current password is incorrect');
    const updated = await this.db.queryOne<{ id: string; name: string; email: string; roles: Role[] | string; departmentId: string | null }>(
      `UPDATE "User" SET "name" = $1, "email" = $2 WHERE "id" = $3 AND "password" = $4 RETURNING "id", "name", "email", "roles"::text[] AS "roles", "departmentId"`,
      [data.name, data.email, actor.id, check.password]
    );
    invalidateSessionCache({ userId: actor.id });
    return updated ? { ...updated, roles: parseRoles(updated.roles) } : null;
  }

  @Post('password')
  @UseGuards(AuthGuard)
  async changePassword(@Req() req: AuthRequest, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const actor = userFrom(req);
    const data = input(z.object({ currentPassword: z.string().max(256), newPassword: z.string().min(8).max(256) }).refine(v => v.currentPassword !== v.newPassword, 'Choose a different password'), body);
    const user = await this.db.queryOne<{ password: string }>(`SELECT "password" FROM "User" WHERE "id" = $1`, [actor.id]);
    if (!user) throw new UnauthorizedException();
    if (!await verify(user.password, data.currentPassword)) throw new UnauthorizedException('Current password is incorrect');
    const password = await hash(data.newPassword);
    await this.db.transaction(async tx => {
      await tx.execute(`UPDATE "User" SET "password" = $1 WHERE "id" = $2 AND "password" = $3`, [password, actor.id, user.password]);
      await tx.execute(`UPDATE "Session" SET "revokedAt" = $1 WHERE "userId" = $2 AND "revokedAt" IS NULL`, [new Date(), actor.id]);
      await tx.execute(`INSERT INTO "Audit" ("id", "actorId", "action") VALUES ($1, $2, 'PASSWORD_CHANGED')`, [randomUUID(), actor.id]);
    });
    invalidateSessionCache({ userId: actor.id });
    res.clearCookie(refreshCookie, cookieOptions());
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() request: AuthRequest) {
    return userFrom(request);
  }
}
