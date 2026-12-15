import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { hash } from '@node-rs/argon2';
import { AppModule } from '../src/server/main';
import { Db } from '../src/server/db';
import { encryptSecret } from '../src/server/google-drive.module';
import { startLocalDb } from '../database/local-db';
import { seed } from '../database/seed';

type MetricSample = { endpoint: string; status: number; ok: boolean; ms: number; error?: string };

function parseArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const hit = process.argv.find(a => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

function summarize(label: string, samples: MetricSample[]) {
  const sorted = [...samples].sort((a, b) => a.ms - b.ms);
  const okCount = samples.filter(s => s.ok).length;
  const errCount = samples.length - okCount;
  const p = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))]?.ms ?? 0;
  const avg = samples.length ? samples.reduce((sum, s) => sum + s.ms, 0) / samples.length : 0;
  const statuses = new Map<number, number>();
  for (const s of samples) statuses.set(s.status, (statuses.get(s.status) ?? 0) + 1);
  const statusText = [...statuses.entries()].map(([code, n]) => `${code}x${n}`).join(', ');
  console.log(
    `${label.padEnd(34)} total=${String(samples.length).padStart(3)} ok=${String(okCount).padStart(3)} err=${String(errCount).padStart(2)} ` +
    `avg=${avg.toFixed(1).padStart(6)}ms p50=${p(0.5).toFixed(1).padStart(6)}ms p95=${p(0.95).toFixed(1).padStart(6)}ms max=${p(1).toFixed(1).padStart(6)}ms [${statusText}]`
  );
  if (errCount > 0) {
    const firstErr = samples.find(s => !s.ok);
    console.log(`  ↳ sample error (${label}): status=${firstErr?.status} ${firstErr?.error ?? ''}`);
  }
}

async function timedFetch(
  samples: MetricSample[],
  endpoint: string,
  url: string,
  init: RequestInit = {},
  expectedStatuses = [200, 201, 206]
) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, init);
    const bodyBuf = await res.arrayBuffer();
    const ms = performance.now() - t0;
    const ok = expectedStatuses.includes(res.status);
    let error: string | undefined;
    if (!ok) {
      error = Buffer.from(bodyBuf).toString('utf8').slice(0, 180);
    }
    samples.push({ endpoint, status: res.status, ok, ms, error });
    return { status: res.status, buf: Buffer.from(bodyBuf), headers: res.headers };
  } catch (err) {
    const ms = performance.now() - t0;
    samples.push({ endpoint, status: 0, ok: false, ms, error: err instanceof Error ? err.message : String(err) });
    return { status: 0, buf: Buffer.alloc(0), headers: new Headers() };
  }
}

async function runPool<T>(items: T[], concurrency: number, fn: (item: T, idx: number) => Promise<void>) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

async function runIsolatedLoadTest(virtualUsers: number, rounds: number) {
  console.log(`\n=== Isolated Full-Stack Virtual Traffic (${virtualUsers} virtual users x ${rounds} rounds) ===`);
  const dir = mkdtempSync(join(tmpdir(), 'nexus-load-'));
  const localDb = await startLocalDb({ dataDir: join(dir, 'db'), port: 5449 });
  const url = 'postgresql://postgres:postgres@127.0.0.1:5449/postgres?sslmode=disable&connection_limit=1';
  Object.assign(process.env, {
    DATABASE_URL: url,
    DIRECT_DATABASE_URL: url,
    JWT_ACCESS_SECRET: 'load-test-access-secret-at-least-32-bytes',
    JWT_REFRESH_SECRET: 'load-test-refresh-secret-at-least-32-bytes',
    GOOGLE_CLIENT_ID: 'load-google-client-id',
    GOOGLE_CLIENT_SECRET: 'load-google-client-secret',
    GOOGLE_REDIRECT_URI: 'http://localhost:3000/auth/callback',
    GOOGLE_TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GOOGLE_DRIVE_MAX_CONCURRENT_STREAMS: String(Math.max(40, virtualUsers * 2)),
    STORAGE_PROVIDER: 'local',
    LOCAL_STORAGE_PATH: dir,
    MEDIA_SERVER_URL: 'http://127.0.0.1:3001',
    FRONTEND_URL: 'http://localhost:5173',
    DEMO_PASSWORD: 'load-test-password-123',
    NODE_ENV: 'test'
  });

  const seedDb = new Db();
  await seed(seedDb);
  await seedDb.onModuleDestroy();

  const videoPayload = Buffer.alloc(64 * 1024, 0x56);
  const pdfPayload = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n' + ' '.repeat(8192));

  const mockDriveServer = createServer((req, res) => {
    if (req.method === 'PUT' && req.url?.startsWith('/upload-')) {
      const chunks: Buffer[] = [];
      req.on('data', c => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const isPdf = req.url?.includes('pdf');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: isPdf ? 'load-pdf-1' : 'load-video-1' }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>(resolve => mockDriveServer.listen(0, '127.0.0.1', resolve));
  const mockPort = (mockDriveServer.address() as { port: number }).port;

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (inputUrl: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const u = typeof inputUrl === 'string' ? inputUrl : inputUrl instanceof URL ? inputUrl.toString() : inputUrl.url;
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'load-token', expires_in: 3600 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/about')) {
      return new Response(JSON.stringify({ user: { emailAddress: 'load@nexus.edu' }, storageQuota: { limit: String(15e9), usage: '1024' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files?q=')) {
      return new Response(JSON.stringify({ files: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files?fields=id')) {
      return new Response(JSON.stringify({ id: `folder-${randomUUID().slice(0, 8)}` }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable')) {
      const hdrs = new Headers(init?.headers);
      const isPdf = hdrs.get('X-Upload-Content-Type') === 'application/pdf';
      return new Response(null, { status: 200, headers: { Location: `http://127.0.0.1:${mockPort}/upload-${isPdf ? 'pdf' : 'vid'}` } });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files/load-video-1?alt=media')) {
      const range = new Headers(init?.headers).get('Range');
      const m = range?.match(/bytes=(\d+)-(\d*)/);
      const start = m ? Number(m[1]) : 0;
      const end = m && m[2] ? Math.min(videoPayload.length - 1, Number(m[2])) : videoPayload.length - 1;
      const slice = videoPayload.subarray(start, end + 1);
      return new Response(slice, {
        status: 206,
        headers: { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${start}-${end}/${videoPayload.length}`, 'Content-Length': String(slice.length) }
      });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files/load-pdf-1?alt=media')) {
      return new Response(pdfPayload, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(pdfPayload.length) } });
    }
    return origFetch(inputUrl, init);
  }) as typeof fetch;

    const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api', { exclude: ['auth/callback'] });
  await app.init();
  const httpServer = app.getHttpServer();
  await new Promise<void>(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(httpServer.address() as { port: number }).port}/api`;
  console.log(`Isolated server listening at ${baseUrl}`);

  try {
    const db = app.get(Db);
    const pwHash = await hash('load-test-password-123');
    const dept = await db.queryOne<{ id: string }>(`SELECT "id" FROM "Department" LIMIT 1`);
    await db.execute(
      `INSERT INTO "storage_accounts" ("id", "provider", "google_account_id", "email", "encrypted_refresh_token", "total_storage", "used_storage", "connection_status")
       VALUES ($1, 'google_drive', 'load-g-1', 'load@nexus.edu', $2, $3, '1024', 'CONNECTED')`,
      [randomUUID(), encryptSecret('load-refresh-token'), String(15e9)]
    );

    const studentEmails: string[] = [];
    for (let i = 0; i < virtualUsers; i++) {
      const email = `vstudent${i}@load.nexus.invalid`;
      studentEmails.push(email);
      await db.execute(
        `INSERT INTO "User" ("id", "name", "email", "pin", "roles", "password", "departmentId")
         VALUES ($1, $2, $3, $4, ARRAY['STUDENT'::"Role"], $5, $6)
         ON CONFLICT ("email") DO NOTHING`,
        [randomUUID(), `Virtual Student ${i}`, email, `VS-${String(i).padStart(4, '0')}`, pwHash, dept?.id ?? null]
      );
    }

    const loginUser = async (identifier: string, password: string) => {
      const r = await origFetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password })
      });
      const j = (await r.json()) as { token: string; user: { id: string } };
      return { token: j.token, id: j.user.id };
    };

    const lecturer = await loginUser('lecturer@demo.nexus.invalid', 'load-test-password-123');
    const hod = await loginUser('hod@demo.nexus.invalid', 'load-test-password-123');

    const cRes = await origFetch(`${baseUrl}/courses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${lecturer.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Virtual Traffic Course',
        description: 'High concurrency load test course',
        category: 'MANDATORY',
        branch: 'All Branches',
        semester: 'All Semesters',
        subjectCode: 'LOAD101',
        collegeWide: true
      })
    });
    const course = (await cRes.json()) as { id: string };

    const lRes = await origFetch(`${baseUrl}/courses/${course.id}/lessons`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${lecturer.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Load Topic 1', unit: 'Unit 1', chapter: 'Chapter 1', position: 1, duration: 120 })
    });
    const lesson = (await lRes.json()) as { id: string };

    // Upload + publish Drive video & PDF notes
    const vInit = await origFetch(`${baseUrl}/videos/upload/init`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${lecturer.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ courseId: course.id, lessonId: lesson.id, title: 'Load Video', fileName: 'vid.mp4', fileSize: videoPayload.length, mimeType: 'video/mp4', duration: 120 })
    }).then(r => r.json() as Promise<{ videoId: string }>);
    await origFetch(`${baseUrl}/videos/upload/${vInit.videoId}/chunk`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${lecturer.token}`, 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes 0-${videoPayload.length - 1}/${videoPayload.length}` },
      body: videoPayload
    });
    await origFetch(`${baseUrl}/videos/${vInit.videoId}/publish`, { method: 'POST', headers: { Authorization: `Bearer ${lecturer.token}` } });

    const dInit = await origFetch(`${baseUrl}/documents/upload/init`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${lecturer.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ courseId: course.id, lessonId: lesson.id, title: 'Load Notes PDF', fileName: 'notes.pdf', fileSize: pdfPayload.length, mimeType: 'application/pdf' })
    }).then(r => r.json() as Promise<{ documentId: string; uploadToken: string }>);
    await origFetch(`${baseUrl}/documents/upload/${dInit.documentId}/chunk`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${lecturer.token}`, 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes 0-${pdfPayload.length - 1}/${pdfPayload.length}`, 'x-upload-token': dInit.uploadToken },
      body: pdfPayload
    });

    // Submit, approve, publish (auto-enrolls all 30 virtual students!)
    await origFetch(`${baseUrl}/courses/${course.id}/submit-review`, { method: 'POST', headers: { Authorization: `Bearer ${lecturer.token}` } });
    await origFetch(`${baseUrl}/courses/${course.id}/approve`, { method: 'POST', headers: { Authorization: `Bearer ${hod.token}` } });
    await origFetch(`${baseUrl}/courses/${course.id}/publish`, { method: 'POST', headers: { Authorization: `Bearer ${hod.token}` } });

    // Dispatch a college-wide academic notice
    await origFetch(`${baseUrl}/notifications/dispatch`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hod.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Load Notice', message: 'Virtual traffic check notice.', noticeType: 'ACADEMIC_NOTICE', targetAudience: 'ALL' })
    });

    const samples: MetricSample[] = [];
    const sessions: { token: string; pollToken: string }[] = [];
    const originUrl = baseUrl.replace(/\/api$/, '');

    const startedAt = performance.now();
    console.log(`Logging in ${virtualUsers} virtual users...`);
    await runPool(studentEmails, Math.min(8, virtualUsers), async email => {
      const res = await timedFetch(samples, 'POST /auth/login', `${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: email, password: 'load-test-password-123' })
      });
      if (res.status === 201) {
        const parsed = JSON.parse(res.buf.toString('utf8')) as { token: string };
        const nt = await timedFetch(samples, 'GET /auth/notification-token', `${baseUrl}/auth/notification-token`, {
          headers: { Authorization: `Bearer ${parsed.token}` }
        });
        const pollToken = nt.status === 200 ? (JSON.parse(nt.buf.toString('utf8')) as { token: string }).token : '';
        sessions.push({ token: parsed.token, pollToken });
      }
    });
    console.log(`Logged in ${sessions.length} virtual users. Simulating ${rounds} traffic rounds...`);

    for (let round = 1; round <= rounds; round++) {
      await runPool(sessions, virtualUsers, async s => {
        const authHdr = { Authorization: `Bearer ${s.token}` };
        const [coursesRes, vidsRes, docsRes] = await Promise.all([
          timedFetch(samples, 'GET /courses', `${baseUrl}/courses`, { headers: authHdr }),
          timedFetch(samples, 'GET /videos/course/:id', `${baseUrl}/videos/course/${course.id}`, { headers: authHdr }),
          timedFetch(samples, 'GET /documents/course/:id', `${baseUrl}/documents/course/${course.id}`, { headers: authHdr }),
          timedFetch(samples, 'GET /notifications/device-feed', `${baseUrl}/notifications/device-feed`, {
            headers: { Authorization: `Bearer ${s.pollToken}` }
          }),
          timedFetch(samples, 'GET /daily-learning/today', `${baseUrl}/daily-learning/today`, { headers: authHdr })
        ]);
        void coursesRes;
        if (vidsRes.status === 200) {
          const vids = JSON.parse(vidsRes.buf.toString('utf8')) as { id: string; playbackUrl?: string }[];
          if (vids[0]?.playbackUrl) {
            await timedFetch(samples, 'GET /videos/:id/stream (206)', `${originUrl}${vids[0].playbackUrl}`, {
              headers: { Range: 'bytes=0-16383' }
            });
          }
          await timedFetch(samples, 'POST /videos/:id/progress', `${baseUrl}/videos/${vInit.videoId}/progress`, {
            method: 'POST',
            headers: { ...authHdr, 'Content-Type': 'application/json' },
            body: JSON.stringify({ playbackPosition: 30 * round, watchedDuration: 30 * round, duration: 120 })
          });
        }
        if (docsRes.status === 200) {
          const docs = JSON.parse(docsRes.buf.toString('utf8')) as { viewUrl?: string }[];
          if (docs[0]?.viewUrl) {
            await timedFetch(samples, 'GET /documents/:id/stream', `${originUrl}${docs[0].viewUrl}`);
          }
        }
      });
    }

    const totalMs = performance.now() - startedAt;
    const byEndpoint = new Map<string, MetricSample[]>();
    for (const s of samples) {
      const arr = byEndpoint.get(s.endpoint) ?? [];
      arr.push(s);
      byEndpoint.set(s.endpoint, arr);
    }
    for (const [ep, list] of byEndpoint.entries()) summarize(ep, list);
    const totalOk = samples.filter(s => s.ok).length;
    console.log(`TOTAL: ${samples.length} requests in ${(totalMs / 1000).toFixed(2)}s (${(samples.length / (totalMs / 1000)).toFixed(1)} req/s) · ${totalOk}/${samples.length} succeeded`);
    if (totalOk !== samples.length) process.exitCode = 1;
  } finally {
    globalThis.fetch = origFetch;
    await app.close();
    await new Promise<void>(resolve => mockDriveServer.close(() => resolve()));
    await localDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runLiveReadTraffic(targetBase: string, concurrency: number, rounds: number) {
  const cleanBase = targetBase.replace(/\/+$/, '');
  console.log(`\n=== Live Cloud Read-Only Virtual Traffic -> ${cleanBase} (${concurrency} concurrent x ${rounds} rounds) ===`);
  const samples: MetricSample[] = [];
  const pw = process.env.DEMO_PASSWORD;
  if (!pw) {
    console.log('Skipping live demo-account check: DEMO_PASSWORD not set.');
    return;
  }
  const tokens: { id: string; isStudent: boolean; token: string; pollToken: string; courseId?: string }[] = [];
  for (const id of ['student@demo.nexus.invalid', 'student2@demo.nexus.invalid', 'lecturer@demo.nexus.invalid', 'hod@demo.nexus.invalid']) {
    const res = await timedFetch(samples, 'LIVE POST /auth/login', `${cleanBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: id, password: pw })
    });
    if (res.status === 201) {
      const parsed = JSON.parse(res.buf.toString('utf8')) as { token: string; user?: { roles?: string[] } };
      const authHdr = { Authorization: `Bearer ${parsed.token}` };
      const [nt, cs] = await Promise.all([
        timedFetch(samples, 'LIVE GET /auth/notification-token', `${cleanBase}/api/auth/notification-token`, { headers: authHdr }),
        timedFetch(samples, 'LIVE GET /courses', `${cleanBase}/api/courses`, { headers: authHdr })
      ]);
      const pollToken = nt.status === 200 ? (JSON.parse(nt.buf.toString('utf8')) as { token: string }).token : '';
      const courses = cs.status === 200 ? (JSON.parse(cs.buf.toString('utf8')) as { id: string; enrollments?: unknown[] }[]) : [];
      const isStudent = Boolean(parsed.user?.roles?.includes('STUDENT'));
      const ownCourse = isStudent ? courses.find(c => (c.enrollments?.length ?? 0) > 0) : courses[0];
      tokens.push({ id, isStudent, token: parsed.token, pollToken, courseId: ownCourse?.id });
    }
  }
  if (!tokens.length) {
    console.log('No live tokens acquired.');
    return;
  }

  const jobs = Array.from({ length: concurrency * rounds }, (_, i) => tokens[i % tokens.length]);
  const startedAt = performance.now();
  await runPool(jobs, concurrency, async s => {
    const authHdr = { Authorization: `Bearer ${s.token}` };
    const tasks: Promise<unknown>[] = [
      timedFetch(samples, 'LIVE GET /api/health', `${cleanBase}/api/health`),
      timedFetch(samples, 'LIVE GET /notifications/device-feed', `${cleanBase}/api/notifications/device-feed`, {
        headers: { Authorization: `Bearer ${s.pollToken}` }
      }),
      timedFetch(samples, 'LIVE GET /courses', `${cleanBase}/api/courses`, { headers: authHdr })
    ];
    if (s.courseId) {
      tasks.push(
        timedFetch(samples, 'LIVE GET /videos/course/:id', `${cleanBase}/api/videos/course/${s.courseId}`, { headers: authHdr })
          .then(async vr => {
            if (vr.status === 200) {
              const vids = JSON.parse(vr.buf.toString('utf8')) as { playbackUrl?: string }[];
              if (vids[0]?.playbackUrl) {
                await timedFetch(samples, 'LIVE GET /videos/:id/stream', `${cleanBase}${vids[0].playbackUrl}`, {
                  headers: { Range: 'bytes=0-16383' }
                });
              }
            }
          }),
        timedFetch(samples, 'LIVE GET /documents/course/:id', `${cleanBase}/api/documents/course/${s.courseId}`, { headers: authHdr })
      );
    } else if (!s.isStudent) {
      tasks.push(
        timedFetch(samples, 'LIVE GET /academic-notices', `${cleanBase}/api/academic-notices`, { headers: authHdr }),
        timedFetch(samples, 'LIVE GET /monitoring/summary', `${cleanBase}/api/monitoring/summary`, { headers: authHdr })
      );
    }
    await Promise.all(tasks);
  });

  const totalMs = performance.now() - startedAt;
  const byEndpoint = new Map<string, MetricSample[]>();
  for (const s of samples) {
    const arr = byEndpoint.get(s.endpoint) ?? [];
    arr.push(s);
    byEndpoint.set(s.endpoint, arr);
  }
  for (const [ep, list] of byEndpoint.entries()) summarize(ep, list);
  const totalOk = samples.filter(s => s.ok).length;
  console.log(`LIVE TOTAL: ${samples.length} requests in ${(totalMs / 1000).toFixed(2)}s (${(samples.length / (totalMs / 1000)).toFixed(1)} req/s) · ${totalOk}/${samples.length} succeeded`);
  if (totalOk !== samples.length) process.exitCode = 1;
}

const users = Number(parseArg('users', '25'));
const rounds = Number(parseArg('rounds', '2'));
const liveTarget = parseArg('live', '');

async function main() {
  const initialDemoPassword = process.env.DEMO_PASSWORD;
  if (!liveTarget || parseArg('mode', 'both') === 'both') {
    await runIsolatedLoadTest(users, rounds);
  }
  if (liveTarget) {
    if (initialDemoPassword) process.env.DEMO_PASSWORD = initialDemoPassword;
    await runLiveReadTraffic(liveTarget, Math.min(8, users), rounds);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
