import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException,
  Get, HttpException, Inject, Injectable, Module, NotFoundException, Param, Patch,
  Post, Query, Req, Res, ServiceUnavailableException, UnauthorizedException, UseGuards
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { cpus, freemem, loadavg, totalmem } from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import jwt from 'jsonwebtoken';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticateStreamRequest, AuthGuard, AuthRequest, createStreamTicket } from './auth';
import { canCreate, courseAccess, Db, has, identifier, input, isPermittedOrigin, userFrom } from './core';
import type { Actor } from './core';
import { decryptSecret, encryptSecret } from './security';

export { decryptSecret, encryptSecret };

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_DRIVE_API = 'https://www.googleapis.com/drive/v3';
const GOOGLE_DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file openid email profile';
const GOOGLE_DRIVE_FULL_READ_SCOPE = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly openid email profile';
const DEFAULT_QUOTA_BYTES = 15 * 1024 * 1024 * 1024; // 15 GB
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska']);
const VIDEO_FILE_EXTENSIONS = /\.(mp4|m4v|webm|mov|mkv)$/i;

type DriveFileMetadata = {
  id: string;
  name?: string;
  size?: string;
  mimeType?: string;
  trashed?: boolean;
  parents?: string[];
  videoMediaMetadata?: { durationMillis?: string };
};

function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function extractDriveFileId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{3,160}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    const idParam = url.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{3,160}$/.test(idParam)) return idParam;
    const match = url.pathname.match(/\/(?:file\/d|folders|d)\/([a-zA-Z0-9_-]{3,160})/);
    if (match?.[1]) return match[1];
  } catch {}
  return null;
}
const CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB Node relay chunks (safe for 1 GB VPS RAM)
const DIRECT_CHUNK_SIZE_BYTES = 128 * 1024 * 1024; // 128 MB aligned to 256 KB for full-line-speed direct streaming
const METADATA_CACHE_TTL_MS = 120_000;
const METADATA_CACHE_MAX = 500;
const MAX_CONCURRENT_STREAMS = Math.max(1, Number(process.env.GOOGLE_DRIVE_MAX_CONCURRENT_STREAMS ?? 120));
const DEFAULT_STREAM_RANGE_BYTES = Math.max(512 * 1024, Number(process.env.STREAM_RANGE_WINDOW_BYTES ?? 4 * 1024 * 1024));
const HIGH_LOAD_STREAM_RANGE_BYTES = Math.max(256 * 1024, Number(process.env.STREAM_HIGH_LOAD_RANGE_BYTES ?? 2 * 1024 * 1024));
const DEFAULT_MAX_UPLOAD_MB = 6144; // 6 GiB
const maxUploadBytes = () => Number(process.env.MAX_VIDEO_UPLOAD_MB ?? DEFAULT_MAX_UPLOAD_MB) * 1024 * 1024;

function resolveBrowserOrigin(req: AuthRequest): string | undefined {
  const candidates: string[] = [];
  if (typeof req.headers.origin === 'string') candidates.push(req.headers.origin);
  if (typeof req.headers.referer === 'string') {
    try {
      candidates.push(new URL(req.headers.referer).origin);
    } catch {}
  }
  const xfHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'].split(',')[0].trim() : '';
  const xfProto = typeof req.headers['x-forwarded-proto'] === 'string' ? req.headers['x-forwarded-proto'].split(',')[0].trim() : 'https';
  if (xfHost) candidates.push(`${xfProto}://${xfHost}`);
  for (const c of candidates) {
    if (c && isPermittedOrigin(c, req.headers)) return c;
  }
  return undefined;
}

type StorageAccountRow = {
  id: string;
  provider: string;
  googleAccountId: string | null;
  email: string | null;
  encryptedRefreshToken: string;
  totalStorage: string;
  usedStorage: string;
  rootFolderId: string | null;
  connectionStatus: string;
  lastError: string | null;
  lastCheckedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type VideoAssetRow = {
  id: string;
  storageAccountId: string;
  courseId: string;
  subjectId: string | null;
  lessonId: string;
  googleDriveFileId: string | null;
  googleDriveFolderId: string | null;
  title: string;
  description: string | null;
  fileName: string;
  fileSize: string;
  mimeType: string;
  duration: number | null;
  uploadStatus: string;
  publicationStatus: string;
  uploadedBy: string;
  createdAt: Date;
  updatedAt: Date;
};

type UploadSessionRow = {
  id: string;
  videoId: string;
  uploadedBytes: string;
  totalBytes: string;
  encryptedSessionReference: string;
  status: string;
  retryCount: number;
  lastError: string | null;
};

function sanitizeSegment(value: string | null | undefined, fallback: string): string {
  const cleaned = (value ?? '').replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
  return cleaned || fallback;
}

function warningLevelForPercent(pct: number): 'none' | '80' | '90' | '95' {
  if (pct >= 95) return '95';
  if (pct >= 90) return '90';
  if (pct >= 80) return '80';
  return 'none';
}

function oauthConfig(requestOrigin?: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const configuredRedirect = process.env.GOOGLE_REDIRECT_URI?.trim();
  const fallbackOrigin = requestOrigin || process.env.FRONTEND_URL?.trim();
  const staleLegacyRedirect = Boolean(configuredRedirect && /^https:\/\/lms\.gietpoly\.in\b/i.test(configuredRedirect));
  const redirectUri = (!staleLegacyRedirect && configuredRedirect)
    || (fallbackOrigin ? `${fallbackOrigin.replace(/\/+$/, '')}/auth/callback` : 'http://localhost:3000/auth/callback');
  if (!clientId || !clientSecret) {
    throw new ServiceUnavailableException('Google Drive OAuth credentials are not configured on the server.');
  }
  return { clientId, clientSecret, redirectUri };
}

function stateSecret() {
  return process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || process.env.JWT_ACCESS_SECRET || 'nexus-drive-state';
}

function safeReturnOrigin(rawOrigin: string | undefined, referer: string | undefined): string | undefined {
  const candidates = [rawOrigin, referer];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (/^https?:$/i.test(parsed.protocol) && isPermittedOrigin(parsed.origin) && (parsed.port || parsed.protocol === 'https:')) {
        return parsed.origin;
      }
    } catch {}
  }
  return undefined;
}

@Injectable()
export class GoogleDriveService {
  private readonly accessTokenCache = new Map<string, { token: string; expiresAtMs: number }>();
  private readonly refreshInFlight = new Map<string, Promise<string>>();
  private readonly fileMetaCache = new Map<string, { data: DriveFileMetadata; expiresAtMs: number }>();
  private activeAccountCache: { row: StorageAccountRow; expiresAtMs: number } | undefined;
  private activePlaybackSessions = 0;
  private peakPlaybackSessions = 0;
  private totalStreamedBytes = 0;
  private totalStreamRequests = 0;
  private failedStreamRequests = 0;
  private googleApiErrors = 0;
  private startupSampleCount = 0;
  private startupTotalMs = 0;

  constructor(@Inject(Db) private readonly db: Db) {}

  invalidateAccountCache() {
    this.activeAccountCache = undefined;
  }

  private pruneMetadataCache() {
    if (this.fileMetaCache.size < METADATA_CACHE_MAX) return;
    const now = Date.now();
    for (const [k, v] of this.fileMetaCache.entries()) {
      if (v.expiresAtMs <= now) this.fileMetaCache.delete(k);
    }
    while (this.fileMetaCache.size >= METADATA_CACHE_MAX) {
      const oldest = this.fileMetaCache.keys().next().value;
      if (oldest === undefined) break;
      this.fileMetaCache.delete(oldest);
    }
  }

  warmActiveToken() {
    void this.getActiveAccount(true).then(acc => this.getAccessToken(acc)).catch(() => {});
  }

  getRuntimeMetrics() {
    return {
      activePlaybackSessions: this.activePlaybackSessions,
      peakPlaybackSessions: this.peakPlaybackSessions,
      maxConcurrentStreams: MAX_CONCURRENT_STREAMS,
      totalStreamedBytes: this.totalStreamedBytes,
      totalStreamRequests: this.totalStreamRequests,
      failedStreamRequests: this.failedStreamRequests,
      googleApiErrors: this.googleApiErrors,
      metadataCacheSize: this.fileMetaCache.size,
      avgStreamStartupMs: this.startupSampleCount > 0 ? Math.round(this.startupTotalMs / this.startupSampleCount) : null
    };
  }

  private async recordAccountError(accountId: string, status: 'RECONNECT_REQUIRED' | 'ERROR', message: string) {
    this.googleApiErrors += 1;
    this.invalidateAccountCache();
    await this.db.execute(
      `UPDATE "storage_accounts" SET "connection_status" = $2, "last_error" = $3, "last_checked_at" = NOW(), "updated_at" = NOW() WHERE "id" = $1`,
      [accountId, status, message.slice(0, 400)]
    );
  }

  createAuthUrl(actorId: string, returnOrigin?: string, fullDriveAccess = false): string {
    const { clientId, redirectUri } = oauthConfig(returnOrigin);
    const state = jwt.sign(
      { sub: actorId, nonce: randomUUID(), redirectUri, ...(returnOrigin ? { returnOrigin } : {}) },
      stateSecret(),
      { expiresIn: '10m', issuer: 'nexus-drive' }
    );
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: fullDriveAccess ? GOOGLE_DRIVE_FULL_READ_SCOPE : GOOGLE_DRIVE_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state
    });
    return `${GOOGLE_AUTH_URL}?${params.toString()}`;
  }

  extractReturnOrigin(state?: string): string | undefined {
    if (!state) return undefined;
    try {
      const verified = jwt.verify(state, stateSecret(), { issuer: 'nexus-drive' });
      if (typeof verified !== 'string' && typeof verified.returnOrigin === 'string') {
        return safeReturnOrigin(verified.returnOrigin, undefined);
      }
    } catch {}
    return undefined;
  }

  async handleOAuthCallback(code: string, state: string): Promise<{ email: string | null; returnOrigin?: string }> {
    let decoded: jwt.JwtPayload;
    try {
      const verified = jwt.verify(state, stateSecret(), { issuer: 'nexus-drive' });
      if (typeof verified === 'string' || !verified.sub) throw new Error('Invalid state');
      decoded = verified;
    } catch {
      throw new UnauthorizedException('Invalid or expired OAuth state parameter.');
    }
    const returnOrigin = typeof decoded.returnOrigin === 'string' ? safeReturnOrigin(decoded.returnOrigin, undefined) : undefined;
    const stateRedirect = typeof decoded.redirectUri === 'string' && /^https?:\/\/[^/]+\/auth\/callback$/i.test(decoded.redirectUri) ? decoded.redirectUri : undefined;

    const { clientId, clientSecret, redirectUri: defaultRedirectUri } = oauthConfig(returnOrigin);
    const redirectUri = stateRedirect || defaultRedirectUri;
    const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      })
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!tokenRes.ok || !tokenJson.access_token) {
      this.googleApiErrors += 1;
      throw new BadRequestException(tokenJson.error_description || tokenJson.error || 'Failed to exchange Google OAuth code');
    }

    const accessToken = tokenJson.access_token;
    const [aboutRes, userRes] = await Promise.all([
      fetch(`${GOOGLE_DRIVE_API}/about?fields=user(emailAddress,permissionId),storageQuota(limit,usage,usageInDrive)`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      }),
      fetch(GOOGLE_USERINFO_URL, {
        headers: { Authorization: `Bearer ${accessToken}` }
      })
    ]);

    const aboutJson = (await aboutRes.json().catch(() => ({}))) as {
      user?: { emailAddress?: string; permissionId?: string };
      storageQuota?: { limit?: string; usage?: string; usageInDrive?: string };
    };
    const userJson = (await userRes.json().catch(() => ({}))) as { id?: string; email?: string };

    const email = aboutJson.user?.emailAddress ?? userJson.email ?? null;
    const googleAccountId = userJson.id ?? aboutJson.user?.permissionId ?? email ?? decoded.sub;
    const totalStorage = Number(aboutJson.storageQuota?.limit ?? DEFAULT_QUOTA_BYTES) || DEFAULT_QUOTA_BYTES;
    const usedStorage = Number(aboutJson.storageQuota?.usage ?? aboutJson.storageQuota?.usageInDrive ?? 0) || 0;

    const existing = await this.db.queryOne<StorageAccountRow>(
      `SELECT "id", "encrypted_refresh_token" AS "encryptedRefreshToken", "root_folder_id" AS "rootFolderId"
       FROM "storage_accounts" WHERE "provider" = 'google_drive'
       ORDER BY "created_at" ASC LIMIT 1`
    );

    let encryptedRefresh = existing?.encryptedRefreshToken || '';
    if (tokenJson.refresh_token) {
      encryptedRefresh = encryptSecret(tokenJson.refresh_token);
    }
    if (!encryptedRefresh) {
      throw new BadRequestException('Google did not return an offline refresh token. Remove app access in Google Account permissions and reconnect with consent.');
    }

    const accountId = existing?.id ?? randomUUID();
    const rootFolderId = await this.ensureSingleFolder(accessToken, 'NEXUS-LMS', 'root', existing?.rootFolderId ?? null);

    await this.db.execute(
      `INSERT INTO "storage_accounts" (
         "id", "provider", "google_account_id", "email", "encrypted_refresh_token",
         "total_storage", "used_storage", "root_folder_id", "connection_status",
         "last_error", "last_checked_at", "updated_at"
       ) VALUES ($1, 'google_drive', $2, $3, $4, $5, $6, $7, 'CONNECTED', NULL, NOW(), NOW())
       ON CONFLICT ("id") DO UPDATE SET
         "google_account_id" = EXCLUDED."google_account_id",
         "email" = EXCLUDED."email",
         "encrypted_refresh_token" = EXCLUDED."encrypted_refresh_token",
         "total_storage" = EXCLUDED."total_storage",
         "used_storage" = EXCLUDED."used_storage",
         "root_folder_id" = EXCLUDED."root_folder_id",
         "connection_status" = 'CONNECTED',
         "last_error" = NULL,
         "last_checked_at" = NOW(),
         "updated_at" = NOW()`,
      [accountId, googleAccountId, email, encryptedRefresh, String(totalStorage), String(usedStorage), rootFolderId]
    );

    await this.db.execute(
      `INSERT INTO "google_drive_folders" ("id", "storage_account_id", "folder_path", "drive_folder_id", "parent_drive_folder_id")
       VALUES ($1, $2, 'NEXUS-LMS', $3, 'root')
       ON CONFLICT ("storage_account_id", "folder_path") DO UPDATE SET "drive_folder_id" = EXCLUDED."drive_folder_id"`,
      [randomUUID(), accountId, rootFolderId]
    );

    this.accessTokenCache.set(accountId, {
      token: accessToken,
      expiresAtMs: Date.now() + Math.max(60, (tokenJson.expires_in ?? 3600) - 60) * 1000
    });
    this.invalidateAccountCache();

    return { email, returnOrigin };
  }

  async getActiveAccount(requireConnected = true): Promise<StorageAccountRow> {
    if (this.activeAccountCache && Date.now() < this.activeAccountCache.expiresAtMs) {
      const cached = this.activeAccountCache.row;
      if (!requireConnected || (cached.connectionStatus === 'CONNECTED' && Boolean(cached.encryptedRefreshToken))) {
        return cached;
      }
    }
    const row = await this.db.queryOne<StorageAccountRow>(
      `SELECT "id", "provider", "google_account_id" AS "googleAccountId", "email",
              "encrypted_refresh_token" AS "encryptedRefreshToken",
              "total_storage"::text AS "totalStorage", "used_storage"::text AS "usedStorage",
              "root_folder_id" AS "rootFolderId", "connection_status" AS "connectionStatus",
              "last_error" AS "lastError", "last_checked_at" AS "lastCheckedAt",
              "created_at" AS "createdAt", "updated_at" AS "updatedAt"
       FROM "storage_accounts"
       WHERE "provider" = 'google_drive'
       ORDER BY CASE WHEN "connection_status" = 'CONNECTED' THEN 0 ELSE 1 END, "created_at" ASC
       LIMIT 1`
    );
    if (!row) {
      throw new ServiceUnavailableException('Google Drive storage is not connected. Ask an administrator to connect Google Drive.');
    }
    this.activeAccountCache = { row, expiresAtMs: Date.now() + 60_000 };
    if (requireConnected && (row.connectionStatus !== 'CONNECTED' || !row.encryptedRefreshToken)) {
      throw new ServiceUnavailableException(
        row.connectionStatus === 'RECONNECT_REQUIRED'
          ? 'Google Drive authorization expired (OAuth testing mode). Administrator must reconnect Google Drive.'
          : 'Google Drive storage is disconnected. Administrator must connect Google Drive.'
      );
    }
    return row;
  }

  async getAccessToken(account: StorageAccountRow, forceRefresh = false): Promise<string> {
    const cached = this.accessTokenCache.get(account.id);
    if (!forceRefresh && cached && Date.now() < cached.expiresAtMs) return cached.token;

    const existingPromise = this.refreshInFlight.get(account.id);
    if (existingPromise) return existingPromise;

    const promise = (async () => {
      try {
        const refreshToken = decryptSecret(account.encryptedRefreshToken);
        const { clientId, clientSecret } = oauthConfig();
        const res = await fetch(GOOGLE_TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: 'refresh_token'
          })
        });
        const body = (await res.json().catch(() => ({}))) as {
          access_token?: string;
          expires_in?: number;
          error?: string;
          error_description?: string;
        };
        if (!res.ok || !body.access_token) {
          const isRevoked = body.error === 'invalid_grant' || res.status === 400 || res.status === 401;
          await this.recordAccountError(
            account.id,
            isRevoked ? 'RECONNECT_REQUIRED' : 'ERROR',
            body.error_description || body.error || `Token refresh failed (${res.status})`
          );
          throw new UnauthorizedException('Google Drive authorization expired or revoked. Administrator must reconnect.');
        }
        const expiresAtMs = Date.now() + Math.max(60, (body.expires_in ?? 3600) - 60) * 1000;
        this.accessTokenCache.set(account.id, { token: body.access_token, expiresAtMs });
        return body.access_token;
      } finally {
        this.refreshInFlight.delete(account.id);
      }
    })();

    this.refreshInFlight.set(account.id, promise);
    return promise;
  }

  async driveFetch(
    account: StorageAccountRow,
    url: string,
    init: RequestInit & { signal?: AbortSignal } = {},
    maxAttempts = 5
  ): Promise<globalThis.Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const accessToken = await this.getAccessToken(account, attempt > 0);
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${accessToken}`);
      try {
        const response = await fetch(url, { ...init, headers });
        if (response.status === 401 && attempt === 0) {
          this.accessTokenCache.delete(account.id);
          this.invalidateAccountCache();
          continue;
        }
        if ((response.status === 429 || response.status >= 500) && attempt < maxAttempts - 1) {
          this.googleApiErrors += 1;
          const retryHeader = Number(response.headers.get('retry-after') ?? '');
          const retryHeaderMs = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader * 1000 : 0;
          const jitter = Math.floor(Math.random() * 350);
          const delayMs = Math.min(8000, Math.max(retryHeaderMs, 400 * 2 ** attempt) + jitter);
          await new Promise(resolve => setTimeout(resolve, delayMs));
          continue;
        }
        if (!response.ok && response.status !== 308) {
          this.googleApiErrors += 1;
        }
        return response;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') throw err;
        lastError = err;
        this.googleApiErrors += 1;
        if (attempt < maxAttempts - 1) {
          const delayMs = 300 * 2 ** attempt + Math.floor(Math.random() * 200);
          await new Promise(resolve => setTimeout(resolve, delayMs));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new ServiceUnavailableException('Google Drive API request failed');
  }

  async refreshQuota(account: StorageAccountRow): Promise<{ totalStorage: number; usedStorage: number; availableStorage: number; usedPercent: number; warningLevel: 'none' | '80' | '90' | '95' }> {
    const res = await this.driveFetch(
      account,
      `${GOOGLE_DRIVE_API}/about?fields=user(emailAddress),storageQuota(limit,usage,usageInDrive)`
    );
    if (!res.ok) {
      throw new ServiceUnavailableException(`Failed to query Google Drive storage quota (HTTP ${res.status})`);
    }
    const json = (await res.json()) as { storageQuota?: { limit?: string; usage?: string; usageInDrive?: string }; user?: { emailAddress?: string } };
    const total = Number(json.storageQuota?.limit ?? account.totalStorage) || DEFAULT_QUOTA_BYTES;
    const used = Number(json.storageQuota?.usage ?? json.storageQuota?.usageInDrive ?? account.usedStorage) || 0;
    const available = Math.max(0, total - used);
    const usedPercent = total > 0 ? Math.min(100, Math.round((used / total) * 1000) / 10) : 0;
    await this.db.execute(
      `UPDATE "storage_accounts"
       SET "total_storage" = $2, "used_storage" = $3, "email" = COALESCE($4, "email"),
           "connection_status" = 'CONNECTED', "last_error" = NULL, "last_checked_at" = NOW(), "updated_at" = NOW()
       WHERE "id" = $1`,
      [account.id, String(total), String(used), json.user?.emailAddress ?? null]
    );
    return { totalStorage: total, usedStorage: used, availableStorage: available, usedPercent, warningLevel: warningLevelForPercent(usedPercent) };
  }

  async disconnectAccount(): Promise<void> {
    const account = await this.db.queryOne<StorageAccountRow>(
      `SELECT "id", "encrypted_refresh_token" AS "encryptedRefreshToken" FROM "storage_accounts" WHERE "provider" = 'google_drive' ORDER BY "created_at" ASC LIMIT 1`
    );
    if (!account) return;
    if (account.encryptedRefreshToken) {
      try {
        const refreshToken = decryptSecret(account.encryptedRefreshToken);
        await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(refreshToken)}`, { method: 'POST' });
      } catch {}
    }
    this.accessTokenCache.delete(account.id);
    this.invalidateAccountCache();
    await this.db.execute(
      `UPDATE "storage_accounts" SET "connection_status" = 'DISCONNECTED', "encrypted_refresh_token" = '', "last_error" = NULL, "updated_at" = NOW() WHERE "id" = $1`,
      [account.id]
    );
  }

  private async ensureSingleFolder(accessToken: string, name: string, parentId: string, knownId: string | null = null): Promise<string> {
    if (knownId) {
      const check = await fetch(`${GOOGLE_DRIVE_API}/files/${encodeURIComponent(knownId)}?fields=id,trashed`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (check.ok) {
        const data = (await check.json()) as { id?: string; trashed?: boolean };
        if (data.id && !data.trashed) return data.id;
      }
    }

    const escapedName = name.replace(/'/g, "\\'");
    const q = `name='${escapedName}' and mimeType='application/vnd.google-apps.folder' and '${parentId}' in parents and trashed=false`;
    const search = await fetch(`${GOOGLE_DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (search.ok) {
      const found = (await search.json()) as { files?: { id: string }[] };
      if (found.files?.[0]?.id) return found.files[0].id;
    }

    const create = await fetch(`${GOOGLE_DRIVE_API}/files?fields=id`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId]
      })
    });
    if (!create.ok) {
      this.googleApiErrors += 1;
      throw new ServiceUnavailableException(`Failed to create Google Drive folder "${name}" (HTTP ${create.status})`);
    }
    const created = (await create.json()) as { id: string };
    return created.id;
  }

  async ensureLessonVideoFolder(account: StorageAccountRow, courseId: string): Promise<{ folderId: string; folderPath: string; subjectId: string | null }> {
    return this.ensureCourseFolderPath(account, courseId, 'Videos');
  }

  async ensureCourseFolderPath(account: StorageAccountRow, courseId: string, leafFolder: 'Videos' | 'Notes' = 'Videos'): Promise<{ folderId: string; folderPath: string; subjectId: string | null }> {
    const courseMeta = await this.db.queryOne<{
      courseTitle: string;
      courseCode: string | null;
      courseBranch: string;
      courseSemester: string;
      subjectId: string | null;
      subjectCode: string | null;
      subjectName: string | null;
      branchName: string | null;
      academicYear: string | null;
      sectionSemester: string | null;
    }>(
      `SELECT c."title" AS "courseTitle", c."subjectCode" AS "courseCode", c."branch" AS "courseBranch", c."semester" AS "courseSemester",
              s."id" AS "subjectId", s."code" AS "subjectCode", s."name" AS "subjectName",
              b."name" AS "branchName", ay."label" AS "academicYear", sec."semester" AS "sectionSemester"
       FROM "Course" c
       LEFT JOIN "subjects" s ON s."code" = c."subjectCode"
       LEFT JOIN "AcademicSection" sec ON sec."id" = c."audienceSectionId"
       LEFT JOIN "Branch" b ON b."id" = sec."branchId"
       LEFT JOIN "academic_years" ay ON ay."id" = sec."academic_year_id"
       WHERE c."id" = $1
       LIMIT 1`,
      [courseId]
    );
    if (!courseMeta) throw new NotFoundException('Course not found');

    const branchSeg = sanitizeSegment(courseMeta.branchName ?? courseMeta.courseBranch, 'General');
    const yearSeg = sanitizeSegment(courseMeta.academicYear, 'Current-Academic-Year');
    const semSeg = sanitizeSegment(courseMeta.sectionSemester ?? courseMeta.courseSemester, 'General-Semester');
    const subjSeg = sanitizeSegment(
      courseMeta.subjectCode && courseMeta.subjectName ? `${courseMeta.subjectCode}-${courseMeta.subjectName}` : courseMeta.courseCode,
      'General-Subject'
    );
    const courseSeg = sanitizeSegment(courseMeta.courseTitle, courseId);

    const segments = ['NEXUS-LMS', 'Departments', branchSeg, yearSeg, semSeg, subjSeg, courseSeg, 'Lessons', leafFolder];
    const accessToken = await this.getAccessToken(account);

    let parentId = 'root';
    let currentPath = '';
    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      const cached = await this.db.queryOne<{ driveFolderId: string }>(
        `SELECT "drive_folder_id" AS "driveFolderId" FROM "google_drive_folders" WHERE "storage_account_id" = $1 AND "folder_path" = $2`,
        [account.id, currentPath]
      );
      if (cached?.driveFolderId) {
        parentId = cached.driveFolderId;
        continue;
      }
      const folderId = await this.ensureSingleFolder(accessToken, seg, parentId, seg === 'NEXUS-LMS' ? account.rootFolderId : null);
      await this.db.execute(
        `INSERT INTO "google_drive_folders" ("id", "storage_account_id", "folder_path", "drive_folder_id", "parent_drive_folder_id")
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("storage_account_id", "folder_path") DO UPDATE SET "drive_folder_id" = EXCLUDED."drive_folder_id"`,
        [randomUUID(), account.id, currentPath, folderId, parentId]
      );
      if (seg === 'NEXUS-LMS' && account.rootFolderId !== folderId) {
        await this.db.execute(`UPDATE "storage_accounts" SET "root_folder_id" = $2 WHERE "id" = $1`, [account.id, folderId]);
      }
      parentId = folderId;
    }

    return { folderId: parentId, folderPath: currentPath, subjectId: courseMeta.subjectId };
  }

  async getFileMetadata(account: StorageAccountRow, fileId: string): Promise<DriveFileMetadata> {
    const cached = this.fileMetaCache.get(fileId);
    if (cached && Date.now() < cached.expiresAtMs) return cached.data;
    const res = await this.driveFetch(
      account,
      `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,size,mimeType,trashed,parents,videoMediaMetadata(durationMillis)&supportsAllDrives=true`
    );
    if (res.status === 404) {
      throw new NotFoundException('Video file no longer exists in Google Drive (or grant Drive Read Access in Storage Settings if it lives in another Drive folder).');
    }
    if (!res.ok) throw new ServiceUnavailableException(`Failed to fetch video metadata from Google Drive (HTTP ${res.status})`);
    const data = (await res.json()) as DriveFileMetadata;
    if (data.trashed) throw new NotFoundException('Video file has been trashed in Google Drive');
    this.pruneMetadataCache();
    this.fileMetaCache.set(fileId, { data, expiresAtMs: Date.now() + METADATA_CACHE_TTL_MS });
    return data;
  }

  async browseDriveFiles(
    account: StorageAccountRow,
    opts: { folderId?: string; q?: string; pageToken?: string; kind?: 'video' | 'document' | 'all' }
  ) {
    const kind = opts.kind ?? 'video';
    const rawFolder = opts.folderId?.trim() || 'root';
    const isAllMode = rawFolder === 'all';
    const effectiveFolderId = rawFolder === 'nexus'
      ? (account.rootFolderId || 'root')
      : isAllMode
        ? 'all'
        : rawFolder;

    let folder: { id: string; name: string; parentId: string | null } = isAllMode
      ? {
          id: 'all',
          name: kind === 'document' ? 'All Accessible Drive PDFs' : kind === 'all' ? 'All Accessible Drive Files' : 'All Accessible Drive Videos',
          parentId: null
        }
      : effectiveFolderId === 'root'
        ? { id: 'root', name: 'My Drive', parentId: null }
        : { id: effectiveFolderId, name: effectiveFolderId === account.rootFolderId ? 'NEXUS-LMS' : 'Folder', parentId: 'root' };

    if (!isAllMode && effectiveFolderId !== 'root') {
      try {
        const folderRes = await this.driveFetch(
          account,
          `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(effectiveFolderId)}?fields=id,name,parents,mimeType&supportsAllDrives=true`
        );
        if (folderRes.ok) {
          const info = (await folderRes.json()) as { id: string; name?: string; parents?: string[] };
          folder = {
            id: info.id || effectiveFolderId,
            name: info.name || folder.name,
            parentId: info.parents?.[0] ?? null
          };
        }
      } catch {}
    }

    const qParts: string[] = ['trashed = false'];
    const videoFilter = `(mimeType contains 'video/' or name contains '.mp4' or name contains '.webm' or name contains '.mov' or name contains '.mkv' or name contains '.m4v')`;
    const docFilter = `(mimeType = 'application/pdf' or name contains '.pdf')`;
    const itemFilter = kind === 'document'
      ? docFilter
      : kind === 'all'
        ? `(${videoFilter} or ${docFilter})`
        : videoFilter;
    if (isAllMode) {
      qParts.push(itemFilter);
    } else {
      qParts.push(`'${escapeDriveQuery(effectiveFolderId)}' in parents`);
      qParts.push(`(mimeType = 'application/vnd.google-apps.folder' or ${itemFilter})`);
    }
    const search = opts.q?.trim();
    if (search) {
      qParts.push(`name contains '${escapeDriveQuery(search)}'`);
    }

    const params = new URLSearchParams({
      q: qParts.join(' and '),
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,videoMediaMetadata(durationMillis),webViewLink)',
      orderBy: isAllMode ? 'modifiedTime desc,name' : 'folder,name',
      pageSize: '60',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true'
    });
    if (opts.pageToken?.trim()) params.set('pageToken', opts.pageToken.trim());

    const listRes = await this.driveFetch(account, `${GOOGLE_DRIVE_API}/files?${params.toString()}`);
    if (!listRes.ok) {
      throw new ServiceUnavailableException(`Failed to browse Google Drive files (HTTP ${listRes.status})`);
    }

    const payload = (await listRes.json()) as {
      nextPageToken?: string;
      files?: Array<{
        id: string;
        name?: string;
        mimeType?: string;
        size?: string;
        modifiedTime?: string;
        parents?: string[];
        videoMediaMetadata?: { durationMillis?: string };
        webViewLink?: string;
      }>;
    };

    const items = (payload.files ?? []).map(file => {
      const name = file.name || 'Untitled';
      const mimeType = file.mimeType || 'application/octet-stream';
      const isFolder = mimeType === 'application/vnd.google-apps.folder';
      const isDocument = !isFolder && (mimeType === 'application/pdf' || /\.pdf$/i.test(name));
      const isVideo = !isFolder && !isDocument;
      const durationMs = Number(file.videoMediaMetadata?.durationMillis || 0);
      return {
        id: file.id,
        name,
        mimeType,
        isFolder,
        isVideo,
        isDocument,
        sizeBytes: file.size ? Number(file.size) : 0,
        durationSeconds: Number.isFinite(durationMs) && durationMs > 0 ? Math.max(1, Math.round(durationMs / 1000)) : null,
        modifiedTime: file.modifiedTime ?? null,
        webViewLink: file.webViewLink ?? null
      };
    });

    return {
      kind,
      rootFolderId: account.rootFolderId,
      folder,
      items,
      nextPageToken: payload.nextPageToken ?? null
    };
  }

  async streamDriveFile(
    account: StorageAccountRow,
    fileId: string,
    rangeHeader: string | undefined,
    res: Response,
    abortSignal: AbortSignal,
    cacheable = false,
    options?: { contentType?: string; inlineFilename?: string }
  ) {
    if (this.activePlaybackSessions >= MAX_CONCURRENT_STREAMS) {
      throw new ServiceUnavailableException('Concurrent playback capacity reached. Please retry in a few seconds.');
    }
    this.activePlaybackSessions += 1;
    this.totalStreamRequests += 1;
    if (this.activePlaybackSessions > this.peakPlaybackSessions) {
      this.peakPlaybackSessions = this.activePlaybackSessions;
    }
    const streamStartedAt = performance.now();
    try {
      const headers: Record<string, string> = {};
      const maxWindow = this.activePlaybackSessions >= 20 ? HIGH_LOAD_STREAM_RANGE_BYTES : DEFAULT_STREAM_RANGE_BYTES;
      if (rangeHeader) {
        const m = rangeHeader.match(/^bytes=(\d+)-(\d*)$/i);
        if (m) {
          const start = Number(m[1]);
          const requestedEnd = m[2] ? Number(m[2]) : start + maxWindow - 1;
          const cappedEnd = Math.min(requestedEnd, start + maxWindow - 1);
          headers['Range'] = `bytes=${start}-${cappedEnd}`;
        } else {
          headers['Range'] = rangeHeader;
        }
      } else if (!cacheable) {
        headers['Range'] = `bytes=0-${maxWindow - 1}`;
      }
      const upstream = await this.driveFetch(
        account,
        `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`,
        { headers, signal: abortSignal },
        2
      );
      if (upstream.status === 404) throw new NotFoundException('File not found in Google Drive');
      if (upstream.status === 403) throw new ForbiddenException('Google Drive access denied for this file');
      if (!upstream.ok && upstream.status !== 206) {
        throw new ServiceUnavailableException(`Google Drive stream failed (HTTP ${upstream.status})`);
      }

      const startupMs = performance.now() - streamStartedAt;
      this.startupSampleCount += 1;
      this.startupTotalMs += startupMs;
      // Keep running average bounded
      if (this.startupSampleCount > 500) {
        this.startupTotalMs = (this.startupTotalMs / this.startupSampleCount) * 100;
        this.startupSampleCount = 100;
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', options?.contentType || upstream.headers.get('content-type') || 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      if (options?.inlineFilename) {
        const safeName = options.inlineFilename.replace(/["\\r\\n]/g, '_');
        res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
      }
      res.setHeader('Cache-Control', cacheable ? 'private, max-age=300' : 'private, no-store');
      const contentLength = upstream.headers.get('content-length');
      const contentRange = upstream.headers.get('content-range');
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
        this.totalStreamedBytes += Number(contentLength) || 0;
      }
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (!upstream.body) {
        res.end();
        return;
      }
      await pipeline(Readable.fromWeb(upstream.body as never), res, { signal: abortSignal });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || abortSignal.aborted) return;
      this.failedStreamRequests += 1;
      throw err;
    } finally {
      this.activePlaybackSessions = Math.max(0, this.activePlaybackSessions - 1);
    }
  }
}

@Controller('auth')
export class GoogleOAuthCallbackController {
  constructor(@Inject(GoogleDriveService) private readonly drive: GoogleDriveService) {}

  @Get('callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') oauthError: string | undefined,
    @Res() res: Response
  ) {
    const defaultFrontend = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
    const frontendBase = (this.drive.extractReturnOrigin(state) || defaultFrontend).replace(/\/+$/, '');
    if (oauthError) {
      return res.redirect(`${frontendBase}/admin/storage?drive=error&reason=${encodeURIComponent(oauthError)}`);
    }
    if (!code || !state) {
      return res.redirect(`${frontendBase}/admin/storage?drive=error&reason=${encodeURIComponent('Missing OAuth code or state')}`);
    }
    try {
      const result = await this.drive.handleOAuthCallback(code, state);
      const targetBase = (result.returnOrigin || frontendBase).replace(/\/+$/, '');
      return res.redirect(`${targetBase}/admin/storage?drive=connected`);
    } catch (err) {
      const msg = err instanceof HttpException ? err.message : 'Google Drive connection failed';
      return res.redirect(`${frontendBase}/admin/storage?drive=error&reason=${encodeURIComponent(msg)}`);
    }
  }
}

@Controller('storage')
export class StorageManagementController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(GoogleDriveService) private readonly drive: GoogleDriveService
  ) {}

  private assertAdmin(req: AuthRequest) {
    const actor = userFrom(req);
    if (!has(actor, 'ADMIN', 'PRINCIPAL', 'VICE_PRINCIPAL')) throw new ForbiddenException('Only administrators and management can manage Google Drive storage.');
    return actor;
  }

  @UseGuards(AuthGuard)
  @Get('performance')
  async performance(@Req() req: AuthRequest) {
    this.assertAdmin(req);
    const dbStart = performance.now();
    let dbOk = true;
    let activeSessions = 0;
    try {
      await this.db.healthCheck();
      const sessionRow = await this.db.queryOne<{ cnt: number }>(
        `SELECT COUNT(*)::int AS "cnt" FROM "Session" WHERE "expiresAt" > NOW()`
      );
      activeSessions = sessionRow?.cnt ?? 0;
    } catch {
      dbOk = false;
    }
    const dbLatencyMs = Math.round(performance.now() - dbStart);
    const mem = process.memoryUsage();
    const totalMemBytes = totalmem();
    const freeMemBytes = freemem();
    const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
    const memPercent = totalMemBytes > 0 ? Math.round((usedMemBytes / totalMemBytes) * 100) : 0;
    const driveMetrics = this.drive.getRuntimeMetrics();
    const load = loadavg();

    return {
      status: dbOk ? 'ok' : 'degraded',
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
      cpuCount: cpus().length,
      loadAvg: load.map(v => Number(v.toFixed(2))),
      memory: {
        processRssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
        systemTotalBytes: totalMemBytes,
        systemFreeBytes: freeMemBytes,
        systemUsedPercent: memPercent
      },
      database: {
        ok: dbOk,
        latencyMs: dbLatencyMs,
        activeSessions
      },
      streaming: driveMetrics,
      warnings: {
        highMemory: memPercent >= 85 || mem.rss >= 450 * 1024 * 1024,
        highStreams: driveMetrics.activePlaybackSessions >= Math.floor(driveMetrics.maxConcurrentStreams * 0.8),
        driveErrors: driveMetrics.googleApiErrors > 0 || driveMetrics.failedStreamRequests > 0,
        highDbLatency: dbLatencyMs >= 500
      },
      sampledAt: new Date().toISOString()
    };
  }

  @UseGuards(AuthGuard)
  @Get('google/connect')
  connect(@Req() req: AuthRequest, @Query('fullDrive') fullDrive?: string) {
    const actor = this.assertAdmin(req);
    const origin = safeReturnOrigin(req.headers.origin as string | undefined, req.headers.referer as string | undefined);
    const fullDriveAccess = fullDrive === '1' || fullDrive === 'true';
    return { url: this.drive.createAuthUrl(actor.id, origin, fullDriveAccess) };
  }

  @UseGuards(AuthGuard)
  @Post('reconnect')
  reconnect(@Req() req: AuthRequest, @Query('fullDrive') fullDrive?: string) {
    const actor = this.assertAdmin(req);
    const origin = safeReturnOrigin(req.headers.origin as string | undefined, req.headers.referer as string | undefined);
    const fullDriveAccess = fullDrive === '1' || fullDrive === 'true';
    return { url: this.drive.createAuthUrl(actor.id, origin, fullDriveAccess) };
  }

  @UseGuards(AuthGuard)
  @Delete('disconnect')
  async disconnect(@Req() req: AuthRequest) {
    this.assertAdmin(req);
    await this.drive.disconnectAccount();
    return { disconnected: true };
  }

  @UseGuards(AuthGuard)
  @Get('status')
  async status(@Req() req: AuthRequest) {
    this.assertAdmin(req);
    const account = await this.db.queryOne<StorageAccountRow>(
      `SELECT "id", "provider", "google_account_id" AS "googleAccountId", "email",
              "total_storage"::text AS "totalStorage", "used_storage"::text AS "usedStorage",
              "root_folder_id" AS "rootFolderId", "connection_status" AS "connectionStatus",
              "last_error" AS "lastError", "last_checked_at" AS "lastCheckedAt"
       FROM "storage_accounts" WHERE "provider" = 'google_drive'
       ORDER BY "created_at" ASC LIMIT 1`
    );
    const counts = await this.db.queryOne<{
      totalVideos: number;
      activeUploads: number;
      failedUploads: number;
      publishedVideos: number;
    }>(
      `SELECT
         COUNT(*)::int AS "totalVideos",
         COUNT(*) FILTER (WHERE "upload_status" IN ('INITIATED', 'UPLOADING'))::int AS "activeUploads",
         COUNT(*) FILTER (WHERE "upload_status" = 'FAILED')::int AS "failedUploads",
         COUNT(*) FILTER (WHERE "publication_status" = 'PUBLISHED')::int AS "publishedVideos"
       FROM "video_assets"
       WHERE "deleted_at" IS NULL`
    );
    const runtime = this.drive.getRuntimeMetrics();
    const total = Number(account?.totalStorage ?? DEFAULT_QUOTA_BYTES);
    const used = Number(account?.usedStorage ?? 0);
    const available = Math.max(0, total - used);
    const usedPercent = total > 0 ? Math.min(100, Math.round((used / total) * 1000) / 10) : 0;

    return {
      connected: account?.connectionStatus === 'CONNECTED',
      account: account ? {
        id: account.id,
        provider: account.provider,
        email: account.email,
        googleAccountId: account.googleAccountId,
        rootFolderId: account.rootFolderId,
        connectionStatus: account.connectionStatus,
        lastError: account.lastError,
        lastCheckedAt: account.lastCheckedAt
      } : null,
      quota: {
        totalStorage: total,
        usedStorage: used,
        availableStorage: available,
        usedPercent,
        warningLevel: warningLevelForPercent(usedPercent)
      },
      metrics: {
        totalVideos: counts?.totalVideos ?? 0,
        activeUploads: counts?.activeUploads ?? 0,
        failedUploads: counts?.failedUploads ?? 0,
        publishedVideos: counts?.publishedVideos ?? 0,
        activePlaybackSessions: runtime.activePlaybackSessions,
        maxConcurrentStreams: runtime.maxConcurrentStreams,
        totalStreamedBytes: runtime.totalStreamedBytes,
        googleApiErrors: runtime.googleApiErrors
      },
      oauthTestingNotice: 'Google OAuth apps in Testing mode expire refresh tokens after 7 days. Reconnect via this dashboard or publish the OAuth consent screen before production launch.'
    };
  }

  @UseGuards(AuthGuard)
  @Get('google/usage')
  async usage(@Req() req: AuthRequest) {
    this.assertAdmin(req);
    const account = await this.drive.getActiveAccount(true);
    return this.drive.refreshQuota(account);
  }
}

@Controller('videos')
export class VideosController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(GoogleDriveService) private readonly drive: GoogleDriveService
  ) {}

  private async assertVideoReadAccess(actor: Actor, video: VideoAssetRow) {
    if (has(actor, 'STUDENT')) {
      if (video.publicationStatus !== 'PUBLISHED' || video.uploadStatus !== 'COMPLETED') {
        throw new ForbiddenException('This video is not published yet.');
      }
      const enrolled = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "Enrollment" WHERE "courseId" = $1 AND "userId" = $2 LIMIT 1`,
        [video.courseId, actor.id]
      );
      if (!enrolled) throw new ForbiddenException('Enroll in this course to watch its videos.');
      return;
    }
    await courseAccess(this.db, actor, video.courseId);
  }

  private async deleteDriveFileIfOwned(
    account: StorageAccountRow,
    videoId: string,
    googleDriveFileId: string | null,
    forceDeleteFromDrive = false
  ) {
    if (!googleDriveFileId) return false;
    if (!forceDeleteFromDrive) {
      const uploadSession = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "video_upload_sessions" WHERE "video_id" = $1 LIMIT 1`,
        [videoId]
      );
      if (!uploadSession) return false;
    }
    const otherRef = await this.db.queryOne<{ id: string }>(
      `SELECT "id" FROM "video_assets" WHERE "google_drive_file_id" = $1 AND "id" <> $2 LIMIT 1`,
      [googleDriveFileId, videoId]
    );
    if (otherRef) return false;
    await this.drive.driveFetch(account, `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(googleDriveFileId)}`, { method: 'DELETE' }).catch(() => {});
    await this.drive.refreshQuota(account).catch(() => {});
    return true;
  }

  @UseGuards(AuthGuard)
  @Get('drive/browse')
  async browseDrive(
    @Req() req: AuthRequest,
    @Query('folderId') folderId?: string,
    @Query('q') q?: string,
    @Query('pageToken') pageToken?: string,
    @Query('courseId') courseId?: string,
    @Query('kind') kind?: string
  ) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    if (courseId) await courseAccess(this.db, actor, input(identifier, courseId));
    const parsedKind = kind === 'document' || kind === 'all' ? kind : 'video';
    const account = await this.drive.getActiveAccount(true);
    return this.drive.browseDriveFiles(account, { folderId, q, pageToken, kind: parsedKind });
  }

  @UseGuards(AuthGuard)
  @Post('link-drive')
  async linkDriveVideo(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      courseId: identifier,
      lessonId: identifier,
      fileIdOrUrl: z.string().min(3).max(600),
      title: z.string().min(1).max(200).optional(),
      description: z.string().max(2000).optional(),
      duration: z.number().min(0).optional(),
      replaceVideoId: identifier.optional(),
      publishImmediately: z.boolean().optional()
    }), body);

    await courseAccess(this.db, actor, data.courseId);
    const lesson = await this.db.queryOne<{ id: string }>(
      `SELECT "id" FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2 LIMIT 1`,
      [data.lessonId, data.courseId]
    );
    if (!lesson) throw new NotFoundException('Lesson not found in this course');

    const fileId = extractDriveFileId(data.fileIdOrUrl);
    if (!fileId) {
      throw new BadRequestException('Provide a valid Google Drive file URL or file ID.');
    }

    const account = await this.drive.getActiveAccount(true);
    const meta = await this.drive.getFileMetadata(account, fileId);
    const mimeType = meta.mimeType || 'video/mp4';
    if (mimeType === 'application/vnd.google-apps.folder') {
      throw new BadRequestException('Selected Google Drive item is a folder. Open the folder and select a video file.');
    }
    const fileName = meta.name || `drive-video-${fileId}.mp4`;
    if (!ALLOWED_VIDEO_MIMES.has(mimeType) && !mimeType.startsWith('video/') && !VIDEO_FILE_EXTENSIONS.test(fileName)) {
      throw new BadRequestException(`Unsupported Drive file format (${mimeType}). Select a video file (MP4, WebM, MOV, or MKV).`);
    }

    const fileSize = Number(meta.size || 0);
    const durationMs = Number(meta.videoMediaMetadata?.durationMillis || 0);
    const detectedDuration = data.duration && Number.isFinite(data.duration) && data.duration >= 1
      ? Math.min(86400, Math.round(data.duration))
      : Number.isFinite(durationMs) && durationMs > 0
        ? Math.min(86400, Math.max(1, Math.round(durationMs / 1000)))
        : null;
    const courseMeta = await this.db.queryOne<{ subjectId: string | null }>(
      `SELECT s."id" AS "subjectId" FROM "Course" c LEFT JOIN "subjects" s ON s."code" = c."subjectCode" WHERE c."id" = $1 LIMIT 1`,
      [data.courseId]
    );
    const resolvedTitle = (data.title?.trim() || fileName.replace(/\.[a-z0-9]{2,5}$/i, '') || 'Course Video').slice(0, 200);
    const publicationStatus = data.publishImmediately === false ? 'DRAFT' : 'PUBLISHED';
    const folderId = meta.parents?.[0] ?? null;

    let videoId: string = randomUUID();
    if (data.replaceVideoId) {
      const existing = await this.db.queryOne<{ id: string; googleDriveFileId: string | null }>(
        `SELECT "id", "google_drive_file_id" AS "googleDriveFileId" FROM "video_assets" WHERE "id" = $1 AND "course_id" = $2 LIMIT 1`,
        [data.replaceVideoId, data.courseId]
      );
      if (existing) {
        await this.deleteDriveFileIfOwned(account, existing.id, existing.googleDriveFileId);
        await this.db.execute(`DELETE FROM "video_upload_sessions" WHERE "video_id" = $1`, [existing.id]);
        videoId = existing.id;
        await this.db.execute(
          `UPDATE "video_assets"
           SET "storage_account_id" = $2, "subject_id" = $3, "lesson_id" = $4, "google_drive_file_id" = $5,
               "google_drive_folder_id" = $6, "title" = $7, "description" = $8, "file_name" = $9,
               "file_size" = $10, "mime_type" = $11, "duration" = $12, "upload_status" = 'COMPLETED',
               "publication_status" = $13, "source_type" = 'LINKED', "uploaded_by" = $14, "updated_at" = NOW()
           WHERE "id" = $1`,
          [
            videoId, account.id, courseMeta?.subjectId ?? null, data.lessonId, fileId, folderId,
            resolvedTitle, data.description ?? null, fileName, String(Math.max(0, Math.round(fileSize))),
            mimeType, detectedDuration, publicationStatus, actor.id
          ]
        );
      }
    }

    const exists = await this.db.queryOne<{ id: string }>(`SELECT "id" FROM "video_assets" WHERE "id" = $1`, [videoId]);
    if (!exists) {
      await this.db.execute(
        `INSERT INTO "video_assets" (
           "id", "storage_account_id", "course_id", "subject_id", "lesson_id", "google_drive_file_id", "google_drive_folder_id",
           "title", "description", "file_name", "file_size", "mime_type", "duration",
           "upload_status", "publication_status", "source_type", "uploaded_by"
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'COMPLETED', $14, 'LINKED', $15)`,
        [
          videoId, account.id, data.courseId, courseMeta?.subjectId ?? null, data.lessonId, fileId, folderId,
          resolvedTitle, data.description ?? null, fileName, String(Math.max(0, Math.round(fileSize))),
          mimeType, detectedDuration, publicationStatus, actor.id
        ]
      );
    }

    if (detectedDuration) {
      await this.db.execute(`UPDATE "Lesson" SET "duration" = $2 WHERE "id" = $1`, [data.lessonId, detectedDuration]);
    }

    return {
      videoId,
      courseId: data.courseId,
      lessonId: data.lessonId,
      googleDriveFileId: fileId,
      title: resolvedTitle,
      fileName,
      fileSize: Math.max(0, Math.round(fileSize)),
      mimeType,
      duration: detectedDuration,
      uploadStatus: 'COMPLETED',
      publicationStatus
    };
  }

  @UseGuards(AuthGuard)
  @Get('course/:courseId')
  async listByCourse(@Req() req: AuthRequest, @Param('courseId') courseId: string) {
    const actor = userFrom(req);
    const cid = input(identifier, courseId);
    const isStudent = has(actor, 'STUDENT');
    if (isStudent) {
      const enrolled = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "Enrollment" WHERE "courseId" = $1 AND "userId" = $2 LIMIT 1`,
        [cid, actor.id]
      );
      if (!enrolled) throw new ForbiddenException('Enroll in this course to access videos.');
    } else {
      await courseAccess(this.db, actor, cid);
    }
    const rows = await this.db.queryAll<VideoAssetRow & {
      playbackPosition: number | null;
      completionPercentage: number | null;
      isCompleted: boolean | null;
      uploadedBytes: string | null;
      sessionStatus: string | null;
    }>(
      `SELECT v."id", v."storage_account_id" AS "storageAccountId", v."course_id" AS "courseId", v."subject_id" AS "subjectId",
              v."lesson_id" AS "lessonId", v."google_drive_file_id" AS "googleDriveFileId", v."google_drive_folder_id" AS "googleDriveFolderId",
              v."title", v."description", v."file_name" AS "fileName", v."file_size"::text AS "fileSize", v."mime_type" AS "mimeType",
              v."duration", v."upload_status" AS "uploadStatus", v."publication_status" AS "publicationStatus",
              v."source_type" AS "sourceType", v."uploaded_by" AS "uploadedBy", v."created_at" AS "createdAt", v."updated_at" AS "updatedAt",
              vp."playback_position" AS "playbackPosition", vp."completion_percentage" AS "completionPercentage", vp."is_completed" AS "isCompleted",
              vus."uploaded_bytes"::text AS "uploadedBytes", vus."status" AS "sessionStatus"
       FROM "video_assets" v
       LEFT JOIN "video_progress" vp ON vp."video_id" = v."id" AND vp."student_id" = $2
       LEFT JOIN LATERAL (
         SELECT "uploaded_bytes", "status" FROM "video_upload_sessions" WHERE "video_id" = v."id" ORDER BY "created_at" DESC LIMIT 1
       ) vus ON TRUE
       WHERE v."course_id" = $1 AND v."deleted_at" IS NULL ${isStudent ? `AND v."publication_status" = 'PUBLISHED' AND v."upload_status" = 'COMPLETED'` : ''}
       ORDER BY v."created_at" DESC`,
      [cid, actor.id]
    );
    const expiresIn = Number(process.env.PLAYBACK_URL_EXPIRY_SECONDS ?? 3600);
    if (rows.length > 0) this.drive.warmActiveToken();
    return rows.map(r => {
      const canPlay = Boolean(req.sessionId && r.googleDriveFileId && r.uploadStatus === 'COMPLETED' && (!isStudent || r.publicationStatus === 'PUBLISHED'));
      return {
        ...r,
        fileSize: Number(r.fileSize),
        uploadedBytes: Number(r.uploadedBytes ?? 0),
        ...(canPlay ? {
          playbackUrl: `/api/videos/${r.id}/stream?ticket=${encodeURIComponent(createStreamTicket(actor.id, req.sessionId!, r.id, expiresIn))}`,
          playbackUrlExpiresIn: expiresIn
        } : {})
      };
    });
  }

  @UseGuards(AuthGuard)
  @Get('course/:courseId/trash')
  async listTrashedByCourse(@Req() req: AuthRequest, @Param('courseId') courseId: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const cid = input(identifier, courseId);
    await courseAccess(this.db, actor, cid);
    const rows = await this.db.queryAll<VideoAssetRow & { deletedAt: Date | null }>(
      `SELECT v."id", v."storage_account_id" AS "storageAccountId", v."course_id" AS "courseId", v."subject_id" AS "subjectId",
              v."lesson_id" AS "lessonId", v."google_drive_file_id" AS "googleDriveFileId", v."google_drive_folder_id" AS "googleDriveFolderId",
              v."title", v."description", v."file_name" AS "fileName", v."file_size"::text AS "fileSize", v."mime_type" AS "mimeType",
              v."duration", v."upload_status" AS "uploadStatus", v."publication_status" AS "publicationStatus",
              v."source_type" AS "sourceType", v."deleted_at" AS "deletedAt",
              v."uploaded_by" AS "uploadedBy", v."created_at" AS "createdAt", v."updated_at" AS "updatedAt"
       FROM "video_assets" v
       WHERE v."course_id" = $1 AND v."deleted_at" IS NOT NULL
       ORDER BY v."deleted_at" DESC`,
      [cid]
    );
    return rows.map(r => ({
      ...r,
      fileSize: Number(r.fileSize)
    }));
  }

  @UseGuards(AuthGuard)
  @Post('upload/init')
  async initUpload(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      courseId: identifier,
      lessonId: identifier,
      title: z.string().min(1).max(200),
      description: z.string().max(2000).optional(),
      fileName: z.string().min(1).max(255),
      fileSize: z.number().int().min(1).max(maxUploadBytes()),
      mimeType: z.string().min(3).max(120),
      duration: z.number().min(0).optional(),
      replaceVideoId: identifier.optional()
    }), body);

    if (!ALLOWED_VIDEO_MIMES.has(data.mimeType)) {
      throw new BadRequestException('Unsupported video format. Allowed formats: MP4, WebM, MOV, MKV.');
    }

    await courseAccess(this.db, actor, data.courseId);
    const lesson = await this.db.queryOne<{ id: string }>(
      `SELECT "id" FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2 LIMIT 1`,
      [data.lessonId, data.courseId]
    );
    if (!lesson) throw new NotFoundException('Lesson not found in this course');

    const account = await this.drive.getActiveAccount(true);
    const totalNum = Number(account.totalStorage || 0);
    const usedNum = Number(account.usedStorage || 0);
    const recentQuota = account.lastCheckedAt && Date.now() - new Date(account.lastCheckedAt).getTime() < 60_000 && totalNum > 0
      ? { availableStorage: Math.max(0, totalNum - usedNum) }
      : null;

    const originHeader = resolveBrowserOrigin(req);
    const [quota, folderInfo] = await Promise.all([
      recentQuota && recentQuota.availableStorage >= data.fileSize * 1.5
        ? Promise.resolve(recentQuota)
        : this.drive.refreshQuota(account),
      this.drive.ensureLessonVideoFolder(account, data.courseId)
    ]);
    if (data.fileSize > quota.availableStorage) {
      throw new ConflictException(`Insufficient Google Drive storage. Available: ${Math.round(quota.availableStorage / (1024 * 1024))} MB.`);
    }

    const { folderId, subjectId } = folderInfo;
    const initRes = await this.drive.driveFetch(
      account,
      `${GOOGLE_DRIVE_UPLOAD_API}?uploadType=resumable&fields=id,name,size,mimeType`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': data.mimeType,
          'X-Upload-Content-Length': String(data.fileSize),
          ...(originHeader ? { Origin: originHeader } : {})
        },
        body: JSON.stringify({
          name: data.fileName,
          mimeType: data.mimeType,
          parents: [folderId],
          description: data.description || data.title
        })
      }
    );

    const sessionUri = initRes.headers.get('location');
    if (!initRes.ok || !sessionUri) {
      throw new ServiceUnavailableException(`Failed to initiate Google Drive resumable upload (HTTP ${initRes.status})`);
    }

    const detectedDuration = data.duration && Number.isFinite(data.duration) && data.duration >= 1
      ? Math.min(86400, Math.round(data.duration))
      : null;

    let videoId: string = randomUUID();
    if (data.replaceVideoId) {
      const existing = await this.db.queryOne<{ id: string; googleDriveFileId: string | null }>(
        `SELECT "id", "google_drive_file_id" AS "googleDriveFileId" FROM "video_assets" WHERE "id" = $1 AND "course_id" = $2 LIMIT 1`,
        [data.replaceVideoId, data.courseId]
      );
      if (existing) {
        await this.deleteDriveFileIfOwned(account, existing.id, existing.googleDriveFileId);
        videoId = existing.id;
        await this.db.execute(
          `UPDATE "video_assets"
           SET "storage_account_id" = $2, "subject_id" = $3, "lesson_id" = $4, "google_drive_file_id" = NULL,
               "google_drive_folder_id" = $5, "title" = $6, "description" = $7, "file_name" = $8,
               "file_size" = $9, "mime_type" = $10, "duration" = $11, "upload_status" = 'UPLOADING',
               "uploaded_by" = $12, "updated_at" = NOW()
           WHERE "id" = $1`,
          [videoId, account.id, subjectId, data.lessonId, folderId, data.title, data.description ?? null, data.fileName, String(data.fileSize), data.mimeType, detectedDuration, actor.id]
        );
      }
    }

    const exists = await this.db.queryOne<{ id: string }>(`SELECT "id" FROM "video_assets" WHERE "id" = $1`, [videoId]);
    if (!exists) {
      await this.db.execute(
        `INSERT INTO "video_assets" (
           "id", "storage_account_id", "course_id", "subject_id", "lesson_id", "google_drive_folder_id",
           "title", "description", "file_name", "file_size", "mime_type", "duration",
           "upload_status", "publication_status", "uploaded_by"
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'UPLOADING', 'DRAFT', $13)`,
        [videoId, account.id, data.courseId, subjectId, data.lessonId, folderId, data.title, data.description ?? null, data.fileName, String(data.fileSize), data.mimeType, detectedDuration, actor.id]
      );
    }
    if (detectedDuration) {
      await this.db.execute(`UPDATE "Lesson" SET "duration" = $2 WHERE "id" = $1`, [data.lessonId, detectedDuration]);
    }

    const sessionId = randomUUID();
    await this.db.execute(
      `INSERT INTO "video_upload_sessions" ("id", "video_id", "uploaded_bytes", "total_bytes", "encrypted_session_reference", "status")
       VALUES ($1, $2, 0, $3, $4, 'IN_PROGRESS')`,
      [sessionId, videoId, String(data.fileSize), encryptSecret(sessionUri)]
    );

    this.chunkSessionCache.set(`${actor.id}:${videoId}`, {
      sessionId,
      mimeType: data.mimeType,
      sessionUri,
      totalBytes: String(data.fileSize),
      expiresAt: Date.now() + 30 * 60_000
    });

    return {
      videoId,
      sessionId,
      chunkSize: CHUNK_SIZE_BYTES,
      directUploadUrl: sessionUri,
      directChunkSize: DIRECT_CHUNK_SIZE_BYTES,
      folderId
    };
  }

  private readonly chunkSessionCache = new Map<string, { sessionId: string; mimeType: string; sessionUri: string; totalBytes: string; expiresAt: number }>();

  @UseGuards(AuthGuard)
  @Patch('upload/:id/chunk')
  async uploadChunk(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const videoId = input(identifier, id);
    const cacheKey = `${actor.id}:${videoId}`;
    let cached = this.chunkSessionCache.get(cacheKey);
    if (cached && cached.expiresAt <= Date.now()) {
      this.chunkSessionCache.delete(cacheKey);
      cached = undefined;
    }

    let sessionId: string;
    let mimeType: string;
    let sessionUri: string;

    if (cached) {
      sessionId = cached.sessionId;
      mimeType = cached.mimeType;
      sessionUri = cached.sessionUri;
    } else {
      const video = await this.db.queryOne<{ id: string; courseId: string; mimeType: string }>(
        `SELECT "id", "course_id" AS "courseId", "mime_type" AS "mimeType" FROM "video_assets" WHERE "id" = $1`,
        [videoId]
      );
      if (!video) throw new NotFoundException('Video asset not found');
      await courseAccess(this.db, actor, video.courseId);

      const session = await this.db.queryOne<UploadSessionRow>(
        `SELECT "id", "video_id" AS "videoId", "uploaded_bytes"::text AS "uploadedBytes", "total_bytes"::text AS "totalBytes",
                "encrypted_session_reference" AS "encryptedSessionReference", "status", "retry_count" AS "retryCount", "last_error" AS "lastError"
         FROM "video_upload_sessions" WHERE "video_id" = $1 ORDER BY "created_at" DESC LIMIT 1`,
        [videoId]
      );
      if (!session) throw new NotFoundException('Upload session not found');
      if (session.status === 'COMPLETED') {
        return { videoId, status: 'COMPLETED', uploadedBytes: Number(session.totalBytes), totalBytes: Number(session.totalBytes) };
      }
      sessionId = session.id;
      mimeType = video.mimeType;
      sessionUri = decryptSecret(session.encryptedSessionReference);
      this.chunkSessionCache.set(cacheKey, {
        sessionId,
        mimeType,
        sessionUri,
        totalBytes: session.totalBytes,
        expiresAt: Date.now() + 30 * 60_000
      });
    }

    const contentRange = req.headers['content-range'];
    const contentLength = req.headers['content-length'];
    if (typeof contentRange !== 'string' || !/^bytes \d+-\d+\/\d+$/.test(contentRange)) {
      throw new BadRequestException('Valid Content-Range header (bytes start-end/total) is required');
    }
    const [, rangeSpec] = contentRange.split(' ');
    const [bounds, totalStr] = rangeSpec.split('/');
    const [, endStr] = bounds.split('-');
    const endByte = Number(endStr);
    const totalBytes = Number(totalStr);

    const ac = new AbortController();
    req.on('close', () => {
      if (!req.complete) ac.abort();
    });

    try {
      const putRes = await fetch(sessionUri, {
        method: 'PUT',
        headers: {
          'Content-Range': contentRange,
          ...(contentLength ? { 'Content-Length': String(contentLength) } : {}),
          'Content-Type': mimeType
        },
        body: req as unknown as BodyInit,
        // @ts-expect-error Node 22 fetch requires duplex: 'half' for streaming bodies
        duplex: 'half',
        signal: ac.signal
      });

      if (putRes.status === 308) {
        const uploadedBytes = endByte + 1;
        await this.db.execute(
          `UPDATE "video_upload_sessions" SET "uploaded_bytes" = $2, "last_error" = NULL, "updated_at" = NOW() WHERE "id" = $1`,
          [sessionId, String(uploadedBytes)]
        );
        return { videoId, status: 'IN_PROGRESS', uploadedBytes, totalBytes };
      }

      if (putRes.ok) {
        const fileJson = (await putRes.json().catch(() => ({}))) as { id?: string };
        this.chunkSessionCache.delete(cacheKey);
        await this.db.execute(
          `UPDATE "video_upload_sessions" SET "uploaded_bytes" = $2, "status" = 'COMPLETED', "last_error" = NULL, "updated_at" = NOW() WHERE "id" = $1`,
          [sessionId, String(totalBytes)]
        );
        await this.db.execute(
          `UPDATE "video_assets" SET "google_drive_file_id" = COALESCE($2, "google_drive_file_id"), "upload_status" = 'COMPLETED', "updated_at" = NOW() WHERE "id" = $1`,
          [videoId, fileJson.id ?? null]
        );
        void this.drive.getActiveAccount(true).then(acc => this.drive.refreshQuota(acc)).catch(() => {});
        return { videoId, status: 'COMPLETED', googleDriveFileId: fileJson.id ?? null, uploadedBytes: totalBytes, totalBytes };
      }

      const errText = await putRes.text().catch(() => '');
      throw new ServiceUnavailableException(`Google Drive chunk upload failed (${putRes.status}): ${errText.slice(0, 180)}`);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        throw new BadRequestException('Upload chunk aborted by client');
      }
      const msg = err instanceof Error ? err.message : 'Chunk upload failed';
      await this.db.execute(
        `UPDATE "video_upload_sessions" SET "retry_count" = "retry_count" + 1, "last_error" = $2, "updated_at" = NOW() WHERE "id" = $1`,
        [sessionId, msg.slice(0, 400)]
      );
      throw err;
    }
  }

  @UseGuards(AuthGuard)
  @Post('upload/:id/complete')
  async completeUpload(@Req() req: AuthRequest, @Param('id') id: string, @Body() body?: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const videoId = input(identifier, id);
    const data = input(z.object({
      googleDriveFileId: z.string().trim().min(1).max(255).optional(),
      duration: z.number().min(0).optional()
    }), body ?? {});
    const video = await this.db.queryOne<VideoAssetRow>(
      `SELECT "id", "storage_account_id" AS "storageAccountId", "course_id" AS "courseId", "lesson_id" AS "lessonId",
              "google_drive_file_id" AS "googleDriveFileId", "upload_status" AS "uploadStatus", "file_size"::text AS "fileSize", "duration"
       FROM "video_assets" WHERE "id" = $1`,
      [videoId]
    );
    if (!video) throw new NotFoundException('Video asset not found');
    await courseAccess(this.db, actor, video.courseId);

    if (video.uploadStatus === 'COMPLETED' && video.googleDriveFileId) {
      return { videoId, uploadStatus: 'COMPLETED', googleDriveFileId: video.googleDriveFileId };
    }
    const session = await this.db.queryOne<UploadSessionRow>(
      `SELECT "id", "encrypted_session_reference" AS "encryptedSessionReference", "total_bytes"::text AS "totalBytes"
       FROM "video_upload_sessions" WHERE "video_id" = $1 ORDER BY "created_at" DESC LIMIT 1`,
      [videoId]
    );
    if (!session) throw new NotFoundException('Upload session not found');

    this.chunkSessionCache.delete(`${actor.id}:${videoId}`);

    if (data.googleDriveFileId) {
      const account = await this.drive.getActiveAccount(true);
      const meta = await this.drive.getFileMetadata(account, data.googleDriveFileId);
      const driveDurationMs = Number(meta.videoMediaMetadata?.durationMillis || 0);
      const finalDuration = data.duration && Number.isFinite(data.duration) && data.duration >= 1
        ? Math.min(86400, Math.round(data.duration))
        : Number.isFinite(driveDurationMs) && driveDurationMs > 0
          ? Math.min(86400, Math.max(1, Math.round(driveDurationMs / 1000)))
          : null;
      await this.db.execute(
        `UPDATE "video_upload_sessions" SET "uploaded_bytes" = $2, "status" = 'COMPLETED', "updated_at" = NOW() WHERE "id" = $1`,
        [session.id, session.totalBytes]
      );
      await this.db.execute(
        `UPDATE "video_assets" SET "google_drive_file_id" = $2, "duration" = COALESCE($3, "duration"), "upload_status" = 'COMPLETED', "updated_at" = NOW() WHERE "id" = $1`,
        [videoId, data.googleDriveFileId, finalDuration]
      );
      if (finalDuration && !video.duration) {
        await this.db.execute(`UPDATE "Lesson" SET "duration" = $2 WHERE "id" = $1`, [video.lessonId, finalDuration]);
      }
      void this.drive.refreshQuota(account).catch(() => {});
      return { videoId, uploadStatus: 'COMPLETED', googleDriveFileId: data.googleDriveFileId };
    }

    const check = await fetch(decryptSecret(session.encryptedSessionReference), {
      method: 'PUT',
      headers: { 'Content-Range': `bytes */${session.totalBytes}`, 'Content-Length': '0' }
    });
    if (check.ok) {
      const fileJson = (await check.json().catch(() => ({}))) as { id?: string };
      await this.db.execute(
        `UPDATE "video_upload_sessions" SET "uploaded_bytes" = $2, "status" = 'COMPLETED', "updated_at" = NOW() WHERE "id" = $1`,
        [session.id, session.totalBytes]
      );
      await this.db.execute(
        `UPDATE "video_assets" SET "google_drive_file_id" = COALESCE($2, "google_drive_file_id"), "upload_status" = 'COMPLETED', "updated_at" = NOW() WHERE "id" = $1`,
        [videoId, fileJson.id ?? null]
      );
      return { videoId, uploadStatus: 'COMPLETED', googleDriveFileId: fileJson.id ?? null };
    }
    throw new ConflictException('Upload is not complete yet in Google Drive.');
  }

  @UseGuards(AuthGuard)
  @Get('upload/:id/status')
  async uploadStatus(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const videoId = input(identifier, id);
    const video = await this.db.queryOne<{ courseId: string; uploadStatus: string; fileSize: string }>(
      `SELECT "course_id" AS "courseId", "upload_status" AS "uploadStatus", "file_size"::text AS "fileSize" FROM "video_assets" WHERE "id" = $1`,
      [videoId]
    );
    if (!video) throw new NotFoundException('Video asset not found');
    await courseAccess(this.db, actor, video.courseId);

    const session = await this.db.queryOne<UploadSessionRow>(
      `SELECT "id", "uploaded_bytes"::text AS "uploadedBytes", "total_bytes"::text AS "totalBytes",
              "encrypted_session_reference" AS "encryptedSessionReference", "status", "retry_count" AS "retryCount", "last_error" AS "lastError"
       FROM "video_upload_sessions" WHERE "video_id" = $1 ORDER BY "created_at" DESC LIMIT 1`,
      [videoId]
    );
    if (!session) throw new NotFoundException('Upload session not found');

    let uploadedBytes = Number(session.uploadedBytes);
    if (session.status === 'IN_PROGRESS') {
      try {
        const probe = await fetch(decryptSecret(session.encryptedSessionReference), {
          method: 'PUT',
          headers: { 'Content-Range': `bytes */${session.totalBytes}`, 'Content-Length': '0' }
        });
        if (probe.status === 308) {
          const range = probe.headers.get('range');
          const m = range?.match(/bytes=0-(\d+)/);
          if (m) uploadedBytes = Number(m[1]) + 1;
        }
      } catch {}
    }

    return {
      videoId,
      uploadStatus: video.uploadStatus,
      sessionStatus: session.status,
      uploadedBytes,
      totalBytes: Number(session.totalBytes),
      retryCount: session.retryCount,
      lastError: session.lastError
    };
  }

  @UseGuards(AuthGuard)
  @Get(':id')
  async detail(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    const videoId = input(identifier, id);
    const video = await this.db.queryOne<VideoAssetRow>(
      `SELECT "id", "storage_account_id" AS "storageAccountId", "course_id" AS "courseId", "subject_id" AS "subjectId",
              "lesson_id" AS "lessonId", "google_drive_file_id" AS "googleDriveFileId", "google_drive_folder_id" AS "googleDriveFolderId",
              "title", "description", "file_name" AS "fileName", "file_size"::text AS "fileSize", "mime_type" AS "mimeType",
              "duration", "upload_status" AS "uploadStatus", "publication_status" AS "publicationStatus",
              "uploaded_by" AS "uploadedBy", "created_at" AS "createdAt", "updated_at" AS "updatedAt"
       FROM "video_assets" WHERE "id" = $1 AND "deleted_at" IS NULL`,
      [videoId]
    );
    if (!video) throw new NotFoundException('Video not found');
    await this.assertVideoReadAccess(actor, video);
    const progress = await this.db.queryOne<{
      playbackPosition: number; watchedDuration: number; completionPercentage: number; isCompleted: boolean;
    }>(
      `SELECT "playback_position" AS "playbackPosition", "watched_duration" AS "watchedDuration",
              "completion_percentage" AS "completionPercentage", "is_completed" AS "isCompleted"
       FROM "video_progress" WHERE "student_id" = $1 AND "video_id" = $2`,
      [actor.id, videoId]
    );
    return { ...video, fileSize: Number(video.fileSize), progress };
  }

  @UseGuards(AuthGuard)
  @Get(':id/playback-url')
  async playbackUrl(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    const videoId = input(identifier, id);
    const video = await this.db.queryOne<VideoAssetRow>(
      `SELECT "id", "storage_account_id" AS "storageAccountId", "course_id" AS "courseId", "lesson_id" AS "lessonId",
              "google_drive_file_id" AS "googleDriveFileId", "upload_status" AS "uploadStatus", "publication_status" AS "publicationStatus"
       FROM "video_assets" WHERE "id" = $1 AND "deleted_at" IS NULL`,
      [videoId]
    );
    if (!video || !video.googleDriveFileId) throw new NotFoundException('Video stream unavailable');
    await this.assertVideoReadAccess(actor, video);
    this.drive.warmActiveToken();
    const expiresIn = Number(process.env.PLAYBACK_URL_EXPIRY_SECONDS ?? 3600);
    const ticket = createStreamTicket(actor.id, req.sessionId!, videoId, expiresIn);
    const embedUrl = `https://drive.google.com/file/d/${encodeURIComponent(video.googleDriveFileId)}/preview`;
    return {
      url: `/api/videos/${videoId}/stream?ticket=${encodeURIComponent(ticket)}`,
      embedUrl,
      deliveryMode: 'google_drive_embed',
      expiresIn
    };
  }

  @Get(':id/stream')
  async stream(@Req() req: AuthRequest, @Param('id') id: string, @Res() res: Response) {
    const videoId = input(identifier, id);
    const [actor, video] = await Promise.all([
      authenticateStreamRequest(this.db, req, videoId),
      this.db.queryOne<VideoAssetRow>(
        `SELECT "id", "storage_account_id" AS "storageAccountId", "course_id" AS "courseId", "lesson_id" AS "lessonId",
                "google_drive_file_id" AS "googleDriveFileId", "upload_status" AS "uploadStatus", "publication_status" AS "publicationStatus",
                "mime_type" AS "mimeType"
         FROM "video_assets" WHERE "id" = $1 AND "deleted_at" IS NULL`,
        [videoId]
      )
    ]);
    if (!video || !video.googleDriveFileId) throw new NotFoundException('Video stream unavailable');
    const [, account] = await Promise.all([
      this.assertVideoReadAccess(actor, video),
      this.drive.getActiveAccount(true)
    ]);

    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });
    const hasTicket = typeof req.query?.ticket === 'string';
    await this.drive.streamDriveFile(account, video.googleDriveFileId, req.headers.range, res, ac.signal, hasTicket);
  }

  @UseGuards(AuthGuard)
  @Patch(':id')
  async update(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const videoId = input(identifier, id);
    const video = await this.db.queryOne<VideoAssetRow>(
      `SELECT "id", "course_id" AS "courseId", "lesson_id" AS "lessonId", "duration" FROM "video_assets" WHERE "id" = $1`,
      [videoId]
    );
    if (!video) throw new NotFoundException('Video not found');
    await courseAccess(this.db, actor, video.courseId);
    const data = input(z.object({
      title: z.string().trim().min(1).max(200).optional(),
      description: z.string().max(2000).nullable().optional(),
      lessonId: identifier.optional(),
      duration: z.number().int().min(1).max(86400).optional(),
      publicationStatus: z.enum(['DRAFT', 'PUBLISHED']).optional(),
      uploadStatus: z.enum(['FAILED', 'CANCELLED']).optional()
    }), body);
    if (data.lessonId) {
      const lesson = await this.db.queryOne<{ id: string }>(`SELECT "id" FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2`, [data.lessonId, video.courseId]);
      if (!lesson) throw new BadRequestException('Lesson does not belong to this course');
    }
    const updated = await this.db.queryOne<VideoAssetRow>(
      `UPDATE "video_assets"
       SET "title" = COALESCE($2, "title"),
           "description" = CASE WHEN $3::boolean THEN $4 ELSE "description" END,
           "lesson_id" = COALESCE($5, "lesson_id"),
           "duration" = COALESCE($6, "duration"),
           "publication_status" = COALESCE($7, "publication_status"),
           "upload_status" = COALESCE($8, "upload_status"),
           "updated_at" = NOW()
       WHERE "id" = $1
       RETURNING "id", "title", "description", "lesson_id" AS "lessonId", "duration", "upload_status" AS "uploadStatus", "publication_status" AS "publicationStatus"`,
      [videoId, data.title ?? null, data.description !== undefined, data.description ?? null, data.lessonId ?? null, data.duration ?? null, data.publicationStatus ?? null, data.uploadStatus ?? null]
    );
    const targetLessonId = data.lessonId ?? video.lessonId;
    const effectiveDuration = data.duration ?? video.duration;
    if (targetLessonId && effectiveDuration && (data.duration || data.lessonId)) {
      await this.db.execute(`UPDATE "Lesson" SET "duration" = $2 WHERE "id" = $1`, [targetLessonId, Math.round(effectiveDuration)]);
    }
    if (data.uploadStatus) {
      await this.db.execute(`UPDATE "video_upload_sessions" SET "status" = $2, "updated_at" = NOW() WHERE "video_id" = $1 AND "status" = 'IN_PROGRESS'`, [videoId, data.uploadStatus]);
    }
    return updated;
  }

  @UseGuards(AuthGuard)
  @Post(':id/restore')
  async restore(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const videoId = input(identifier, id);
    const video = await this.db.queryOne<VideoAssetRow>(
      `SELECT "id", "course_id" AS "courseId", "lesson_id" AS "lessonId", "duration"
       FROM "video_assets" WHERE "id" = $1`,
      [videoId]
    );
    if (!video) throw new NotFoundException('Video not found');
    await courseAccess(this.db, actor, video.courseId);

    const lessonExists = await this.db.queryOne<{ id: string }>(
      `SELECT "id" FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2`,
      [video.lessonId, video.courseId]
    );
    if (!lessonExists) {
      throw new ConflictException('The lesson linked to this video was removed. Recreate the lesson or upload to another lesson.');
    }

    await this.db.execute(
      `UPDATE "video_assets" SET "deleted_at" = NULL, "deleted_by" = NULL, "updated_at" = NOW() WHERE "id" = $1`,
      [videoId]
    );
    if (video.duration && video.duration >= 1) {
      await this.db.execute(`UPDATE "Lesson" SET "duration" = $2 WHERE "id" = $1`, [video.lessonId, Math.round(video.duration)]);
    }
    return { restored: true, id: videoId, lessonId: video.lessonId };
  }

  @UseGuards(AuthGuard)
  @Delete(':id')
  async remove(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Query('permanent') permanent?: string,
    @Query('deleteFromDrive') deleteFromDrive?: string
  ) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const videoId = input(identifier, id);
    const video = await this.db.queryOne<VideoAssetRow>(
      `SELECT "id", "course_id" AS "courseId", "google_drive_file_id" AS "googleDriveFileId" FROM "video_assets" WHERE "id" = $1`,
      [videoId]
    );
    if (!video) throw new NotFoundException('Video not found');
    await courseAccess(this.db, actor, video.courseId);

    const isPermanent = permanent === '1' || permanent === 'true';
    const forceDrive = deleteFromDrive === '1' || deleteFromDrive === 'true';
    if (!isPermanent) {
      await this.db.execute(
        `UPDATE "video_assets" SET "deleted_at" = NOW(), "deleted_by" = $2, "updated_at" = NOW() WHERE "id" = $1`,
        [videoId, actor.id]
      );
      return { deleted: true, trashed: true, permanent: false, id: videoId, removedFromDrive: false };
    }

    let removedFromDrive = false;
    if (video.googleDriveFileId) {
      try {
        const account = await this.drive.getActiveAccount(true);
        removedFromDrive = await this.deleteDriveFileIfOwned(account, videoId, video.googleDriveFileId, forceDrive);
      } catch {}
    }
    await this.db.execute(`DELETE FROM "video_assets" WHERE "id" = $1`, [videoId]);
    return { deleted: true, trashed: false, permanent: true, id: videoId, removedFromDrive };
  }

  @UseGuards(AuthGuard)
  @Post(':id/publish')
  async publish(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const videoId = input(identifier, id);
    const video = await this.db.queryOne<VideoAssetRow>(
      `SELECT "id", "course_id" AS "courseId", "upload_status" AS "uploadStatus" FROM "video_assets" WHERE "id" = $1`,
      [videoId]
    );
    if (!video) throw new NotFoundException('Video not found');
    await courseAccess(this.db, actor, video.courseId);
    if (video.uploadStatus !== 'COMPLETED') throw new ConflictException('Upload must complete before publishing');
    return this.db.queryOne(
      `UPDATE "video_assets" SET "publication_status" = 'PUBLISHED', "updated_at" = NOW() WHERE "id" = $1
       RETURNING "id", "publication_status" AS "publicationStatus"`,
      [videoId]
    );
  }

  @UseGuards(AuthGuard)
  @Post(':id/progress')
  async saveProgress(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    const videoId = input(identifier, id);
    const video = await this.db.queryOne<VideoAssetRow & { lessonDuration: number | null }>(
      `SELECT v."id", v."course_id" AS "courseId", v."lesson_id" AS "lessonId", v."duration",
              v."upload_status" AS "uploadStatus", v."publication_status" AS "publicationStatus",
              l."duration" AS "lessonDuration"
       FROM "video_assets" v
       LEFT JOIN "Lesson" l ON l."id" = v."lesson_id"
       WHERE v."id" = $1`,
      [videoId]
    );
    if (!video) throw new NotFoundException('Video not found');
    await this.assertVideoReadAccess(actor, video);

    const data = input(z.object({
      playbackPosition: z.number().min(0),
      watchedDuration: z.number().min(0).optional(),
      duration: z.number().min(0).optional(),
      completed: z.boolean().optional()
    }), body);

    const detectedDuration = data.duration && Number.isFinite(data.duration) && data.duration >= 1
      ? Math.min(86400, Math.round(data.duration))
      : null;
    if (detectedDuration) {
      if (video.duration !== detectedDuration) {
        await this.db.execute(`UPDATE "video_assets" SET "duration" = $2, "updated_at" = NOW() WHERE "id" = $1`, [videoId, detectedDuration]);
      }
      if (video.lessonDuration !== detectedDuration) {
        await this.db.execute(`UPDATE "Lesson" SET "duration" = $2 WHERE "id" = $1`, [video.lessonId, detectedDuration]);
      }
    }

    const effectiveDuration = detectedDuration ?? (video.duration ?? 0);
    const pct = data.completed
      ? 100
      : effectiveDuration > 0
        ? Math.min(100, Math.round(((data.watchedDuration ?? data.playbackPosition) / effectiveDuration) * 100))
        : 0;
    const isCompleted = Boolean(data.completed || pct >= 90);

    const row = await this.db.queryOne(
      `INSERT INTO "video_progress" ("id", "student_id", "video_id", "playback_position", "watched_duration", "completion_percentage", "is_completed", "last_watched_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT ("student_id", "video_id") DO UPDATE SET
         "playback_position" = EXCLUDED."playback_position",
         "watched_duration" = GREATEST("video_progress"."watched_duration", EXCLUDED."watched_duration"),
         "completion_percentage" = GREATEST("video_progress"."completion_percentage", EXCLUDED."completion_percentage"),
         "is_completed" = ("video_progress"."is_completed" OR EXCLUDED."is_completed"),
         "last_watched_at" = NOW()
       RETURNING "playback_position" AS "playbackPosition", "watched_duration" AS "watchedDuration", "completion_percentage" AS "completionPercentage", "is_completed" AS "isCompleted", "last_watched_at" AS "lastWatchedAt"`,
      [randomUUID(), actor.id, videoId, data.playbackPosition, data.watchedDuration ?? data.playbackPosition, pct, isCompleted]
    );

    if (has(actor, 'STUDENT') && isCompleted) {
      await this.db.execute(
        `INSERT INTO "Progress" ("id", "lessonId", "userId", "position", "coverage", "completed", "updatedAt")
         VALUES ($1, $2, $3, $4, '[]'::jsonb, TRUE, NOW())
         ON CONFLICT ("lessonId", "userId") DO UPDATE SET
           "position" = GREATEST("Progress"."position", EXCLUDED."position"),
           "completed" = TRUE,
           "updatedAt" = NOW()`,
        [randomUUID(), video.lessonId, actor.id, Math.floor(data.playbackPosition)]
      );
    }

    return row;
  }

  @UseGuards(AuthGuard)
  @Get(':id/progress')
  async getProgress(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    const videoId = input(identifier, id);
    const video = await this.db.queryOne<VideoAssetRow>(
      `SELECT "id", "course_id" AS "courseId", "upload_status" AS "uploadStatus", "publication_status" AS "publicationStatus" FROM "video_assets" WHERE "id" = $1`,
      [videoId]
    );
    if (!video) throw new NotFoundException('Video not found');
    await this.assertVideoReadAccess(actor, video);
    const row = await this.db.queryOne(
      `SELECT "playback_position" AS "playbackPosition", "watched_duration" AS "watchedDuration",
              "completion_percentage" AS "completionPercentage", "is_completed" AS "isCompleted", "last_watched_at" AS "lastWatchedAt"
       FROM "video_progress" WHERE "student_id" = $1 AND "video_id" = $2`,
      [actor.id, videoId]
    );
    return row ?? { playbackPosition: 0, watchedDuration: 0, completionPercentage: 0, isCompleted: false, lastWatchedAt: null };
  }
}

type CourseDocumentRow = {
  id: string;
  storageAccountId: string;
  courseId: string;
  lessonId: string | null;
  googleDriveFileId: string;
  googleDriveFolderId: string | null;
  title: string;
  fileName: string;
  fileSize: string;
  mimeType: string;
  sourceType?: string;
  sortOrder?: number | null;
  uploadedBy: string;
  createdAt: Date;
};

type DocumentUploadToken = {
  uid: string;
  docId: string;
  aid: string;
  cid: string;
  lid: string | null;
  fid: string;
  sid: string;
  title: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
};

@Controller('documents')
export class DocumentsController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(GoogleDriveService) private readonly drive: GoogleDriveService
  ) {}

  private async assertDocReadAccess(actor: Actor, courseId: string) {
    if (has(actor, 'STUDENT')) {
      const enrolled = await this.db.queryOne<{ id: string }>(
        `SELECT e."id" FROM "Enrollment" e
         JOIN "Course" c ON c."id" = e."courseId"
         WHERE e."courseId" = $1 AND e."userId" = $2 AND c."status" IN ('PUBLISHED', 'ACTIVE', 'COMPLETED')
         LIMIT 1`,
        [courseId, actor.id]
      );
      if (!enrolled) throw new ForbiddenException('Enroll in this course to read its notes.');
      return;
    }
    await courseAccess(this.db, actor, courseId);
  }

  @UseGuards(AuthGuard)
  @Get('course/:courseId')
  async listByCourse(@Req() req: AuthRequest, @Param('courseId') courseId: string) {
    const actor = userFrom(req);
    const cid = input(identifier, courseId);
    await this.assertDocReadAccess(actor, cid);
    const rows = await this.db.queryAll<CourseDocumentRow>(
      `SELECT "id", "storage_account_id" AS "storageAccountId", "course_id" AS "courseId",
              "lesson_id" AS "lessonId", "google_drive_file_id" AS "googleDriveFileId",
              "google_drive_folder_id" AS "googleDriveFolderId", "title", "file_name" AS "fileName",
              "file_size"::text AS "fileSize", "mime_type" AS "mimeType",
              "source_type" AS "sourceType", "sort_order" AS "sortOrder",
              "uploaded_by" AS "uploadedBy", "created_at" AS "createdAt"
       FROM "course_documents"
       WHERE "course_id" = $1 AND "deleted_at" IS NULL
       ORDER BY COALESCE("sort_order", 1000000) ASC, "created_at" DESC`,
      [cid]
    );
    if (rows.length > 0) this.drive.warmActiveToken();
    const expiresIn = Number(process.env.PLAYBACK_URL_EXPIRY_SECONDS ?? 3600);
    return rows.map(r => ({
      id: r.id,
      courseId: r.courseId,
      lessonId: r.lessonId,
      title: r.title,
      fileName: r.fileName,
      fileSize: Number(r.fileSize),
      mimeType: r.mimeType,
      sourceType: r.sourceType ?? 'UPLOADED',
      sortOrder: r.sortOrder ?? null,
      createdAt: r.createdAt,
      ...(req.sessionId ? {
        viewUrl: `/api/documents/${r.id}/stream?ticket=${encodeURIComponent(createStreamTicket(actor.id, req.sessionId, r.id, expiresIn))}`
      } : {})
    }));
  }

  @UseGuards(AuthGuard)
  @Get('course/:courseId/trash')
  async listTrashedByCourse(@Req() req: AuthRequest, @Param('courseId') courseId: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const cid = input(identifier, courseId);
    await courseAccess(this.db, actor, cid);
    const rows = await this.db.queryAll<CourseDocumentRow & { deletedAt: Date | null }>(
      `SELECT "id", "storage_account_id" AS "storageAccountId", "course_id" AS "courseId",
              "lesson_id" AS "lessonId", "google_drive_file_id" AS "googleDriveFileId",
              "google_drive_folder_id" AS "googleDriveFolderId", "title", "file_name" AS "fileName",
              "file_size"::text AS "fileSize", "mime_type" AS "mimeType",
              "source_type" AS "sourceType", "sort_order" AS "sortOrder", "deleted_at" AS "deletedAt",
              "uploaded_by" AS "uploadedBy", "created_at" AS "createdAt"
       FROM "course_documents"
       WHERE "course_id" = $1 AND "deleted_at" IS NOT NULL
       ORDER BY "deleted_at" DESC`,
      [cid]
    );
    return rows.map(r => ({
      id: r.id,
      courseId: r.courseId,
      lessonId: r.lessonId,
      title: r.title,
      fileName: r.fileName,
      fileSize: Number(r.fileSize),
      mimeType: r.mimeType,
      sourceType: r.sourceType ?? 'UPLOADED',
      deletedAt: r.deletedAt,
      createdAt: r.createdAt
    }));
  }

  @UseGuards(AuthGuard)
  @Post('link-drive')
  async linkDriveDocument(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      courseId: identifier,
      lessonId: identifier.optional().nullable(),
      fileIdOrUrl: z.string().min(3).max(600),
      title: z.string().trim().min(1).max(200).optional()
    }), body);
    await courseAccess(this.db, actor, data.courseId);
    if (data.lessonId) {
      const lesson = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2 LIMIT 1`,
        [data.lessonId, data.courseId]
      );
      if (!lesson) throw new NotFoundException('Lesson not found in this course');
    }

    const fileId = extractDriveFileId(data.fileIdOrUrl);
    if (!fileId) {
      throw new BadRequestException('Provide a valid Google Drive file URL or file ID.');
    }

    const account = await this.drive.getActiveAccount(true);
    const meta = await this.drive.getFileMetadata(account, fileId);
    const mimeType = meta.mimeType || 'application/pdf';
    if (mimeType === 'application/vnd.google-apps.folder') {
      throw new BadRequestException('Selected Google Drive item is a folder. Open the folder and select a PDF file.');
    }
    const fileName = meta.name || `drive-notes-${fileId}.pdf`;
    if (mimeType !== 'application/pdf' && !/\.pdf$/i.test(fileName)) {
      throw new BadRequestException(`Unsupported Drive document format (${mimeType}). Select a PDF file.`);
    }

    const fileSize = Math.max(0, Math.round(Number(meta.size || 0)));
    const resolvedTitle = (data.title?.trim() || fileName.replace(/\.pdf$/i, '') || 'Course Notes').slice(0, 200);
    const folderId = meta.parents?.[0] ?? null;
    const docId = randomUUID();
    const nextOrder = await this.db.queryOne<{ nextSort: number }>(
      `SELECT (COALESCE(MIN("sort_order"), 1) - 1)::int AS "nextSort" FROM "course_documents" WHERE "course_id" = $1`,
      [data.courseId]
    );

    await this.db.execute(
      `INSERT INTO "course_documents" (
         "id", "storage_account_id", "course_id", "lesson_id", "google_drive_file_id",
         "google_drive_folder_id", "title", "file_name", "file_size", "mime_type", "source_type", "sort_order", "uploaded_by"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'application/pdf', 'LINKED', $10, $11)`,
      [docId, account.id, data.courseId, data.lessonId ?? null, fileId, folderId, resolvedTitle, fileName, String(fileSize), nextOrder?.nextSort ?? 0, actor.id]
    );

    return {
      id: docId,
      courseId: data.courseId,
      lessonId: data.lessonId ?? null,
      title: resolvedTitle,
      fileName,
      fileSize,
      mimeType: 'application/pdf',
      sourceType: 'LINKED',
      viewUrl: req.sessionId ? `/api/documents/${docId}/stream?ticket=${encodeURIComponent(createStreamTicket(actor.id, req.sessionId, docId, 3600))}` : undefined
    };
  }

  @UseGuards(AuthGuard)
  @Post('reorder')
  async reorderDocuments(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      courseId: identifier,
      documentIds: z.array(identifier).min(1).max(300).optional(),
      documentId: identifier.optional(),
      direction: z.enum(['up', 'down']).optional()
    }), body);
    if (!data.documentIds && !(data.documentId && data.direction)) {
      throw new BadRequestException('Provide documentIds or documentId with direction');
    }
    await courseAccess(this.db, actor, data.courseId);

    const rows = await this.db.queryAll<{ id: string }>(
      `SELECT "id" FROM "course_documents" WHERE "course_id" = $1 ORDER BY COALESCE("sort_order", 1000000) ASC, "created_at" DESC`,
      [data.courseId]
    );
    let orderedIds = rows.map(r => r.id);
    if (data.documentIds) {
      const valid = new Set(orderedIds);
      const picked = new Set(data.documentIds);
      orderedIds = [...data.documentIds.filter(id => valid.has(id)), ...orderedIds.filter(id => !picked.has(id))];
    } else if (data.documentId && data.direction) {
      const idx = orderedIds.indexOf(data.documentId);
      if (idx === -1) throw new NotFoundException('Document not found in this course');
      const [item] = orderedIds.splice(idx, 1);
      const target = data.direction === 'up' ? Math.max(0, idx - 1) : Math.min(orderedIds.length, idx + 1);
      orderedIds.splice(target, 0, item);
    }

    if (orderedIds.length > 0) {
      await this.db.execute(
        `UPDATE "course_documents" AS d SET "sort_order" = v."pos"
         FROM UNNEST($1::text[], $2::int[]) AS v("id", "pos")
         WHERE d."id" = v."id" AND d."course_id" = $3`,
        [orderedIds, orderedIds.map((_, i) => i + 1), data.courseId]
      );
    }
    return { documentIds: orderedIds };
  }

  @UseGuards(AuthGuard)
  @Post('upload/init')
  async initUpload(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      courseId: identifier,
      lessonId: identifier.optional(),
      title: z.string().trim().min(1).max(200),
      fileName: z.string().min(1).max(255),
      fileSize: z.number().int().min(1).max(maxUploadBytes()),
      mimeType: z.enum(['application/pdf'])
    }), body);
    await courseAccess(this.db, actor, data.courseId);
    if (data.lessonId) {
      const lesson = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2 LIMIT 1`,
        [data.lessonId, data.courseId]
      );
      if (!lesson) throw new NotFoundException('Lesson not found in this course');
    }

    const originHeader = resolveBrowserOrigin(req);
    const account = await this.drive.getActiveAccount(true);
    const { folderId } = await this.drive.ensureCourseFolderPath(account, data.courseId, 'Notes');
    const initRes = await this.drive.driveFetch(
      account,
      `${GOOGLE_DRIVE_UPLOAD_API}?uploadType=resumable&fields=id,name,size,mimeType`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': data.mimeType,
          'X-Upload-Content-Length': String(data.fileSize),
          ...(originHeader ? { Origin: originHeader } : {})
        },
        body: JSON.stringify({
          name: data.fileName,
          mimeType: data.mimeType,
          parents: [folderId],
          description: data.title
        })
      }
    );
    const sessionUri = initRes.headers.get('location');
    if (!initRes.ok || !sessionUri) {
      throw new ServiceUnavailableException(`Failed to initiate Google Drive document upload (HTTP ${initRes.status})`);
    }

    const docId = randomUUID();
    const tokenPayload: DocumentUploadToken = {
      uid: actor.id,
      docId,
      aid: account.id,
      cid: data.courseId,
      lid: data.lessonId ?? null,
      fid: folderId,
      sid: sessionUri,
      title: data.title,
      fileName: data.fileName,
      fileSize: data.fileSize,
      mimeType: data.mimeType
    };
    return {
      documentId: docId,
      uploadToken: encryptSecret(JSON.stringify(tokenPayload)),
      chunkSize: CHUNK_SIZE_BYTES,
      directUploadUrl: sessionUri,
      directChunkSize: DIRECT_CHUNK_SIZE_BYTES
    };
  }

  @UseGuards(AuthGuard)
  @Patch('upload/:id/chunk')
  async uploadChunk(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const docId = input(identifier, id);
    const rawToken = req.headers['x-upload-token'];
    if (typeof rawToken !== 'string' || !rawToken) throw new BadRequestException('Missing x-upload-token');

    let payload: DocumentUploadToken;
    try {
      payload = JSON.parse(decryptSecret(rawToken)) as DocumentUploadToken;
    } catch {
      throw new BadRequestException('Invalid document upload token');
    }
    if (payload.uid !== actor.id || payload.docId !== docId) throw new ForbiddenException();
    await courseAccess(this.db, actor, payload.cid);

    const contentRange = req.headers['content-range'];
    const contentLength = req.headers['content-length'];
    if (typeof contentRange !== 'string' || !/^bytes \d+-\d+\/\d+$/.test(contentRange)) {
      throw new BadRequestException('Valid Content-Range header (bytes start-end/total) is required');
    }
    const endByte = Number(contentRange.split(' ')[1].split('/')[0].split('-')[1]);

    const ac = new AbortController();
    req.on('close', () => {
      if (!req.complete) ac.abort();
    });

    const putRes = await fetch(payload.sid, {
      method: 'PUT',
      headers: {
        'Content-Range': contentRange,
        ...(contentLength ? { 'Content-Length': String(contentLength) } : {}),
        'Content-Type': payload.mimeType
      },
      body: req as unknown as BodyInit,
      // @ts-expect-error Node 22 fetch requires duplex: 'half' for streaming bodies
      duplex: 'half',
      signal: ac.signal
    });

    if (putRes.status === 308) {
      return { documentId: docId, status: 'IN_PROGRESS', uploadedBytes: endByte + 1 };
    }
    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => '');
      throw new ServiceUnavailableException(`Document chunk upload failed (${putRes.status}): ${errText.slice(0, 180)}`);
    }

    const fileJson = (await putRes.json().catch(() => ({}))) as { id?: string };
    if (!fileJson.id) throw new ServiceUnavailableException('Google Drive did not return document file id');

    await this.db.execute(
      `INSERT INTO "course_documents" (
         "id", "storage_account_id", "course_id", "lesson_id", "google_drive_file_id",
         "google_drive_folder_id", "title", "file_name", "file_size", "mime_type", "uploaded_by"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT ("id") DO UPDATE SET "google_drive_file_id" = EXCLUDED."google_drive_file_id"`,
      [docId, payload.aid, payload.cid, payload.lid, fileJson.id, payload.fid, payload.title, payload.fileName, String(payload.fileSize), payload.mimeType, actor.id]
    );
    return {
      documentId: docId,
      status: 'COMPLETED',
      title: payload.title,
      viewUrl: req.sessionId ? `/api/documents/${docId}/stream?ticket=${encodeURIComponent(createStreamTicket(actor.id, req.sessionId, docId, 3600))}` : undefined
    };
  }

  @UseGuards(AuthGuard)
  @Post('upload/:id/complete')
  async completeUpload(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const docId = input(identifier, id);
    const data = input(z.object({
      uploadToken: z.string().min(10),
      googleDriveFileId: z.string().trim().min(1).max(255)
    }), body);
    let payload: DocumentUploadToken;
    try {
      payload = JSON.parse(decryptSecret(data.uploadToken)) as DocumentUploadToken;
    } catch {
      throw new BadRequestException('Invalid document upload token');
    }
    if (payload.uid !== actor.id || payload.docId !== docId) throw new ForbiddenException();
    await courseAccess(this.db, actor, payload.cid);
    const account = await this.drive.getActiveAccount(true);
    await this.drive.getFileMetadata(account, data.googleDriveFileId);
    await this.db.execute(
      `INSERT INTO "course_documents" (
         "id", "storage_account_id", "course_id", "lesson_id", "google_drive_file_id",
         "google_drive_folder_id", "title", "file_name", "file_size", "mime_type", "uploaded_by"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT ("id") DO UPDATE SET "google_drive_file_id" = EXCLUDED."google_drive_file_id"`,
      [docId, payload.aid, payload.cid, payload.lid, data.googleDriveFileId, payload.fid, payload.title, payload.fileName, String(payload.fileSize), payload.mimeType, actor.id]
    );
    return {
      documentId: docId,
      status: 'COMPLETED',
      title: payload.title,
      viewUrl: req.sessionId ? `/api/documents/${docId}/stream?ticket=${encodeURIComponent(createStreamTicket(actor.id, req.sessionId, docId, 3600))}` : undefined
    };
  }

  @Get(':id/stream')
  async stream(@Req() req: AuthRequest, @Param('id') id: string, @Res() res: Response) {
    const docId = input(identifier, id);
    const [actor, doc] = await Promise.all([
      authenticateStreamRequest(this.db, req, docId),
      this.db.queryOne<CourseDocumentRow>(
        `SELECT "id", "course_id" AS "courseId", "google_drive_file_id" AS "googleDriveFileId",
                "title", "mime_type" AS "mimeType"
         FROM "course_documents" WHERE "id" = $1 AND "deleted_at" IS NULL`,
        [docId]
      )
    ]);
    if (!doc || !doc.googleDriveFileId) throw new NotFoundException('Document not found');
    const [, account] = await Promise.all([
      this.assertDocReadAccess(actor, doc.courseId),
      this.drive.getActiveAccount(true)
    ]);
    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });
    const hasTicket = typeof req.query?.ticket === 'string';
    await this.drive.streamDriveFile(
      account,
      doc.googleDriveFileId,
      req.headers.range,
      res,
      ac.signal,
      hasTicket,
      { contentType: 'application/pdf', inlineFilename: `${doc.title}.pdf` }
    );
  }

  @UseGuards(AuthGuard)
  @Patch(':id')
  async updateDocument(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const docId = input(identifier, id);
    const doc = await this.db.queryOne<CourseDocumentRow>(
      `SELECT "id", "course_id" AS "courseId" FROM "course_documents" WHERE "id" = $1`,
      [docId]
    );
    if (!doc) throw new NotFoundException('Document not found');
    await courseAccess(this.db, actor, doc.courseId);
    const data = input(z.object({
      title: z.string().trim().min(1).max(200).optional(),
      lessonId: identifier.nullable().optional()
    }), body);
    if (data.lessonId) {
      const lesson = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2`,
        [data.lessonId, doc.courseId]
      );
      if (!lesson) throw new BadRequestException('Lesson does not belong to this course');
    }
    return this.db.queryOne(
      `UPDATE "course_documents"
       SET "title" = COALESCE($2, "title"),
           "lesson_id" = CASE WHEN $3::boolean THEN $4 ELSE "lesson_id" END
       WHERE "id" = $1
       RETURNING "id", "course_id" AS "courseId", "lesson_id" AS "lessonId", "title"`,
      [docId, data.title ?? null, data.lessonId !== undefined, data.lessonId ?? null]
    );
  }

  @UseGuards(AuthGuard)
  @Post(':id/restore')
  async restoreDocument(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const docId = input(identifier, id);
    const doc = await this.db.queryOne<CourseDocumentRow>(
      `SELECT "id", "course_id" AS "courseId", "lesson_id" AS "lessonId" FROM "course_documents" WHERE "id" = $1`,
      [docId]
    );
    if (!doc) throw new NotFoundException('Document not found');
    await courseAccess(this.db, actor, doc.courseId);
    let resolvedLessonId = doc.lessonId;
    if (resolvedLessonId) {
      const exists = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "Lesson" WHERE "id" = $1 AND "courseId" = $2`,
        [resolvedLessonId, doc.courseId]
      );
      if (!exists) resolvedLessonId = null;
    }
    await this.db.execute(
      `UPDATE "course_documents" SET "deleted_at" = NULL, "deleted_by" = NULL, "lesson_id" = $2 WHERE "id" = $1`,
      [docId, resolvedLessonId]
    );
    return { restored: true, id: docId, lessonId: resolvedLessonId };
  }

  @UseGuards(AuthGuard)
  @Delete(':id')
  async remove(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Query('permanent') permanent?: string,
    @Query('deleteFromDrive') deleteFromDrive?: string
  ) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const docId = input(identifier, id);
    const doc = await this.db.queryOne<CourseDocumentRow>(
      `SELECT "id", "course_id" AS "courseId", "google_drive_file_id" AS "googleDriveFileId", "source_type" AS "sourceType"
       FROM "course_documents" WHERE "id" = $1`,
      [docId]
    );
    if (!doc) throw new NotFoundException('Document not found');
    await courseAccess(this.db, actor, doc.courseId);

    const isPermanent = permanent === '1' || permanent === 'true';
    const forceDrive = deleteFromDrive === '1' || deleteFromDrive === 'true';
    if (!isPermanent) {
      await this.db.execute(
        `UPDATE "course_documents" SET "deleted_at" = NOW(), "deleted_by" = $2 WHERE "id" = $1`,
        [docId, actor.id]
      );
      return { deleted: true, trashed: true, permanent: false, id: docId, removedFromDrive: false };
    }

    let removedFromDrive = false;
    if (doc.googleDriveFileId && ((doc.sourceType ?? 'UPLOADED') === 'UPLOADED' || forceDrive)) {
      const otherRef = await this.db.queryOne<{ id: string }>(
        `SELECT "id" FROM "course_documents" WHERE "google_drive_file_id" = $1 AND "id" <> $2 LIMIT 1`,
        [doc.googleDriveFileId, docId]
      );
      if (!otherRef) {
        try {
          const account = await this.drive.getActiveAccount(true);
          await this.drive.driveFetch(account, `${GOOGLE_DRIVE_API}/files/${encodeURIComponent(doc.googleDriveFileId)}`, { method: 'DELETE' });
          removedFromDrive = true;
        } catch {}
      }
    }
    await this.db.execute(`DELETE FROM "course_documents" WHERE "id" = $1`, [docId]);
    return { deleted: true, trashed: false, permanent: true, id: docId, removedFromDrive };
  }
}

@Module({
  controllers: [GoogleOAuthCallbackController, StorageManagementController, VideosController, DocumentsController],
  providers: [GoogleDriveService],
  exports: [GoogleDriveService]
})
export class GoogleDriveModule {}
