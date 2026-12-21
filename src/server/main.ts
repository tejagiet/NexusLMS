import 'reflect-metadata';
import 'dotenv/config';
import { ArgumentsHost, BadRequestException, Catch, ConflictException, ExceptionFilter, Global, HttpException, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AcademicsModule } from './academics.module';
import { AuthController, AuthGuard } from './auth';
import { Db, isPermittedOrigin, isPgError } from './core';
import { CoursesController } from './courses';
import { EvaluationModule } from './evaluation.module';
import { GoogleDriveModule } from './google-drive.module';
import { LearningController } from './learning';
import { MailerService } from './mailer';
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
@Module({ providers: [Db, MailerService], exports: [Db, MailerService] })
class DatabaseModule {}

@Module({
  imports: [DatabaseModule, AcademicsModule, EvaluationModule, GoogleDriveModule],
  controllers: [AuthController, CoursesController, LearningController, MediaController, StorageController, OperationsController],
  providers: [AuthGuard, Storage]
})
export class AppModule {}

function validateEnvironment() {
  if (process.env.VERCEL) {
    const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    if (!process.env.FRONTEND_URL?.trim() && vercelHost?.trim()) {
      process.env.FRONTEND_URL = `https://${vercelHost.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`;
    }
    if (!process.env.DIRECT_DATABASE_URL?.trim() && process.env.DATABASE_URL?.trim()) {
      process.env.DIRECT_DATABASE_URL = process.env.DATABASE_URL;
    }
    if (!process.env.STORAGE_PROVIDER?.trim()) {
      process.env.STORAGE_PROVIDER = 'local';
    }
    if (process.env.STORAGE_PROVIDER === 'local') {
      if (!process.env.LOCAL_STORAGE_PATH?.trim()) process.env.LOCAL_STORAGE_PATH = '/tmp/nexus-media';
      if (!process.env.MEDIA_SERVER_URL?.trim() && process.env.FRONTEND_URL?.trim()) {
        process.env.MEDIA_SERVER_URL = process.env.FRONTEND_URL.trim();
      }
    }
  }
  const config = z.object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    FRONTEND_URL: z.string().url().default('http://localhost:5173'),
    DATABASE_URL: z.string().url(),
    DIRECT_DATABASE_URL: z.string().url(),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    APPLICATION_MODE: z.literal('standalone').default('standalone'),
    STORAGE_PROVIDER: z.enum(['backblaze', 'local']),
    STORAGE_MAX_BYTES: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(20000000000),
    MAX_VIDEO_UPLOAD_MB: z.coerce.number().int().positive().max(20480).default(6144),
    UPLOAD_URL_EXPIRY_SECONDS: z.coerce.number().int().positive().max(604800).default(900),
    PLAYBACK_URL_EXPIRY_SECONDS: z.coerce.number().int().positive().max(604800).default(3600)
  }).superRefine((value, context) => {
    if (value.JWT_ACCESS_SECRET === value.JWT_REFRESH_SECRET) context.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'Use a distinct secret' });
    const keys = value.STORAGE_PROVIDER === 'backblaze' ? ['B2_KEY_ID', 'B2_APPLICATION_KEY', 'B2_BUCKET_NAME', 'B2_ENDPOINT', 'B2_REGION'] : ['LOCAL_STORAGE_PATH', 'MEDIA_SERVER_URL'];
    for (const key of keys) if (!process.env[key]?.trim()) context.addIssue({ code: 'custom', path: [key], message: 'Required' });
    const endpoint = value.STORAGE_PROVIDER === 'backblaze' ? 'B2_ENDPOINT' : 'MEDIA_SERVER_URL';
    const endpointUrl = z.string().url().safeParse(process.env[endpoint]);
    if (!endpointUrl.success || !/^https?:\/\//.test(endpointUrl.data)) context.addIssue({ code: 'custom', path: [endpoint], message: 'Use an HTTP(S) URL' });
  }).safeParse(process.env);
  if (!config.success) throw new Error('Invalid configuration: ' + config.error.issues.map(issue => issue.path.join('.') + ' ' + issue.message).join(', '));
  process.env.FRONTEND_URL = config.data.FRONTEND_URL;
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

export async function createServerApp() {
  const config = validateEnvironment();
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api', { exclude: ['auth/callback'] });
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
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  const expressApp = app.getHttpAdapter().getInstance() as { set?: (key: string, value: unknown) => void };
  expressApp.set?.('trust proxy', true);
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      callback(null, isPermittedOrigin(origin));
    },
    credentials: true
  });
  app.useGlobalFilters(new DatabaseErrors());
  app.enableShutdownHooks();
  await connectWithRetry(app.get(Db));
  if (!process.env.VERCEL) {
    const swagger = new DocumentBuilder().setTitle('NEXUS LMS').setVersion('0.1').addBearerAuth().build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swagger));
  }
  return { app, config };
}

let vercelHandlerPromise: Promise<(req: Request, res: Response) => unknown> | undefined;

export function getVercelHandler() {
  if (!vercelHandlerPromise) {
    vercelHandlerPromise = createServerApp()
      .then(async ({ app }) => {
        await app.init();
        return app.getHttpAdapter().getInstance() as (req: Request, res: Response) => unknown;
      })
      .catch(error => {
        vercelHandlerPromise = undefined;
        throw error;
      });
  }
  return vercelHandlerPromise;
}

async function bootstrap() {
  const { app, config } = await createServerApp();
  const host = process.env.HOST?.trim() || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
  await app.listen(config.PORT, host);
  const httpServer = app.getHttpServer() as { requestTimeout?: number; keepAliveTimeout?: number; headersTimeout?: number };
  httpServer.requestTimeout = 0;
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 120_000;
  startOAuthCallbackBridge(config.PORT);
}

function startOAuthCallbackBridge(targetPort: number) {
  if (process.env.NODE_ENV === 'production') return;
  const rawRedirect = process.env.GOOGLE_REDIRECT_URI?.trim() || 'http://localhost:3000/auth/callback';
  try {
    const parsed = new URL(rawRedirect);
    const redirectPort = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80);
    if (parsed.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(parsed.hostname)) return;
    if (!Number.isInteger(redirectPort) || redirectPort <= 0 || redirectPort === targetPort) return;
    const bridge = createServer((req, res) => {
      const reqUrl = req.url || '/auth/callback';
      const destination = `http://${parsed.hostname}:${targetPort}${reqUrl.startsWith('/') ? reqUrl : '/' + reqUrl}`;
      res.writeHead(307, { Location: destination });
      res.end();
    });
    bridge.on('error', () => {});
    bridge.listen(redirectPort, '127.0.0.1');
    const shutdown = () => { bridge.close(); };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch {}
}

if (require.main === module) void bootstrap().catch(error => {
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
