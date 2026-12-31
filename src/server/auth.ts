import { Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, HttpException, Inject, Injectable, Post, Query, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Db, input, isPermittedOrigin, type QueryClient, userFrom } from './core';
import type { Actor } from './core';
import { defaultWebsiteUrl, MailerService } from './mailer';
import {
  buildOtpAuthUri,
  decryptSecret,
  encryptSecret,
  encryptUserProfilePayload,
  generateBase32Secret,
  generateTotpQr,
  lettersOnlyNameSchema,
  mobileInputSchema,
  parseStudentPin,
  verifyTotpCode
} from './security';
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
  if (request.headers.origin && !isPermittedOrigin(request.headers.origin, request.headers)) {
    throw new UnauthorizedException('Origin is not permitted');
  }
}

const parseRoles = (raw: Role[] | string): Role[] =>
  (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.replace(/^\{|\}$/g, '').split(',').filter(Boolean) : []) as Role[];

const isStudentOnly = (raw: Role[] | string): boolean => {
  const list = parseRoles(raw);
  return list.length > 0 && list.every(r => r === 'STUDENT');
};

export function createStreamTicket(userId: string, sessionId: string, videoId: string, expiresInSeconds = 3600): string {
  return jwt.sign({ sid: sessionId, vid: videoId }, process.env.JWT_ACCESS_SECRET!, {
    subject: userId,
    issuer: 'nexus-lms',
    audience: 'nexus-drive-stream',
    expiresIn: expiresInSeconds,
    algorithm: 'HS256'
  });
}

export function createNotificationPollToken(userId: string, sessionId: string): string {
  return jwt.sign({ sid: sessionId }, process.env.JWT_ACCESS_SECRET!, {
    subject: userId,
    issuer: 'nexus-lms',
    audience: 'nexus-notif-poll',
    expiresIn: '7d',
    algorithm: 'HS256'
  });
}

export async function authenticateNotificationPoll(db: Db, request: Request): Promise<Actor> {
  const authorization = request.headers.authorization;
  if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();
  const { sid, sub } = verifySessionToken(authorization.slice(7), 'nexus-notif-poll');
  return resolveCachedSessionActor(db, sid, sub);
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

async function resolveCachedSessionActor(db: Db, sid: string, userId: string): Promise<Actor> {
  const now = Date.now();
  const cached = sessionCache.get(sid);
  if (cached && cached.userId === userId && now < cached.expiresAtMs && now < cached.cachedUntil) {
    return cached.actor;
  }
  const row = await db.queryOne<{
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
    [sid, userId, new Date(now)]
  );
  if (!row) {
    sessionCache.delete(sid);
    throw new UnauthorizedException();
  }
  const actor: Actor = { id: row.id, name: row.name, email: row.email, roles: parseRoles(row.roles), departmentId: row.departmentId };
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
  return actor;
}

function verifySessionToken(raw: string, audience: string, expectedVideoId?: string): { sid: string; sub: string } {
  try {
    const decoded = jwt.verify(raw, process.env.JWT_ACCESS_SECRET!, {
      algorithms: ['HS256'],
      issuer: 'nexus-lms',
      audience
    });
    if (typeof decoded === 'string' || typeof decoded.sub !== 'string' || !decoded.sub || typeof decoded.sid !== 'string') {
      throw new Error();
    }
    if (expectedVideoId && decoded.vid !== expectedVideoId) throw new Error();
    return { sid: decoded.sid, sub: decoded.sub };
  } catch {
    throw new UnauthorizedException();
  }
}

export async function authenticateStreamRequest(db: Db, request: AuthRequest, expectedVideoId?: string): Promise<Actor> {
  const rawTicket = typeof request.query?.ticket === 'string' ? request.query.ticket : undefined;
  if (rawTicket) {
    const { sid, sub } = verifySessionToken(rawTicket, 'nexus-drive-stream', expectedVideoId);
    return resolveCachedSessionActor(db, sid, sub);
  }
  const authorization = request.headers.authorization;
  if (authorization?.startsWith('Bearer ')) {
    const { sid, sub } = verifySessionToken(authorization.slice(7), 'nexus-web');
    return resolveCachedSessionActor(db, sid, sub);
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

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Db) private readonly db: Db) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();
    const { sid, sub } = verifySessionToken(authorization.slice(7), 'nexus-web');

    const actor = await resolveCachedSessionActor(this.db, sid, sub);

    const selectedRole = request.headers['x-nexus-role'];
    if (selectedRole !== undefined && (typeof selectedRole !== 'string' || !actor.roles.includes(selectedRole as Role))) throw new UnauthorizedException();
    request.actor = selectedRole ? { ...actor, roles: [selectedRole as Role] } : actor;
    request.sessionId = sid;
    return true;
  }
}

@Controller('auth')
export class AuthController {
  private readonly dummyPassword = hash(randomBytes(32).toString('hex'));
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(MailerService) private readonly mailer: MailerService
  ) {}

  private async issueLoginSession(
    response: Response,
    user: { id: string; name: string; email: string; roles: Role[] | string; departmentId: string | null }
  ) {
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

  @Post('login')
  async login(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    checkOrigin(request);
    const data = input(z.object({
      identifier: z.string().trim().min(1).max(254),
      password: z.string().min(1).max(256),
      totpCode: z.string().trim().max(12).optional()
    }), body);
    const identity = data.identifier.toLowerCase();
    const user = await this.db.queryOne<{
      id: string; name: string; email: string; password: string; roles: Role[] | string;
      active: boolean; departmentId: string | null; totpEnabled: boolean; totpSecretEnc: string | null;
    }>(
      `SELECT "id", "name", "email", "password", "roles"::text[] AS "roles", "active", "departmentId",
              COALESCE("totp_enabled", FALSE) AS "totpEnabled", "totp_secret_enc" AS "totpSecretEnc"
       FROM "User"
       WHERE "email" = $1 OR UPPER(COALESCE("pin", '')) = UPPER($2) OR UPPER(COALESCE("employeeId", '')) = UPPER($2)
       LIMIT 1`,
      [identity, data.identifier]
    );
    const target = digest(identity);
    let cutoffMs = Date.now() - 900_000;
    if (user?.id) {
      const lastOk = await this.db.queryOne<{ lastOk: Date | string | null }>(
        `SELECT MAX("createdAt") AS "lastOk" FROM "Audit" WHERE "action" = 'LOGIN' AND "actorId" = $1 AND "createdAt" >= $2`,
        [user.id, new Date(cutoffMs)]
      );
      if (lastOk?.lastOk) {
        const okMs = new Date(lastOk.lastOk).getTime();
        if (Number.isFinite(okMs) && okMs > cutoffMs) cutoffMs = okMs;
      }
    }
    const failRow = await this.db.queryOne<{ cnt: string }>(
      `SELECT COUNT(*)::text AS "cnt" FROM "Audit" WHERE "action" IN ('LOGIN_FAILED', 'LOGIN_2FA_FAILED') AND "target" = $1 AND "createdAt" >= $2`,
      [target, new Date(cutoffMs)]
    );
    if (Number(failRow?.cnt ?? 0) >= 10) {
      response.setHeader('Retry-After', '900');
      throw new HttpException('Too many failed sign-in attempts. Please wait 15 minutes and try again.', 429);
    }
    const valid = await verify(user?.password ?? await this.dummyPassword, data.password);
    if (!valid || !user?.active) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "action", "target") VALUES ($1, 'LOGIN_FAILED', $2)`,
        [randomUUID(), target]
      );
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!isStudentOnly(user.roles) && user.totpEnabled && user.totpSecretEnc) {
      if (!data.totpCode?.trim()) {
        const challengeToken = jwt.sign(
          { purpose: '2fa' },
          process.env.JWT_ACCESS_SECRET!,
          { subject: user.id, issuer: 'nexus-lms', audience: 'nexus-2fa', expiresIn: '5m', algorithm: 'HS256' }
        );
        return {
          requiresTwoFactor: true,
          challengeToken,
          user: { id: user.id, name: user.name, email: user.email }
        };
      }
      const secret = decryptSecret(user.totpSecretEnc);
      if (!verifyTotpCode(secret, data.totpCode)) {
        await this.db.execute(
          `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'LOGIN_2FA_FAILED', $3)`,
          [randomUUID(), user.id, target]
        );
        throw new UnauthorizedException('Invalid Google Authenticator code');
      }
    }
    return this.issueLoginSession(response, user);
  }

  @Post('login/2fa')
  async verifyLoginTwoFactor(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    checkOrigin(request);
    const data = input(z.object({
      challengeToken: z.string().min(10).max(2048),
      code: z.string().trim().min(6).max(12)
    }).strict(), body);
    let userId: string;
    try {
      const payload = jwt.verify(data.challengeToken, process.env.JWT_ACCESS_SECRET!, {
        issuer: 'nexus-lms',
        audience: 'nexus-2fa',
        algorithms: ['HS256']
      }) as jwt.JwtPayload;
      if (typeof payload.sub !== 'string' || payload.purpose !== '2fa') throw new UnauthorizedException();
      userId = payload.sub;
    } catch {
      throw new UnauthorizedException('2FA challenge expired. Please sign in again.');
    }

    const user = await this.db.queryOne<{
      id: string; name: string; email: string; roles: Role[] | string;
      active: boolean; departmentId: string | null; totpEnabled: boolean; totpSecretEnc: string | null;
    }>(
      `SELECT "id", "name", "email", "roles"::text[] AS "roles", "active", "departmentId",
              COALESCE("totp_enabled", FALSE) AS "totpEnabled", "totp_secret_enc" AS "totpSecretEnc"
       FROM "User" WHERE "id" = $1 LIMIT 1`,
      [userId]
    );
    if (!user || !user.active || isStudentOnly(user.roles) || !user.totpEnabled || !user.totpSecretEnc) {
      throw new UnauthorizedException('Invalid 2FA state');
    }
    const secret = decryptSecret(user.totpSecretEnc);
    if (!verifyTotpCode(secret, data.code)) {
      await this.db.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'LOGIN_2FA_FAILED', $3)`,
        [randomUUID(), user.id, digest(user.email.toLowerCase())]
      );
      throw new UnauthorizedException('Invalid Google Authenticator verification code');
    }
    return this.issueLoginSession(response, user);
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
      totpEnabled: boolean;
    }>(
      `SELECT u."pin", u."mobile", d."name" AS "deptName",
              s."name" AS "secName", s."semester" AS "secSemester", b."name" AS "branchName",
              COALESCE(u."totp_enabled", FALSE) AS "totpEnabled"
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
      pinDetails: row.pin ? parseStudentPin(row.pin) : null,
      mobile: row.mobile,
      totpEnabled: isStudentOnly(userFrom(req).roles) ? false : row.totpEnabled,
      department: row.deptName ? { name: row.deptName } : null,
      section: row.secName ? { name: row.secName, semester: row.secSemester!, branch: { name: row.branchName! } } : null
    };
  }

  @Post('student-contact')
  @UseGuards(AuthGuard)
  async studentContact(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (actor.roles.includes('STUDENT')) {
      throw new ForbiddenException('Student mobile number is locked and can only be updated by Administration');
    }
    const { mobile } = input(z.object({ mobile: mobileInputSchema }).strict(), body);
    const current = await this.db.queryOne<{ name: string; email: string; pin: string | null; employeeId: string | null }>(
      `SELECT "name", "email", "pin", "employeeId" FROM "User" WHERE "id" = $1`,
      [actor.id]
    );
    const encryptedProfile = current
      ? encryptUserProfilePayload({ ...current, mobile, roles: actor.roles })
      : null;
    const result = await this.db.queryOne<{ mobile: string | null }>(
      `UPDATE "User" SET "mobile" = $1, "encrypted_profile" = COALESCE($3, "encrypted_profile") WHERE "id" = $2 RETURNING "mobile"`,
      [mobile, actor.id, encryptedProfile]
    );
    if (current?.email && this.mailer.isConfigured()) {
      void this.mailer.sendAccountUpdatedEmail({
        to: current.email,
        name: current.name,
        heading: 'Contact Information Updated',
        summary: 'Your mobile number on NEXUS LMS has been updated.',
        changes: [{ label: 'Mobile Number', value: mobile || 'Removed' }],
        websiteUrl: defaultWebsiteUrl()
      }).catch(() => undefined);
    }
    return result;
  }

  @Post('profile')
  @UseGuards(AuthGuard)
  async profile(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const check = await this.db.queryOne<{
      id: string; email: string; password: string; roles: Role[] | string; mobile: string | null; employeeId: string | null; pin: string | null;
    }>(
      `SELECT "id", "email", "password", "roles"::text[] AS "roles", "mobile", "employeeId", "pin" FROM "User" WHERE "id" = $1`,
      [actor.id]
    );
    if (!check) throw new UnauthorizedException();
    if (actor.roles.includes('STUDENT') || parseRoles(check.roles).includes('STUDENT')) {
      throw new HttpException('Institutional profile corrections require authorized staff', 403);
    }
    const data = input(z.object({
      name: lettersOnlyNameSchema,
      email: z.string().trim().email().max(254).toLowerCase(),
      mobile: mobileInputSchema,
      currentPassword: z.string().max(256)
    }).strict(), body);
    if (!await verify(check.password, data.currentPassword)) throw new UnauthorizedException('Current password is incorrect');
    const nextMobile = data.mobile !== undefined ? data.mobile : check.mobile;
    const encryptedProfile = encryptUserProfilePayload({
      name: data.name,
      email: data.email,
      mobile: nextMobile,
      pin: check.pin,
      employeeId: check.employeeId,
      roles: parseRoles(check.roles)
    });
    const updated = await this.db.queryOne<{
      id: string; name: string; email: string; mobile: string | null; roles: Role[] | string; departmentId: string | null;
    }>(
      `UPDATE "User" SET "name" = $1, "email" = $2, "mobile" = $3, "encrypted_profile" = $4
       WHERE "id" = $5 AND "password" = $6
       RETURNING "id", "name", "email", "mobile", "roles"::text[] AS "roles", "departmentId"`,
      [data.name, data.email, nextMobile, encryptedProfile, actor.id, check.password]
    );
    invalidateSessionCache({ userId: actor.id });
    if (updated && this.mailer.isConfigured()) {
      const changes: Array<{ label: string; value: string }> = [
        { label: 'Full Name', value: updated.name },
        { label: 'Email ID', value: updated.email }
      ];
      if (data.mobile !== undefined) changes.push({ label: 'Mobile Number', value: nextMobile || 'Removed' });
      void this.mailer.sendAccountUpdatedEmail({
        to: updated.email,
        name: updated.name,
        heading: 'Profile Information Updated',
        summary: 'Your NEXUS LMS profile details were updated successfully.',
        changes,
        websiteUrl: defaultWebsiteUrl()
      }).catch(() => undefined);
      if (check.email && check.email.toLowerCase() !== updated.email.toLowerCase()) {
        void this.mailer.sendAccountUpdatedEmail({
          to: check.email,
          name: updated.name,
          heading: 'Email Address Changed',
          summary: `Your NEXUS LMS login email was changed to ${updated.email}.`,
          changes: [{ label: 'New Email ID', value: updated.email }],
          websiteUrl: defaultWebsiteUrl()
        }).catch(() => undefined);
      }
    }
    return updated ? { ...updated, roles: parseRoles(updated.roles) } : null;
  }

  @Get('2fa/status')
  @UseGuards(AuthGuard)
  async twoFactorStatus(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    const row = await this.db.queryOne<{
      totpEnabled: boolean; totpVerifiedAt: Date | null; mobile: string | null; employeeId: string | null; pin: string | null;
    }>(
      `SELECT COALESCE("totp_enabled", FALSE) AS "totpEnabled", "totp_verified_at" AS "totpVerifiedAt",
              "mobile", "employeeId", "pin"
       FROM "User" WHERE "id" = $1 LIMIT 1`,
      [actor.id]
    );
    return {
      enabled: isStudentOnly(actor.roles) ? false : Boolean(row?.totpEnabled),
      verifiedAt: isStudentOnly(actor.roles) ? null : (row?.totpVerifiedAt ?? null),
      available: !isStudentOnly(actor.roles),
      mobile: row?.mobile ?? null,
      employeeId: row?.employeeId ?? null,
      pin: row?.pin ?? null
    };
  }

  @Post('2fa/setup')
  @UseGuards(AuthGuard)
  async setupTwoFactor(@Req() req: AuthRequest) {
    const actor = userFrom(req);
    if (isStudentOnly(actor.roles)) {
      throw new ForbiddenException('Google Authenticator 2FA is not enabled for student accounts');
    }
    const secret = generateBase32Secret(20);
    const encrypted = encryptSecret(secret);
    await this.db.execute(
      `UPDATE "User" SET "totp_secret_enc" = $1, "totp_enabled" = FALSE, "totp_verified_at" = NULL WHERE "id" = $2`,
      [encrypted, actor.id]
    );
    const otpauthUri = buildOtpAuthUri(actor.email, secret, 'NEXUS LMS');
    const qr = await generateTotpQr(otpauthUri);
    return { secret, otpauthUri, qrDataUrl: qr.qrDataUrl, qrSvg: qr.qrSvg, enabled: false };
  }

  @Post('2fa/verify')
  @UseGuards(AuthGuard)
  async verifyAndEnableTwoFactor(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (isStudentOnly(actor.roles)) {
      throw new ForbiddenException('Google Authenticator 2FA is not enabled for student accounts');
    }
    const { code } = input(z.object({ code: z.string().trim().min(6).max(12) }).strict(), body);
    const user = await this.db.queryOne<{ totpSecretEnc: string | null }>(
      `SELECT "totp_secret_enc" AS "totpSecretEnc" FROM "User" WHERE "id" = $1 LIMIT 1`,
      [actor.id]
    );
    if (!user?.totpSecretEnc) {
      throw new HttpException('Start Google Authenticator setup first to generate a QR secret', 400);
    }
    const secret = decryptSecret(user.totpSecretEnc);
    if (!verifyTotpCode(secret, code)) {
      throw new UnauthorizedException('Invalid 6-digit verification code from Google Authenticator');
    }
    const updated = await this.db.queryOne<{ totpVerifiedAt: Date }>(
      `UPDATE "User" SET "totp_enabled" = TRUE, "totp_verified_at" = NOW() WHERE "id" = $1 RETURNING "totp_verified_at" AS "totpVerifiedAt"`,
      [actor.id]
    );
    await this.db.execute(
      `INSERT INTO "Audit" ("id", "actorId", "action") VALUES ($1, $2, 'ENABLE_2FA')`,
      [randomUUID(), actor.id]
    );
    return { enabled: true, verifiedAt: updated?.totpVerifiedAt ?? new Date() };
  }

  @Post('2fa/verify-code')
  @UseGuards(AuthGuard)
  async checkTwoFactorCode(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (isStudentOnly(actor.roles)) {
      throw new ForbiddenException('Google Authenticator 2FA is not enabled for student accounts');
    }
    const { code } = input(z.object({ code: z.string().trim().min(6).max(12) }).strict(), body);
    const user = await this.db.queryOne<{ totpEnabled: boolean; totpSecretEnc: string | null }>(
      `SELECT COALESCE("totp_enabled", FALSE) AS "totpEnabled", "totp_secret_enc" AS "totpSecretEnc"
       FROM "User" WHERE "id" = $1 LIMIT 1`,
      [actor.id]
    );
    if (!user?.totpEnabled || !user.totpSecretEnc) {
      return { valid: false, enabled: false };
    }
    const valid = verifyTotpCode(decryptSecret(user.totpSecretEnc), code);
    return { valid, enabled: true };
  }

  @Post('2fa/disable')
  @UseGuards(AuthGuard)
  async disableTwoFactor(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    const data = input(z.object({
      currentPassword: z.string().min(1).max(256),
      code: z.string().trim().max(12).optional()
    }).strict(), body);
    const user = await this.db.queryOne<{ password: string; totpEnabled: boolean; totpSecretEnc: string | null }>(
      `SELECT "password", COALESCE("totp_enabled", FALSE) AS "totpEnabled", "totp_secret_enc" AS "totpSecretEnc"
       FROM "User" WHERE "id" = $1 LIMIT 1`,
      [actor.id]
    );
    if (!user || !(await verify(user.password, data.currentPassword))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    if (user.totpEnabled && user.totpSecretEnc && data.code?.trim()) {
      if (!verifyTotpCode(decryptSecret(user.totpSecretEnc), data.code)) {
        throw new UnauthorizedException('Invalid Google Authenticator code');
      }
    }
    await this.db.execute(
      `UPDATE "User" SET "totp_enabled" = FALSE, "totp_secret_enc" = NULL, "totp_verified_at" = NULL WHERE "id" = $1`,
      [actor.id]
    );
    await this.db.execute(
      `INSERT INTO "Audit" ("id", "actorId", "action") VALUES ($1, $2, 'DISABLE_2FA')`,
      [randomUUID(), actor.id]
    );
    return { enabled: false };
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
    if (this.mailer.isConfigured()) {
      void this.mailer.sendAccountUpdatedEmail({
        to: actor.email,
        name: actor.name,
        heading: 'Password Changed',
        summary: 'Your NEXUS LMS password was changed successfully. All previous sessions have been signed out for your security.',
        changes: [{ label: 'Updated At', value: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) }],
        websiteUrl: defaultWebsiteUrl()
      }).catch(() => undefined);
    }
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() request: AuthRequest) {
    return userFrom(request);
  }

  @Post('forgot-password')
  async forgotPassword(@Body() body: unknown, @Req() request: Request) {
    checkOrigin(request);
    const data = input(z.object({ identifier: z.string().trim().min(1).max(254) }), body);
    const identity = data.identifier.toLowerCase();
    const user = await this.db.queryOne<{
      id: string; name: string; email: string; active: boolean; sentAt: Date | null;
    }>(
      `SELECT "id", "name", "email", "active", "password_reset_otp_sent_at" AS "sentAt"
       FROM "User"
       WHERE LOWER("email") = $1
          OR LOWER(COALESCE("pin", '')) = $1
          OR LOWER(COALESCE("employeeId", '')) = $1
       LIMIT 1`,
      [identity]
    );
    if (!user || !user.active) {
      return { ok: true, message: 'If an account matches, a 4-digit OTP has been sent to the registered email.' };
    }
    if (!this.mailer.isConfigured()) {
      throw new ForbiddenException('Email service is not configured yet. Please contact your department HOD.');
    }
    if (user.sentAt && Date.now() - new Date(user.sentAt).getTime() < 60_000) {
      throw new HttpException('Please wait 60 seconds before requesting another OTP.', 429);
    }
    const otp = String(randomInt(1000, 10000));
    const otpHash = digest(`pw-reset:${user.id}:${otp}`);
    await this.db.execute(
      `UPDATE "User"
       SET "password_reset_otp_hash" = $2,
           "password_reset_otp_expires_at" = NOW() + interval '10 minutes',
           "password_reset_otp_attempts" = 0,
           "password_reset_otp_sent_at" = NOW()
       WHERE "id" = $1`,
      [user.id, otpHash]
    );
    const mail = await this.mailer.sendPasswordResetOtpEmail({
      to: user.email,
      name: user.name,
      otp,
      websiteUrl: defaultWebsiteUrl()
    });
    if (!mail.sent) {
      throw new ForbiddenException(mail.error || 'Failed to send OTP email. Please try again.');
    }
    const at = user.email.indexOf('@');
    const maskedEmail = at > 1 ? `${user.email.slice(0, Math.min(2, at))}***${user.email.slice(at)}` : '***';
    return {
      ok: true,
      maskedEmail,
      message: `A 4-digit OTP has been sent to ${maskedEmail}.`
    };
  }

  @Post('forgot-password/verify')
  async verifyForgotPasswordOtp(@Body() body: unknown, @Req() request: Request) {
    checkOrigin(request);
    const data = input(z.object({
      identifier: z.string().trim().min(1).max(254),
      otp: z.string().trim().regex(/^\d{4}$/, 'Enter the 4-digit OTP')
    }), body);
    const identity = data.identifier.toLowerCase();
    const user = await this.db.queryOne<{
      id: string; email: string; active: boolean;
      otpHash: string | null; expiresAt: Date | null; attempts: number;
    }>(
      `SELECT "id", "email", "active",
              "password_reset_otp_hash" AS "otpHash",
              "password_reset_otp_expires_at" AS "expiresAt",
              "password_reset_otp_attempts" AS "attempts"
       FROM "User"
       WHERE LOWER("email") = $1
          OR LOWER(COALESCE("pin", '')) = $1
          OR LOWER(COALESCE("employeeId", '')) = $1
       LIMIT 1`,
      [identity]
    );
    if (!user || !user.active || !user.otpHash || !user.expiresAt) {
      throw new UnauthorizedException('Invalid or expired OTP. Please request a new code.');
    }
    if (new Date(user.expiresAt).getTime() < Date.now()) {
      throw new UnauthorizedException('OTP has expired. Please request a new 4-digit code.');
    }
    if (user.attempts >= 5) {
      await this.db.execute(
        `UPDATE "User" SET "password_reset_otp_hash" = NULL, "password_reset_otp_expires_at" = NULL WHERE "id" = $1`,
        [user.id]
      );
      throw new UnauthorizedException('Too many invalid OTP attempts. Please request a new code.');
    }
    const expected = Buffer.from(user.otpHash, 'utf8');
    const actual = Buffer.from(digest(`pw-reset:${user.id}:${data.otp}`), 'utf8');
    const matches = expected.length === actual.length && timingSafeEqual(expected, actual);
    if (!matches) {
      await this.db.execute(
        `UPDATE "User" SET "password_reset_otp_attempts" = "password_reset_otp_attempts" + 1 WHERE "id" = $1`,
        [user.id]
      );
      throw new UnauthorizedException('Incorrect 4-digit OTP. Please try again.');
    }
    const resetToken = jwt.sign(
      { sub: user.id, purpose: 'pw_reset' },
      process.env.JWT_ACCESS_SECRET!,
      { issuer: 'nexus-lms', audience: 'nexus-pw-reset', expiresIn: '10m', algorithm: 'HS256' }
    );
    return { ok: true, resetToken };
  }

  @Post('forgot-password/reset')
  async resetForgotPassword(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(request);
    const data = input(z.object({
      resetToken: z.string().trim().min(16).max(2048),
      newPassword: z.string().min(8).max(256)
    }), body);
    let userId: string;
    try {
      const verified = jwt.verify(data.resetToken, process.env.JWT_ACCESS_SECRET!, {
        issuer: 'nexus-lms',
        audience: 'nexus-pw-reset',
        algorithms: ['HS256']
      });
      if (typeof verified === 'string' || verified.purpose !== 'pw_reset' || !verified.sub) {
        throw new Error('Invalid token');
      }
      userId = verified.sub;
    } catch {
      throw new UnauthorizedException('Reset session expired. Please request a new OTP.');
    }
    const newHash = await hash(data.newPassword);
    await this.db.transaction(async tx => {
      await tx.execute(
        `UPDATE "User"
         SET "password" = $2,
             "password_reset_otp_hash" = NULL,
             "password_reset_otp_expires_at" = NULL,
             "password_reset_otp_attempts" = 0
         WHERE "id" = $1`,
        [userId, newHash]
      );
      await tx.execute(`DELETE FROM "Session" WHERE "userId" = $1`, [userId]);
      await tx.execute(
        `INSERT INTO "Audit" ("id", "actorId", "action", "target") VALUES ($1, $2, 'PASSWORD_RESET_OTP', $3)`,
        [randomUUID(), userId, userId]
      );
    });
    invalidateSessionCache({ userId });
    res.clearCookie(refreshCookie, cookieOptions());
    if (this.mailer.isConfigured()) {
      const targetUser = await this.db.queryOne<{ name: string; email: string }>(
        `SELECT "name", "email" FROM "User" WHERE "id" = $1`,
        [userId]
      );
      if (targetUser?.email) {
        void this.mailer.sendAccountUpdatedEmail({
          to: targetUser.email,
          name: targetUser.name,
          heading: 'Password Reset Successful',
          summary: 'Your NEXUS LMS password was reset using your 4-digit OTP. All previous sessions have been signed out for your security.',
          changes: [{ label: 'Reset At', value: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) }],
          websiteUrl: defaultWebsiteUrl()
        }).catch(() => undefined);
      }
    }
    return { ok: true, message: 'Password reset successfully. You can now sign in.' };
  }

  @Get('verify-email')
  async verifyEmailGet(@Query('token') rawToken?: string) {
    return this.confirmEmailVerification(rawToken || '');
  }

  @Post('verify-email')
  async verifyEmailPost(@Body() body: unknown) {
    const data = input(z.object({ token: z.string().trim().min(16).max(256) }), body);
    return this.confirmEmailVerification(data.token);
  }

  private async confirmEmailVerification(rawToken: string) {
    const cleanToken = rawToken.trim();
    if (!cleanToken || cleanToken.length < 16) {
      throw new ForbiddenException('Invalid or missing verification token');
    }
    const row = await this.db.queryOne<{
      id: string; name: string; email: string; pin: string | null; emailVerified: boolean; expiresAt: string | null;
    }>(
      `SELECT "id", "name", "email", "pin",
              "email_verified" AS "emailVerified",
              "email_verify_expires_at" AS "expiresAt"
       FROM "User"
       WHERE "email_verify_token" = $1
       LIMIT 1`,
      [cleanToken]
    );
    if (!row) {
      throw new ForbiddenException('This verification link is invalid or has already been used.');
    }
    if (row.expiresAt && new Date(row.expiresAt).getTime() < Date.now()) {
      throw new ForbiddenException('This verification link has expired. Please sign in and request a new one.');
    }
    await this.db.execute(
      `UPDATE "User"
       SET "email_verified" = TRUE,
           "email_verified_at" = NOW(),
           "email_verify_token" = NULL,
           "email_verify_expires_at" = NULL
       WHERE "id" = $1`,
      [row.id]
    );
    return { verified: true, name: row.name, email: row.email, pin: row.pin, websiteUrl: defaultWebsiteUrl() };
  }

  @Post('resend-verification')
  @UseGuards(AuthGuard)
  async resendVerification(@Req() request: AuthRequest) {
    const actor = userFrom(request);
    const user = await this.db.queryOne<{ id: string; name: string; email: string; pin: string | null; employeeId: string | null; emailVerified: boolean }>(
      `SELECT "id", "name", "email", "pin", "employeeId", "email_verified" AS "emailVerified" FROM "User" WHERE "id" = $1`,
      [actor.id]
    );
    if (!user) throw new UnauthorizedException();
    if (user.emailVerified) return { sent: false, alreadyVerified: true };
    if (!this.mailer.isConfigured()) {
      throw new ForbiddenException('SMTP server is not configured yet. Please contact your administrator.');
    }
    const verifyToken = randomBytes(32).toString('hex');
    await this.db.execute(
      `UPDATE "User"
       SET "email_verify_token" = $2,
           "email_verify_expires_at" = NOW() + interval '7 days'
       WHERE "id" = $1`,
      [user.id, verifyToken]
    );
    const websiteUrl = defaultWebsiteUrl();
    const mail = await this.mailer.sendVerificationEmail({
      to: user.email,
      name: user.name,
      pin: user.pin,
      employeeId: user.employeeId,
      websiteUrl,
      verifyUrl: `${websiteUrl}/verify-email?token=${encodeURIComponent(verifyToken)}`
    });
    if (!mail.sent) throw new ForbiddenException(mail.error || 'Failed to send verification email');
    return { sent: true, to: user.email };
  }

  @Get('notification-token')
  @UseGuards(AuthGuard)
  notificationToken(@Req() request: AuthRequest) {
    const actor = userFrom(request);
    return { token: createNotificationPollToken(actor.id, request.sessionId!), userId: actor.id };
  }
}
