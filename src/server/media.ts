import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, Injectable, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { AuthGuard, AuthRequest } from './auth';
import { canCreate, courseAccess, Db, identifier, input, userFrom } from './core';
import type { MediaState } from './types';

interface Provider {
  upload(key: string, mime: string, bytes: number): Promise<string>;
  playback(key: string): Promise<string>;
  size(key: string): Promise<number>;
  remove(key: string): Promise<void>;
}
const uploadTtl = () => Number(process.env.UPLOAD_URL_EXPIRY_SECONDS ?? 900);
const playbackTtl = () => Number(process.env.PLAYBACK_URL_EXPIRY_SECONDS ?? 3600);

class BackblazeStorageProvider implements Provider {
  private readonly bucket = process.env.B2_BUCKET_NAME!;
  private readonly client = new S3Client({
    region: process.env.B2_REGION!, endpoint: process.env.B2_ENDPOINT!,
    credentials: { accessKeyId: process.env.B2_KEY_ID!, secretAccessKey: process.env.B2_APPLICATION_KEY! },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED'
  });
  upload(key: string, mime: string, bytes: number) {
    return getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: mime, ContentLength: bytes }), { expiresIn: uploadTtl(), signableHeaders: new Set(['content-type', 'content-length']) });
  }
  playback(key: string) {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: playbackTtl() });
  }
  async size(key: string) {
    return (await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))).ContentLength ?? -1;
  }
  async remove(key: string) { await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })); }
}

class LocalStorageProvider implements Provider {
  path(key: string) { return resolve(process.env.LOCAL_STORAGE_PATH!, key); }
  private async url(key: string, action: string, ttl: number) {
    const ticket = jwt.sign({ key, action }, process.env.JWT_ACCESS_SECRET!, { audience: 'nexus-local-media', expiresIn: ttl });
    return process.env.MEDIA_SERVER_URL!.replace(/\/$/, '') + '/api/media/local/' + action + '?ticket=' + encodeURIComponent(ticket);
  }
  upload(key: string) { return this.url(key, 'upload', uploadTtl()); }
  playback(key: string) { return this.url(key, 'play', playbackTtl()); }
  async size(key: string) { return (await stat(this.path(key))).size; }
  async remove(key: string) { await rm(this.path(key), { force: true }); }
}

@Injectable()
export class Storage {
  readonly local = new LocalStorageProvider();
  private readonly backblaze = process.env.B2_KEY_ID ? new BackblazeStorageProvider() : undefined;
  provider(name: string): Provider {
    if (name === 'local' && process.env.LOCAL_STORAGE_PATH && process.env.MEDIA_SERVER_URL) return this.local;
    if (name === 'backblaze' && this.backblaze) return this.backblaze;
    throw new ConflictException('Storage provider is unavailable');
  }
}

type MediaRow = {
  id: string;
  courseId: string;
  lessonId: string | null;
  key: string;
  name: string;
  provider: string;
  mime: string;
  bytes: string;
  state: MediaState;
  expiresAt: Date;
};

@Controller('media')
export class MediaController {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Storage) private readonly storage: Storage) {}

  @Post('upload-url')
  @UseGuards(AuthGuard)
  async reserve(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const data = input(z.object({
      courseId: identifier,
      lessonId: identifier,
      name: z.string().min(1).max(250),
      mime: z.enum(['video/mp4', 'application/pdf', 'text/vtt']),
      bytes: z.number().int().min(1).max(Number(process.env.MAX_VIDEO_UPLOAD_MB ?? 500) * 1024 * 1024)
    }), body);
    await courseAccess(this.db, actor, data.courseId);
    const allowedStatuses = data.mime === 'video/mp4' ? ['DRAFT', 'PUBLISHED', 'ACTIVE'] : ['DRAFT'];
    const lesson = await this.db.queryOne<{ id: string }>(
      `SELECT l."id" FROM "Lesson" l JOIN "Course" c ON c."id" = l."courseId"
       WHERE l."id" = $1 AND l."courseId" = $2 AND c."status"::text = ANY($3) LIMIT 1`,
      [data.lessonId, data.courseId, allowedStatuses]
    );
    if (!lesson) throw new BadRequestException('This lesson does not accept this upload in its current course status');
    const provider = process.env.STORAGE_PROVIDER!;
    const key = 'nexus-lms/courses/' + data.courseId + '/' + (data.mime === 'video/mp4' ? 'videos' : data.mime === 'text/vtt' ? 'captions' : 'documents') + '/' + randomUUID();
    const row = await this.db.transaction(async tx => {
      await tx.query(`SELECT pg_advisory_xact_lock(892041)`);
      const sumRow = await tx.queryOne<{ total: string | null }>(
        `SELECT COALESCE(SUM("bytes"), 0)::text AS "total" FROM "Media" WHERE "state" IN ('PENDING', 'READY')`
      );
      if (BigInt(sumRow?.total ?? '0') + BigInt(data.bytes) > BigInt(process.env.STORAGE_MAX_BYTES ?? 6000000000)) {
        throw new ConflictException('Storage quota exceeded');
      }
      const mediaId = randomUUID();
      await tx.execute(
        `INSERT INTO "Media" ("id", "courseId", "lessonId", "key", "name", "provider", "mime", "bytes", "state", "expiresAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', $9)`,
        [mediaId, data.courseId, data.lessonId, key, data.name, provider, data.mime, data.bytes.toString(), new Date(Date.now() + uploadTtl() * 1000)]
      );
      return { id: mediaId };
    });
    return { id: row.id, url: await this.storage.provider(provider).upload(key, data.mime, data.bytes) };
  }

  @Post('complete-upload')
  @UseGuards(AuthGuard)
  async complete(@Req() req: AuthRequest, @Body() body: unknown) {
    const actor = userFrom(req);
    if (!canCreate(actor)) throw new ForbiddenException();
    const { id, duration } = input(z.object({ id: identifier, duration: z.number().min(1).max(86400).optional() }), body);
    const media = await this.db.queryOne<MediaRow>(`SELECT * FROM "Media" WHERE "id" = $1`, [id]);
    if (!media) throw new ForbiddenException();
    await courseAccess(this.db, actor, media.courseId);
    const syncLessonDuration = async () => {
      if (media.lessonId && duration && Number.isFinite(duration)) {
        await this.db.execute(`UPDATE "Lesson" SET "duration" = $2 WHERE "id" = $1`, [media.lessonId, Math.min(86400, Math.max(1, Math.round(duration)))]);
      }
    };
    if (media.state === 'READY') {
      await syncLessonDuration();
      return { id };
    }
    if (media.state !== 'PENDING' || new Date(media.expiresAt) <= new Date()) throw new ConflictException('Upload reservation expired');
    const size = await this.storage.provider(media.provider).size(media.key).catch(() => -1);
    if (size < 0 || BigInt(size) !== BigInt(media.bytes)) throw new BadRequestException('Uploaded size does not match the reservation');
    const count = await this.db.execute(
      `UPDATE "Media" SET "state" = 'READY' WHERE "id" = $1 AND "state" = 'PENDING' AND "expiresAt" > $2`,
      [id, new Date()]
    );
    if (!count) throw new ConflictException('Reservation changed');
    await syncLessonDuration();
    return { id };
  }

  @Get(':id/playback-url')
  @UseGuards(AuthGuard)
  async playback(@Req() req: AuthRequest, @Param('id') id: string) {
    const media = await this.db.queryOne<MediaRow>(`SELECT * FROM "Media" WHERE "id" = $1 AND "state" = 'READY' LIMIT 1`, [id]);
    if (!media) throw new ForbiddenException();
    await courseAccess(this.db, userFrom(req), media.courseId);
    return { url: await this.storage.provider(media.provider).playback(media.key), expiresIn: playbackTtl() };
  }

  private async localMedia(ticket: string, action: string) {
    if (!process.env.LOCAL_STORAGE_PATH || !process.env.MEDIA_SERVER_URL) throw new ForbiddenException();
    let key: string;
    try {
      const claims = jwt.verify(ticket, process.env.JWT_ACCESS_SECRET!, { algorithms: ['HS256'], audience: 'nexus-local-media' });
      if (typeof claims === 'string' || claims.action !== action || typeof claims.key !== 'string') throw new Error();
      key = claims.key;
    } catch { throw new ForbiddenException(); }
    const row = action === 'upload'
      ? await this.db.queryOne<MediaRow>(
          `SELECT * FROM "Media" WHERE "key" = $1 AND "provider" = 'local' AND "state" = 'PENDING' AND "expiresAt" > $2 LIMIT 1`,
          [key, new Date()]
        )
      : await this.db.queryOne<MediaRow>(
          `SELECT * FROM "Media" WHERE "key" = $1 AND "provider" = 'local' AND "state" = 'READY' LIMIT 1`,
          [key]
        );
    if (!row) throw new ForbiddenException();
    return row;
  }

  @Put('local/upload')
  async localUpload(@Req() req: Request, @Query('ticket') ticket: string) {
    const media = await this.localMedia(ticket, 'upload');
    const expectedBytes = BigInt(media.bytes);
    if (req.headers['content-type'] !== media.mime || req.headers['content-length'] !== expectedBytes.toString()) {
      throw new BadRequestException('Upload headers do not match');
    }
    const destination = this.storage.local.path(media.key);
    const temporary = destination + '.' + randomUUID() + '.part';
    let bytes = 0;
    await mkdir(dirname(destination), { recursive: true });
    try {
      await pipeline(req, new Transform({ transform(chunk, _encoding, done) {
        bytes += chunk.length;
        if (BigInt(bytes) > expectedBytes) done(new Error('Upload exceeds reservation'));
        else done(null, chunk);
      } }), createWriteStream(temporary, { flags: 'wx' }));
      if (BigInt(bytes) !== expectedBytes) throw new BadRequestException('Incomplete upload');
      await rename(temporary, destination);
    } finally { await rm(temporary, { force: true }); }
    return { ok: true };
  }

  @Get('local/play')
  async localPlay(@Query('ticket') ticket: string, @Res() res: Response) {
    const media = await this.localMedia(ticket, 'play');
    res.type(media.mime).set('Cache-Control', 'private, no-store').sendFile(this.storage.local.path(media.key));
  }
}

@Controller('storage')
@UseGuards(AuthGuard)
export class StorageController {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Storage) private readonly storage: Storage) {}
  @Get('usage')
  async usage(@Req() req: AuthRequest) {
    if (!canCreate(userFrom(req))) throw new ForbiddenException();
    const rows = await this.db.queryAll<{ state: MediaState; total: string }>(
      `SELECT "state", COALESCE(SUM("bytes"), 0)::text AS "total"
       FROM "Media" WHERE "state" IN ('PENDING', 'READY') GROUP BY "state"`
    );
    return {
      maxBytes: Number(process.env.STORAGE_MAX_BYTES ?? 6000000000),
      states: rows.map(row => ({ state: row.state, bytes: Number(row.total ?? 0) }))
    };
  }

  @Post('cleanup')
  async cleanup(@Req() req: AuthRequest) {
    if (!userFrom(req).roles.includes('ADMIN')) throw new ForbiddenException();
    const expired = await this.db.queryAll<MediaRow>(
      `SELECT * FROM "Media" WHERE "state" = 'PENDING' AND "expiresAt" < $1 LIMIT 100`,
      [new Date(Date.now() - 3_600_000)]
    );
    for (const row of expired) {
      await this.storage.provider(row.provider).remove(row.key);
      await this.db.execute(`UPDATE "Media" SET "state" = 'REJECTED' WHERE "id" = $1 AND "state" = 'PENDING'`, [row.id]);
    }
    return { removed: expired.length };
  }
}
