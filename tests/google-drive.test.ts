import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/server/main';
import { Db } from '../src/server/db';
import { encryptSecret, decryptSecret } from '../src/server/google-drive.module';
import { startLocalDb } from '../database/local-db';
import { seed } from '../database/seed';

const login = async (api: ReturnType<typeof request>, identifier: string, password: string) => {
  const res = await api.post('/api/auth/login').send({ identifier, password }).expect(201);
  return { token: 'Bearer ' + res.body.token, id: res.body.user.id as string };
};

const auth = (req: ReturnType<ReturnType<typeof request>['get']>, user: { token: string }) =>
  req.set('Authorization', user.token).set('Origin', 'http://localhost:5173');

test('encryptSecret and decryptSecret roundtrip AES-256-GCM payloads', () => {
  process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const secret = '1//0gTestRefreshTokenPayload';
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(encrypted.split(':').length, 3);
  assert.equal(decryptSecret(encrypted), secret);
});

test('Google Drive OAuth, folder hierarchy, resumable upload, 206 streaming, and progress tracking', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-gdrive-test-'));
  const localDb = await startLocalDb({ dataDir: join(dir, 'db'), port: 5444 });
  const url = 'postgresql://postgres:postgres@127.0.0.1:5444/postgres?sslmode=disable';
  Object.assign(process.env, {
    DATABASE_URL: url,
    DIRECT_DATABASE_URL: url,
    JWT_ACCESS_SECRET: 'test-access-secret-at-least-32-bytes',
    JWT_REFRESH_SECRET: 'test-refresh-secret-at-least-32-bytes',
    GOOGLE_CLIENT_ID: 'test-google-client-id',
    GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
    GOOGLE_REDIRECT_URI: 'http://localhost:3000/auth/callback',
    GOOGLE_TOKEN_ENCRYPTION_KEY: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
    STORAGE_PROVIDER: 'local',
    LOCAL_STORAGE_PATH: dir,
    MEDIA_SERVER_URL: 'http://127.0.0.1:3001',
    FRONTEND_URL: 'http://localhost:5173',
    DEMO_PASSWORD: 'test-password-123',
    NODE_ENV: 'test'
  });

  const seedDb = new Db();
  await seed(seedDb);
  await seedDb.onModuleDestroy();

  const videoBytes = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  let uploadedBuffer = Buffer.alloc(0);
  const mockDriveServer = createServer((req, res) => {
    if (req.method === 'PUT' && req.url?.startsWith('/upload-session/')) {
      const range = String(req.headers['content-range'] || '');
      const isPdf = String(req.headers['content-type'] || '') === 'application/pdf';
      if (range.startsWith('bytes */')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'drive-file-1' }));
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', chunk => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const part = Buffer.concat(chunks);
        if (isPdf) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'drive-pdf-1', name: 'notes.pdf', size: String(pdfBytes.length), mimeType: 'application/pdf' }));
          return;
        }
        uploadedBuffer = Buffer.concat([uploadedBuffer, part]);
        if (uploadedBuffer.length < videoBytes.length) {
          res.writeHead(308, { Range: `bytes=0-${uploadedBuffer.length - 1}` });
          res.end();
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'drive-file-1', name: 'lecture.mp4', size: String(videoBytes.length), mimeType: 'video/mp4' }));
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>(resolve => mockDriveServer.listen(0, '127.0.0.1', resolve));
  const mockPort = (mockDriveServer.address() as { port: number }).port;

  const deletedDriveFileIds: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (inputUrl: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const u = typeof inputUrl === 'string' ? inputUrl : inputUrl instanceof URL ? inputUrl.toString() : inputUrl.url;
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-access-token', expires_in: 3600 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/about')) {
      return new Response(JSON.stringify({
        user: { emailAddress: 'storage@nexus.edu' },
        storageQuota: { limit: String(15 * 1024 * 1024 * 1024), usage: '1024' }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files?q=')) {
      if (u.includes('videoMediaMetadata')) {
        if (u.includes('application%2Fpdf')) {
          return new Response(JSON.stringify({
            files: [
              { id: 'drive-folder-9', name: 'Recorded Classes', mimeType: 'application/vnd.google-apps.folder', parents: ['root'] },
              { id: 'drive-linked-pdf-1', name: 'syllabus-notes.pdf', mimeType: 'application/pdf', size: String(pdfBytes.length), parents: ['drive-folder-9'] }
            ]
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({
          files: [
            { id: 'drive-folder-9', name: 'Recorded Classes', mimeType: 'application/vnd.google-apps.folder', parents: ['root'] },
            { id: 'drive-linked-1', name: 'existing-lecture.mp4', mimeType: 'video/mp4', size: String(videoBytes.length), parents: ['drive-folder-9'], videoMediaMetadata: { durationMillis: '95000' } }
          ]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ files: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files?fields=id')) {
      return new Response(JSON.stringify({ id: `folder-${randomUUID().slice(0, 8)}` }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable')) {
      return new Response(null, { status: 200, headers: { Location: `http://127.0.0.1:${mockPort}/upload-session/abc` } });
    }
    if (init?.method === 'DELETE' && u.startsWith('https://www.googleapis.com/drive/v3/files/')) {
      const id = decodeURIComponent(u.replace('https://www.googleapis.com/drive/v3/files/', '').split('?')[0]);
      deletedDriveFileIds.push(id);
      return new Response(null, { status: 204 });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files/drive-file-1?fields=')) {
      return new Response(JSON.stringify({ id: 'drive-file-1', name: 'lecture.mp4', size: String(videoBytes.length), mimeType: 'video/mp4', trashed: false }), {
        status: 200, headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files/drive-linked-1?fields=')) {
      return new Response(JSON.stringify({
        id: 'drive-linked-1',
        name: 'existing-lecture.mp4',
        size: String(videoBytes.length),
        mimeType: 'video/mp4',
        trashed: false,
        parents: ['drive-folder-9'],
        videoMediaMetadata: { durationMillis: '95000' }
      }), {
        status: 200, headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files/drive-linked-pdf-1?fields=')) {
      return new Response(JSON.stringify({
        id: 'drive-linked-pdf-1',
        name: 'syllabus-notes.pdf',
        size: String(pdfBytes.length),
        mimeType: 'application/pdf',
        trashed: false,
        parents: ['drive-folder-9']
      }), {
        status: 200, headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files/drive-pdf-1?alt=media') || u.startsWith('https://www.googleapis.com/drive/v3/files/drive-linked-pdf-1?alt=media')) {
      return new Response(pdfBytes, {
        status: 200,
        headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(pdfBytes.length) }
      });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files/drive-file-1?alt=media') || u.startsWith('https://www.googleapis.com/drive/v3/files/drive-linked-1?alt=media')) {
      const reqHeaders = new Headers(init?.headers);
      const range = reqHeaders.get('Range');
      if (range) {
        const m = range.match(/bytes=(\d+)-(\d*)/);
        const start = m ? Number(m[1]) : 0;
        const end = m && m[2] ? Math.min(videoBytes.length - 1, Number(m[2])) : videoBytes.length - 1;
        const slice = videoBytes.subarray(start, end + 1);
        return new Response(slice, {
          status: 206,
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Range': `bytes ${start}-${end}/${videoBytes.length}`,
            'Content-Length': String(slice.length)
          }
        });
      }
      return new Response(videoBytes, {
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(videoBytes.length) }
      });
    }
    return origFetch(inputUrl, init);
  }) as typeof fetch;

  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api', { exclude: ['auth/callback'] });
  await app.init();

  try {
    const api = request(app.getHttpServer());
    const admin = await login(api, 'admin@demo.nexus.invalid', 'test-password-123');
    const lecturer = await login(api, 'lecturer@demo.nexus.invalid', 'test-password-123');
    const student = await login(api, 'student@demo.nexus.invalid', 'test-password-123');
    const student2 = await login(api, 'student2@demo.nexus.invalid', 'test-password-123');

    // Only admin can request Google OAuth connect URL
    await auth(api.get('/api/storage/google/connect'), student).expect(403);
    await auth(api.get('/api/storage/google/connect'), lecturer).expect(403);
    const connectRes = await auth(api.get('/api/storage/google/connect'), admin).expect(200);
    assert.ok(String(connectRes.body.url).includes('https://accounts.google.com/o/oauth2/v2/auth'));
    assert.ok(String(connectRes.body.url).includes('drive.file'));

    // Seed a connected Google Drive account directly with encrypted refresh token
    const db = app.get(Db);
    const accountId = randomUUID();
    await db.execute(
      `INSERT INTO "storage_accounts" ("id", "provider", "google_account_id", "email", "encrypted_refresh_token", "total_storage", "used_storage", "connection_status")
       VALUES ($1, 'google_drive', 'g-acct-1', 'storage@nexus.edu', $2, $3, '1024', 'CONNECTED')`,
      [accountId, encryptSecret('mock-refresh-token'), String(15 * 1024 * 1024 * 1024)]
    );

    const statusRes = await auth(api.get('/api/storage/status'), admin).expect(200);
    assert.equal(statusRes.body.connected, true);
    assert.equal(statusRes.body.account.email, 'storage@nexus.edu');
    assert.equal(statusRes.body.quota.warningLevel, 'none');

    // Create course + lesson as lecturer
    const courseRes = await auth(api.post('/api/courses'), lecturer).send({
      title: 'Drive Video Course',
      description: 'Testing Google Drive video workflow',
      category: 'MANDATORY',
      branch: 'Computer Science',
      semester: 'Semester 3',
      subjectCode: 'CS301'
    }).expect(201);
    const courseId = courseRes.body.id as string;
    const lessonRes = await auth(api.post(`/api/courses/${courseId}/lessons`), lecturer).send({
      title: 'Intro to Drive Streaming',
      unit: 'Unit 1',
      chapter: 'Chapter 1',
      position: 1,
      duration: 60
    }).expect(201);
    const lessonId = lessonRes.body.id as string;

    // Student cannot initiate upload
    await auth(api.post('/api/videos/upload/init'), student).send({
      courseId, lessonId, title: 'Blocked', fileName: 'a.mp4', fileSize: 100, mimeType: 'video/mp4'
    }).expect(403);

    // Lecturer initiates resumable upload
    const initRes = await auth(api.post('/api/videos/upload/init'), lecturer).send({
      courseId, lessonId, title: 'Lecture 1', description: 'Overview', fileName: 'lecture.mp4',
      fileSize: videoBytes.length, mimeType: 'video/mp4', duration: 30
    }).expect(201);
    const videoId = initRes.body.videoId as string;

    // Upload in 2 chunks (308 then 200)
    const half = Math.floor(videoBytes.length / 2);
    const c1 = await auth(api.patch(`/api/videos/upload/${videoId}/chunk`), lecturer)
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Range', `bytes 0-${half - 1}/${videoBytes.length}`)
      .send(videoBytes.subarray(0, half))
      .expect(200);
    assert.equal(c1.body.status, 'IN_PROGRESS');

    const c2 = await auth(api.patch(`/api/videos/upload/${videoId}/chunk`), lecturer)
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Range', `bytes ${half}-${videoBytes.length - 1}/${videoBytes.length}`)
      .send(videoBytes.subarray(half))
      .expect(200);
    assert.equal(c2.body.status, 'COMPLETED');
    assert.equal(c2.body.googleDriveFileId, 'drive-file-1');

    // Verify folder hierarchy cached in PostgreSQL
    const folders = await db.queryAll<{ folderPath: string }>(`SELECT "folder_path" AS "folderPath" FROM "google_drive_folders" ORDER BY "folder_path"`);
    assert.ok(folders.some((f: { folderPath: string }) => f.folderPath.endsWith('/Lessons/Videos')));

    // Enroll student1 (leave student2 unenrolled) and publish course + video
    await db.execute(
      `INSERT INTO "Enrollment" ("id", "courseId", "userId") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [randomUUID(), courseId, student.id]
    );
    await auth(api.post(`/api/videos/${videoId}/publish`), lecturer).expect(201);

    // Unauthenticated and unenrolled student2 are blocked from streaming
    await api.get(`/api/videos/${videoId}/stream`).expect(401);
    await auth(api.get(`/api/videos/${videoId}/stream`), student2).expect(403);

    // Enrolled student1 streams with HTTP 206 Partial Content byte range
    const streamRes = await auth(api.get(`/api/videos/${videoId}/stream`), student)
      .set('Range', 'bytes=0-9')
      .expect(206);
    assert.equal(streamRes.headers['content-range'], `bytes 0-9/${videoBytes.length}`);
    assert.equal(Buffer.from(streamRes.body).toString(), '0123456789');

    // Playback ticket allows HTML5 <video> streaming without cookies or Bearer header
    const playRes = await auth(api.get(`/api/videos/${videoId}/playback-url`), student).expect(200);
    assert.ok(playRes.body.url.includes('ticket='));
    const ticketStream = await api.get(playRes.body.url).set('Range', 'bytes=0-9').expect(206);
    assert.equal(Buffer.from(ticketStream.body).toString(), '0123456789');
    await api.get(`/api/videos/${videoId}/stream?ticket=invalid-token`).expect(401);

    // Student saves and retrieves playback progress (and marks lesson completed)
    const progRes = await auth(api.post(`/api/videos/${videoId}/progress`), student).send({
      playbackPosition: 28, watchedDuration: 28, duration: 30
    }).expect(201);
    assert.equal(progRes.body.isCompleted, true);
    const getProg = await auth(api.get(`/api/videos/${videoId}/progress`), student).expect(200);
    assert.equal(getProg.body.playbackPosition, 28);

    // Lecturer uploads PDF notes, enrolled student lists & streams inline PDF
    const docInit = await auth(api.post('/api/documents/upload/init'), lecturer).send({
      courseId, lessonId, title: 'Lecture 1 Notes', fileName: 'notes.pdf', fileSize: pdfBytes.length, mimeType: 'application/pdf'
    }).expect(201);
    const docChunk = await auth(api.patch(`/api/documents/upload/${docInit.body.documentId}/chunk`), lecturer)
      .set('x-upload-token', docInit.body.uploadToken)
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Range', `bytes 0-${pdfBytes.length - 1}/${pdfBytes.length}`)
      .send(pdfBytes)
      .expect(200);
    assert.equal(docChunk.body.status, 'COMPLETED');
    await db.execute(`UPDATE "Course" SET "status" = 'PUBLISHED' WHERE "id" = $1`, [courseId]);
    const docList = await auth(api.get(`/api/documents/course/${courseId}`), student).expect(200);
    assert.equal(docList.body.length, 1);
    assert.equal(docList.body[0].title, 'Lecture 1 Notes');
    const docStream = await api.get(docList.body[0].viewUrl).expect(200);
    assert.match(String(docStream.headers['content-type']), /application\/pdf/);
    await auth(api.get(`/api/documents/${docList.body[0].id}/stream`), student2).expect(403);

    // Admin can request full Drive read scope URL
    const fullDriveRes = await auth(api.get('/api/storage/google/connect?fullDrive=1'), admin).expect(200);
    assert.ok(String(fullDriveRes.body.url).includes('drive.readonly'));

    // Browse existing Google Drive files & attach an existing Drive video by URL without re-uploading
    await auth(api.get('/api/videos/drive/browse?folderId=root'), student).expect(403);
    const browseRes = await auth(api.get(`/api/videos/drive/browse?folderId=root&courseId=${courseId}`), lecturer).expect(200);
    assert.equal(browseRes.body.items.length, 2);
    assert.equal(browseRes.body.items[0].isFolder, true);
    assert.equal(browseRes.body.items[1].id, 'drive-linked-1');
    assert.equal(browseRes.body.items[1].durationSeconds, 95);

    const lesson2Res = await auth(api.post(`/api/courses/${courseId}/lessons`), lecturer).send({
      title: 'Existing Drive Lecture',
      unit: 'Unit 1',
      chapter: 'Chapter 2',
      position: 2,
      duration: 1
    }).expect(201);
    const lesson2Id = lesson2Res.body.id as string;

    const linkRes = await auth(api.post('/api/videos/link-drive'), lecturer).send({
      courseId,
      lessonId: lesson2Id,
      fileIdOrUrl: 'https://drive.google.com/file/d/drive-linked-1/view?usp=sharing'
    }).expect(201);
    assert.equal(linkRes.body.googleDriveFileId, 'drive-linked-1');
    assert.equal(linkRes.body.duration, 95);
    assert.equal(linkRes.body.publicationStatus, 'PUBLISHED');

    const linkedStream = await auth(api.get(`/api/videos/${linkRes.body.videoId}/stream`), student)
      .set('Range', 'bytes=0-9')
      .expect(206);
    assert.equal(Buffer.from(linkedStream.body).toString(), '0123456789');

    // Move linked Drive video to Trash, verify hidden from playback, Restore it, then Permanently Delete safely
    const trashRes = await auth(api.delete(`/api/videos/${linkRes.body.videoId}`), lecturer).expect(200);
    assert.equal(trashRes.body.deleted, true);
    assert.equal(trashRes.body.trashed, true);
    assert.equal(trashRes.body.permanent, false);
    assert.equal(trashRes.body.removedFromDrive, false);
    const trashList = await auth(api.get(`/api/videos/course/${courseId}/trash`), lecturer).expect(200);
    assert.ok((trashList.body as { id: string }[]).some(v => v.id === linkRes.body.videoId));
    await auth(api.get(`/api/videos/${linkRes.body.videoId}/stream`), student).expect(404);

    const restoreRes = await auth(api.post(`/api/videos/${linkRes.body.videoId}/restore`), lecturer).expect(201);
    assert.equal(restoreRes.body.restored, true);
    await auth(api.get(`/api/videos/${linkRes.body.videoId}/stream`), student).set('Range', 'bytes=0-4').expect(206);

    const permDelRes = await auth(api.delete(`/api/videos/${linkRes.body.videoId}?permanent=1`), lecturer).expect(200);
    assert.equal(permDelRes.body.permanent, true);
    assert.equal(permDelRes.body.removedFromDrive, false);
    assert.ok(!deletedDriveFileIds.includes('drive-linked-1'));

    // Browse and attach PDF document from Drive, rename/assign, reorder, Trash/Restore, and Permanently Delete safely
    const browsePdfRes = await auth(api.get(`/api/videos/drive/browse?folderId=root&courseId=${courseId}&kind=document`), lecturer).expect(200);
    assert.equal(browsePdfRes.body.items[1].id, 'drive-linked-pdf-1');
    const linkPdfRes = await auth(api.post('/api/documents/link-drive'), lecturer).send({
      courseId,
      lessonId: lesson2Id,
      fileIdOrUrl: 'https://drive.google.com/file/d/drive-linked-pdf-1/view'
    }).expect(201);
    assert.equal(linkPdfRes.body.sourceType, 'LINKED');
    await auth(api.patch(`/api/documents/${linkPdfRes.body.id}`), lecturer).send({
      title: 'Updated Syllabus PDF',
      lessonId
    }).expect(200);
    await auth(api.post('/api/documents/reorder'), lecturer).send({
      courseId,
      documentId: linkPdfRes.body.id,
      direction: 'down'
    }).expect(201);
    const trashPdf = await auth(api.delete(`/api/documents/${linkPdfRes.body.id}`), lecturer).expect(200);
    assert.equal(trashPdf.body.trashed, true);
    const trashedDocs = await auth(api.get(`/api/documents/course/${courseId}/trash`), lecturer).expect(200);
    assert.ok((trashedDocs.body as { id: string }[]).some(d => d.id === linkPdfRes.body.id));
    await auth(api.post(`/api/documents/${linkPdfRes.body.id}/restore`), lecturer).expect(201);
    const unlinkPdf = await auth(api.delete(`/api/documents/${linkPdfRes.body.id}?permanent=1`), lecturer).expect(200);
    assert.equal(unlinkPdf.body.permanent, true);
    assert.equal(unlinkPdf.body.removedFromDrive, false);
    assert.ok(!deletedDriveFileIds.includes('drive-linked-pdf-1'));

    // Customize course details, rename units, move lessons up/down, delete lesson, and reorder courses
    await auth(api.patch(`/api/courses/${courseId}`), lecturer).send({
      title: 'Drive Video Course Updated',
      sequentialUnlock: true,
      collegeWide: true
    }).expect(200);
    await auth(api.patch(`/api/courses/${courseId}/structure`), lecturer).send({
      oldUnit: 'Unit 1',
      newUnit: 'Module 1: Drive Mastery'
    }).expect(200);
    await auth(api.post(`/api/courses/${courseId}/lessons/reorder`), lecturer).send({
      lessonId: lesson2Id,
      direction: 'up'
    }).expect(201);
    const courseDetail = await auth(api.get(`/api/courses/${courseId}`), lecturer).expect(200);
    assert.equal(courseDetail.body.title, 'Drive Video Course Updated');
    assert.equal(courseDetail.body.sequentialUnlock, true);
    assert.equal(courseDetail.body.lessons[0].id, lesson2Id);
    assert.equal(courseDetail.body.lessons[0].unit, 'Module 1: Drive Mastery');

    await auth(api.delete(`/api/courses/${courseId}/lessons/${lesson2Id}`), lecturer).expect(200);

    const course2Res = await auth(api.post('/api/courses'), lecturer).send({
      title: 'Second Ordering Course',
      description: 'Order test',
      category: 'ELECTIVE',
      branch: 'Computer Science',
      semester: 'Semester 4',
      subjectCode: 'CS401'
    }).expect(201);
    const course2Id = course2Res.body.id as string;
    await auth(api.post('/api/courses/reorder'), lecturer).send({ courseId: course2Id, direction: 'down' }).expect(201);
    const listAfterReorder = await auth(api.get('/api/courses'), lecturer).expect(200);
    const idx1 = (listAfterReorder.body as { id: string }[]).findIndex(c => c.id === courseId);
    const idx2 = (listAfterReorder.body as { id: string }[]).findIndex(c => c.id === course2Id);
    assert.ok(idx1 >= 0 && idx2 > idx1);
  } finally {
    globalThis.fetch = origFetch;
    await app.close();
    await new Promise<void>(resolve => mockDriveServer.close(() => resolve()));
    await localDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
