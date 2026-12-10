import 'reflect-metadata';
import 'dotenv/config';
import { ArgumentsHost, BadRequestException, Catch, ConflictException, ExceptionFilter, Global, HttpException, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { AcademicsModule } from './academics.module';
import { AuthController, AuthGuard } from './auth';
import { Db, isPgError, permittedOrigins } from './core';
import { CoursesController } from './courses';
import { EvaluationModule } from './evaluation.module';
import { LearningController } from './learning';
import { MediaController, Storage, StorageController } from './media';
import { OperationsController } from './operations';

const TRANSIENT_SQLSTATES = new Set(['08000', '08001', '08003', '08004', '08006', '08007', '57P01', '57P02', '57P03', '53300']);

function redact(message: string) {
  return message.replace(/postgres(?:ql)?:\/\/[^\s"'`<>]+/gi, '[database-url]');
}

@Catch()
export class DatabaseErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException) {
      response.status(error.getStatus()).json(error.getResponse());
      return;
    }
    if (isPgError(error)) {
      if (error.code === '23505' || error.code === '40001') {
        const conflict = new ConflictException('The record already exists or changed concurrently. Refresh and retry.');
        response.status(409).json(conflict.getResponse());
        return;
      }
      if (error.code === '23503' || error.code === '22P02' || error.code === '23514') {
        const bad = new BadRequestException('Invalid academic reference or value.');
        response.status(400).json(bad.getResponse());
        return;
      }
      if (TRANSIENT_SQLSTATES.has(error.code) || ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND'].includes(error.code)) {
        const unavailable = new ServiceUnavailableException('Database is temporarily unavailable. Retry in a moment.');
        response.status(503).json(unavailable.getResponse());
        return;
      }
      console.error('Database SQL error:', error.code, redact(error.message));
      response.status(500).json({ statusCode: 500, message: 'Database operation failed' });
      return;
    }
    if (error instanceof Error) {
      console.error('Unhandled error:', error.name, redact(error.message));
    }
    response.status(500).json({ statusCode: 500, message: 'Database operation failed' });
  }
}

@Global()
@Module({ providers: [Db], exports: [Db] })
class DatabaseModule {}

@Module({
  imports: [DatabaseModule, AcademicsModule, EvaluationModule],
  controllers: [AuthController, CoursesController, LearningController, MediaController, StorageController, OperationsController],
  providers: [AuthGuard, Storage]
})
export class AppModule {}

function validateEnvironment() {
  const config = z.object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    FRONTEND_URL: z.string().url().default('http://localhost:5173'),
    DATABASE_URL: z.string().url(),
    DIRECT_DATABASE_URL: z.string().url().optional(),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    APPLICATION_MODE: z.literal('standalone').default('standalone'),
    STORAGE_PROVIDER: z.enum(['backblaze', 'local']).default('local'),
    STORAGE_MAX_BYTES: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(6000000000),
    MAX_VIDEO_UPLOAD_MB: z.coerce.number().int().positive().max(5000).default(500),
    UPLOAD_URL_EXPIRY_SECONDS: z.coerce.number().int().positive().max(604800).default(900),
    PLAYBACK_URL_EXPIRY_SECONDS: z.coerce.number().int().positive().max(604800).default(3600)
  }).superRefine((value, context) => {
    if (value.JWT_ACCESS_SECRET === value.JWT_REFRESH_SECRET) context.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'Use a distinct secret' });
    if (value.STORAGE_PROVIDER === 'backblaze') {
      for (const key of ['B2_KEY_ID', 'B2_APPLICATION_KEY', 'B2_BUCKET_NAME', 'B2_ENDPOINT', 'B2_REGION']) {
        if (!process.env[key]?.trim()) context.addIssue({ code: 'custom', path: [key], message: 'Required' });
      }
      const endpointUrl = z.string().url().safeParse(process.env.B2_ENDPOINT);
      if (!endpointUrl.success || !/^https?:\/\//.test(endpointUrl.data)) context.addIssue({ code: 'custom', path: ['B2_ENDPOINT'], message: 'Use an HTTP(S) URL' });
    } else {
      if (!process.env.LOCAL_STORAGE_PATH?.trim()) process.env.LOCAL_STORAGE_PATH = './media-data/objects';
      if (!process.env.MEDIA_SERVER_URL?.trim()) process.env.MEDIA_SERVER_URL = value.FRONTEND_URL;
      const endpointUrl = z.string().url().safeParse(process.env.MEDIA_SERVER_URL);
      if (!endpointUrl.success || !/^https?:\/\//.test(endpointUrl.data)) context.addIssue({ code: 'custom', path: ['MEDIA_SERVER_URL'], message: 'Use an HTTP(S) URL' });
    }
  }).safeParse(process.env);
  if (!config.success) throw new Error('Invalid configuration: ' + config.error.issues.map(issue => issue.path.join('.') + ' ' + issue.message).join(', '));
  process.env.FRONTEND_URL = config.data.FRONTEND_URL;
  if (!process.env.DIRECT_DATABASE_URL?.trim()) process.env.DIRECT_DATABASE_URL = config.data.DATABASE_URL;
  return config.data;
}

async function connectWithRetry(db: Db) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await db.healthCheck();
      return;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError;
}

function logEvent(level: 'info' | 'warn' | 'error', event: string, meta?: Record<string, unknown>) {
  const payload = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...(meta ? meta : {})
  });
  if (level === 'error') console.error(redact(payload));
  else if (level === 'warn') console.warn(redact(payload));
  else console.log(redact(payload));
}

function createRateLimiter(windowMs: number, maxRequests: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: () => void) => {
    if (process.env.NODE_ENV === 'test') return next();
    const now = Date.now();
    if (hits.size > 5000) {
      for (const [key, entry] of hits.entries()) {
        if (entry.resetAt <= now) hits.delete(key);
      }
    }
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const current = hits.get(key);
    if (!current || current.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    current.count += 1;
    if (current.count > maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil((current.resetAt - now) / 1000)));
      res.status(429).json({ statusCode: 429, message: 'Too many requests. Please try again shortly.' });
      return;
    }
    next();
  };
}

async function bootstrap() {
  const config = validateEnvironment();
  const isProd = process.env.NODE_ENV === 'production';
  const app = await NestFactory.create(AppModule, {
    logger: isProd ? ['error', 'warn', 'log'] : undefined
  });
  const expressApp = app.getHttpAdapter().getInstance() as express.Express;
  if (isProd) expressApp.set('trust proxy', 1);

  const db = app.get(Db);
  expressApp.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok', uptime: Math.floor(process.uptime()), timestamp: new Date().toISOString() });
  });
  expressApp.get('/ready', async (_req: Request, res: Response) => {
    try {
      await db.healthCheck();
      res.status(200).json({ status: 'ready', database: 'up' });
    } catch {
      res.status(503).json({ status: 'not_ready', database: 'down' });
    }
  });

  app.setGlobalPrefix('api');
  app.use('/api/auth', createRateLimiter(60_000, 60));
  app.use('/api', createRateLimiter(60_000, 300));
  app.use((req: Request, res: Response, next: () => void) => {
    const accept = req.headers['accept-encoding'];
    if (typeof accept !== 'string' || !/\bgzip\b/i.test(accept)) return next();
    const origSend = res.send.bind(res);
    res.send = ((body?: unknown) => {
      if (res.headersSent || res.getHeader('Content-Encoding')) return origSend(body);
      const contentType = String(res.getHeader('Content-Type') ?? '');
      if (contentType && !/(json|text|csv|javascript|xml)/i.test(contentType)) return origSend(body);
      const buf = Buffer.isBuffer(body) ? body : typeof body === 'string' ? Buffer.from(body) : null;
      if (!buf || buf.length < 1024) return origSend(body);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      return origSend(gzipSync(buf, { level: 6 }));
    }) as Response['send'];
    next();
  });
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.enableCors({ origin: permittedOrigins(), credentials: true });
  app.useGlobalFilters(new DatabaseErrors());
  app.enableShutdownHooks();
  await connectWithRetry(db);
  if (!isProd || process.env.ENABLE_SWAGGER === 'true') {
    const swagger = new DocumentBuilder().setTitle('NEXUS LMS').setVersion('0.1').addBearerAuth().build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swagger));
  }

  const distDir = resolve(process.cwd(), 'dist');
  const indexHtml = resolve(distDir, 'index.html');
  if (process.env.SERVE_FRONTEND !== 'false' && existsSync(indexHtml)) {
    expressApp.use(express.static(distDir, {
      index: false,
      maxAge: '1d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }
    }));
    expressApp.use((req: Request, res: Response, next: () => void) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api') || req.path === '/health' || req.path === '/ready') return next();
      res.sendFile(indexHtml);
    });
  }

  const host = process.env.HOST?.trim() || (isProd ? '0.0.0.0' : '127.0.0.1');
  await app.listen(config.PORT, host);
  logEvent('info', 'server.started', { host, port: config.PORT, env: process.env.NODE_ENV ?? 'development' });

  const shutdown = async (signal: string) => {
    logEvent('info', 'server.shutdown', { signal });
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      logEvent('error', 'server.shutdown_failed', { error: err instanceof Error ? err.message : 'Unknown error' });
      process.exit(1);
    }
  };
  process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.once('SIGINT', () => { void shutdown('SIGINT'); });
}

if (require.main === module) {
  process.on('unhandledRejection', reason => {
    logEvent('error', 'process.unhandled_rejection', { error: reason instanceof Error ? reason.message : String(reason) });
  });
  process.on('uncaughtException', err => {
    logEvent('error', 'process.uncaught_exception', { error: err.message });
    process.exit(1);
  });
  void bootstrap().catch(error => {
    if (error instanceof Error && error.message.startsWith('Invalid configuration:')) {
      console.error(error.message);
    } else if (error instanceof Error && 'code' in error && (error as { code?: string }).code === 'EADDRINUSE') {
      console.error('NEXUS API startup failed: port is already in use. Stop the existing server on that port or set PORT.');
    } else {
      const detail = error instanceof Error ? redact(error.message) : 'Unknown error';
      console.error('NEXUS API startup failed. Check database availability and configuration:', detail);
    }
    process.exitCode = 1;
  });
}
