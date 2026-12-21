import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { hash } from '@node-rs/argon2';
import supertest from 'supertest';
import { AppModule, DatabaseErrors } from '../src/server/main';
import { academicDate, Db } from '../src/server/core';
import { decryptSecret, generateTotpCode } from '../src/server/security';

test('course publication, private media, enrollment, physical notes verification, bulk verification, notices and auth', async () => {
  const embedded = await PGlite.create();
  const server = new PGLiteSocketServer({ db: embedded, port: 0, host: '127.0.0.1' });
  const dir = await mkdtemp(join(tmpdir(), 'nexus-test-'));
  const password = 'temporary-test-password';
  for (const entry of (await readdir('database/migrations', { withFileTypes: true })).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    await embedded.exec(await readFile(join('database/migrations', entry.name, 'migration.sql'), 'utf8'));
  }
  await server.start();
  const url = 'postgresql://postgres:postgres@' + server.getServerConn() + '/postgres?sslmode=disable&connection_limit=1';
  Object.assign(process.env, {
    DATABASE_URL: url, DIRECT_DATABASE_URL: url, JWT_ACCESS_SECRET: 'test-access-secret-at-least-32-bytes',
    JWT_REFRESH_SECRET: 'test-refresh-secret-at-least-32-bytes', STORAGE_PROVIDER: 'local', LOCAL_STORAGE_PATH: dir,
    MEDIA_SERVER_URL: 'http://localhost:3000', STORAGE_MAX_BYTES: '100', NODE_ENV: 'test'
  });
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new DatabaseErrors());
  try {
    await app.init();
    const db = app.get(Db);
    const api = supertest(app.getHttpServer());
    const department = (await db.queryOne<{ id: string }>('INSERT INTO "Department" ("id", "code", "name") VALUES ($1, $2, $3) RETURNING "id"', [randomUUID(), 'TEST', 'Test department']))!;
    const otherDepartment = (await db.queryOne<{ id: string }>('INSERT INTO "Department" ("id", "code", "name") VALUES ($1, $2, $3) RETURNING "id"', [randomUUID(), 'OTHER', 'Other department']))!;
    const digest = await hash(password);
    const login = async (handle: string, role: 'STUDENT' | 'LECTURER' | 'HOD' | 'PRINCIPAL', inOtherDepartment = false, pin?: string) => {
      const email = handle + '@test.invalid';
      const user = (await db.queryOne<{ id: string }>(
        'INSERT INTO "User" ("id", "name", "email", "pin", "roles", "password", "departmentId") VALUES ($1, $2, $3, $4, ARRAY[$5::"Role"], $6, $7) RETURNING "id"',
        [randomUUID(), handle, email, pin ?? null, role, digest, inOtherDepartment ? otherDepartment.id : department.id]
      ))!;
      const response = await api.post('/api/auth/login').send({ identifier: email, password }).expect(201);
      return { id: user.id, token: 'Bearer ' + response.body.token, cookie: String(response.headers['set-cookie'][0]).split(';')[0] };
    };
    const lecturer = await login('lecturer', 'LECTURER');
    const hod = await login('hod', 'HOD');
    const outOfDepartment = await login('other-hod', 'HOD', true);
    const principal = await login('principal', 'PRINCIPAL');
    const student = await login('student', 'STUDENT', false, 'PIN-001');
    const student2 = await login('student2', 'STUDENT', false, 'PIN-002');
    const outsider = await login('outsider', 'STUDENT', false, 'PIN-003');
    const auth = (request: supertest.Test, who: { token: string }) => request.set('Authorization', who.token);
    const parentBranch = (await db.queryOne<{ id: string }>('INSERT INTO "Branch" ("id", "name", "departmentId") VALUES ($1, $2, $3) RETURNING "id"', [randomUUID(), 'Computing', department.id]))!;
    const subBranch = (await db.queryOne<{ id: string }>('INSERT INTO "Branch" ("id", "name", "departmentId", "parentId") VALUES ($1, $2, $3, $4) RETURNING "id"', [randomUUID(), 'Software', department.id, parentBranch.id]))!;
    const section = (await db.queryOne<{ id: string }>('INSERT INTO "AcademicSection" ("id", "name", "semester", "branchId") VALUES ($1, $2, $3, $4) RETURNING "id"', [randomUUID(), 'A', 'Semester 3', subBranch.id]))!;
    const imported = { name: 'CSV Student', pin: 'CSV-001', email: 'csv@test.invalid', password: '12345678', departmentId: department.id, sectionId: section.id };
    await auth(api.post('/api/students/bulk'), outOfDepartment).send({ students: [imported] }).expect(403);
    await auth(api.post('/api/students/bulk'), hod).send({ students: [imported] }).expect(201);
    const csvLogin = await api.post('/api/auth/login').send({ identifier: imported.pin, password: imported.password }).expect(201);
    const csvAccount = { token: 'Bearer ' + csvLogin.body.token };
    const profile = await auth(api.get('/api/auth/student-profile'), csvAccount).expect(200);
    assert.equal(profile.body.section.branch.name, 'Software');
    await auth(api.post('/api/auth/student-contact'), csvAccount).send({ mobile: '+919999999999' }).expect(403);
    const rankings = await auth(api.get('/api/rankings'), csvAccount).expect(200);
    assert.equal(rankings.body.section.id, section.id);
    assert.deepEqual(rankings.body.rankings, []);
    const createCourse = (category: string) => auth(api.post('/api/courses'), lecturer).send({
      title: 'Test ' + category, description: 'Learning workflow', category, branch: 'CSE', semester: 'Semester 3', subjectCode: 'TEST101'
    }).expect(201);
    const { body: course } = await createCourse('MANDATORY');
    const lessonData = { title: 'Lesson 1', unit: 'Unit 1', chapter: 'Chapter 1', position: 1, duration: 10 };
    const { body: lesson } = await auth(api.post('/api/courses/' + course.id + '/lessons'), lecturer).send(lessonData).expect(201);
    const reserve = (bytes: number) => auth(api.post('/api/media/upload-url'), lecturer).send({ courseId: course.id, lessonId: lesson.id, name: 'demo.mp4', mime: 'video/mp4', bytes });
    await reserve(101).expect(409);
    const { body: media } = await reserve(20).expect(201);
    const local = new URL(media.url);
    await api.put(local.pathname + local.search).set('Content-Type', 'video/mp4').send(Buffer.alloc(20, 12)).expect(200);
    await auth(api.post('/api/media/complete-upload'), lecturer).send({ id: media.id }).expect(201);
    await auth(api.get('/api/media/' + media.id + '/playback-url'), student).expect(403);

    async function publish(courseId: string) {
      const path = '/api/courses/' + courseId;
      await auth(api.post(path + '/submit-review'), lecturer).expect(201);
      await auth(api.post(path + '/approve'), lecturer).expect(403);
      await auth(api.post(path + '/approve'), outOfDepartment).expect(403);
      await auth(api.post(path + '/approve'), hod).expect(201);
      await auth(api.post(path + '/publish'), hod).expect(201);
      return path;
    }
    const path = await publish(course.id);
    await auth(api.post(path + '/enroll'), student).send({}).expect(403);
    await auth(api.post(path + '/enroll'), lecturer).send({ studentId: student.id }).expect(201);
    await auth(api.post(path + '/enroll'), lecturer).send({ studentId: student.id }).expect(201);
    await auth(api.post(path + '/enroll'), lecturer).send({ studentId: student2.id }).expect(201);
    assert.equal((await db.queryOne<{ count: number }>('SELECT COUNT(*)::int AS "count" FROM "Enrollment" WHERE "courseId" = $1', [course.id]))?.count, 2);
    await auth(api.get(path), outsider).expect(403);
    const { body: elective } = await createCourse('ELECTIVE');
    const { body: electiveLesson } = await auth(api.post('/api/courses/' + elective.id + '/lessons'), lecturer).send(lessonData).expect(201);
    const electivePath = await publish(elective.id);
    await auth(api.post(electivePath + '/enroll'), student).send({}).expect(201);
    assert.equal((await db.queryOne<{ count: number }>('SELECT COUNT(*)::int AS "count" FROM "Enrollment" WHERE "userId" = $1', [student.id]))?.count, 2);

    // Enrolled student can explicitly mark a course topic completed; outsider is forbidden
    await auth(api.post('/api/learning/lessons/' + electiveLesson.id + '/complete'), outsider).send({ completed: true }).expect(403);
    const topicDone = await auth(api.post('/api/learning/lessons/' + electiveLesson.id + '/complete'), student).send({ completed: true }).expect(201);
    assert.equal(topicDone.body.completed, true);
    const reopened = await auth(api.post('/api/learning/lessons/' + electiveLesson.id + '/complete'), student).send({ completed: false }).expect(201);
    assert.equal(reopened.body.completed, false);

    const playback = await auth(api.get('/api/media/' + media.id + '/playback-url'), student).expect(200);
    await auth(api.get('/api/media/' + media.id + '/playback-url'), outsider).expect(403);
    const mediaUrl = new URL(playback.body.url);
    await api.get(mediaUrl.pathname + mediaUrl.search).set('Range', 'bytes=3-7').expect(206).expect('Content-Range', 'bytes 3-7/20');

    // Allocate-all allocates course across all active students regardless of department
    const otherDeptStudent = await login('cross-dept-student', 'STUDENT', true, 'CROSS-001');
    const allocRes = await auth(api.post(electivePath + '/allocate-all'), hod).send({ collegeWide: true }).expect(201);
    assert.equal(allocRes.body.collegeWide, true);
    assert.ok(allocRes.body.totalEnrolled >= 4);
    await auth(api.get(electivePath), otherDeptStudent).expect(200);
    const allEligible = await auth(api.get(electivePath + '/eligible-students'), lecturer).expect(200);
    assert.ok(allEligible.body.some((s: { id: string }) => s.id === otherDeptStudent.id));

    // Publishing a course created with collegeWide: true automatically allocates all active students
    const { body: autoAllCourse } = await auth(api.post('/api/courses'), lecturer).send({
      title: 'College Wide Induction', description: 'For all students', category: 'MANDATORY',
      branch: 'All', semester: 'Semester 3', subjectCode: 'ALL101', collegeWide: true
    }).expect(201);
    await auth(api.post('/api/courses/' + autoAllCourse.id + '/lessons'), lecturer).send(lessonData).expect(201);
    await auth(api.post('/api/courses/' + autoAllCourse.id + '/lifecycle'), hod).send({ action: 'publish' }).expect(201);
    await auth(api.get('/api/courses/' + autoAllCourse.id), otherDeptStudent).expect(200);
    await auth(api.get('/api/courses/' + autoAllCourse.id), student).expect(200);

    const date = academicDate();
    const dailyData = {
      courseId: course.id, date, unit: 'Unit 1', topic: 'Introduction', objectives: 'Write handwritten notes',
      requiredActivities: 'Complete exercise 1', deadline: new Date(Date.now() + 86400000).toISOString(), lessonIds: [lesson.id]
    };
    const { body: requirement } = await auth(api.post('/api/daily-learning/requirements'), lecturer).send(dailyData).expect(201);
    await auth(api.post('/api/daily-learning/requirements'), lecturer).send(dailyData).expect(409);

    // Digital notes endpoints must be completely removed
    await auth(api.post('/api/daily-notes'), student).send({ requirementId: requirement.id }).expect(404);

    // Student cannot mark their own physical notes as received or verified
    await auth(api.post('/api/physical-notes/verify'), student).send({ requirementId: requirement.id, studentId: student.id, status: 'RECEIVED' }).expect(403);
    await auth(api.post('/api/physical-notes/bulk-verify'), student).send({ items: [{ requirementId: requirement.id, studentId: student.id }], status: 'VERIFIED' }).expect(403);

    // Cannot verify before receipt, video completion, or activity completion
    await auth(api.post('/api/physical-notes/verify'), lecturer).send({ requirementId: requirement.id, studentId: student.id, status: 'VERIFIED' }).expect(409);

    // Faculty receives physical notebook and requests corrections
    await auth(api.post('/api/physical-notes/verify'), lecturer).send({ requirementId: requirement.id, studentId: student.id, status: 'RECEIVED', remarks: 'Notebook collected' }).expect(201);
    await auth(api.post('/api/physical-notes/verify'), lecturer).send({ requirementId: requirement.id, studentId: student.id, status: 'CORRECTIONS_REQUIRED', correctionsRequired: 'Add block diagram' }).expect(201);

    // Cannot verify while video and activity are incomplete
    await auth(api.post('/api/physical-notes/verify'), lecturer).send({ requirementId: requirement.id, studentId: student.id, status: 'VERIFIED' }).expect(409);

    // Student watches video and completes daily learning activity
    await auth(api.post('/api/learning/progress'), student).send({ lessonId: lesson.id, position: 6, from: 0, to: 6 }).expect(201);
    const resumed = await auth(api.get(path), student).expect(200);
    assert.equal(resumed.body.lessons[0].progress[0].position, 6);
    await auth(api.post('/api/learning/progress'), student).send({ lessonId: lesson.id, position: 10, from: 6, to: 10 }).expect(201);
    await auth(api.post('/api/physical-notes/verify'), lecturer).send({ requirementId: requirement.id, studentId: student.id, status: 'VERIFIED' }).expect(409);

    await auth(api.post('/api/daily-learning/requirements/' + requirement.id + '/complete-activity'), student).expect(201);

    // Bulk verification: student receives & under verification, student2 exempted
    await auth(api.post('/api/physical-notes/bulk-verify'), lecturer).send({
      items: [{ requirementId: requirement.id, studentId: student.id }],
      status: 'UNDER_VERIFICATION',
      remarks: 'Checking corrected notebook'
    }).expect(201);
    await auth(api.post('/api/physical-notes/verify'), lecturer).send({
      requirementId: requirement.id, studentId: student.id, status: 'VERIFIED', remarks: 'Verified after correction'
    }).expect(201);
    await auth(api.post('/api/physical-notes/verify'), lecturer).send({
      requirementId: requirement.id, studentId: student2.id, status: 'EXEMPTED', remarks: 'Medical leave'
    }).expect(201);

    // Verify all 3 physical tables have persisted records
    assert.equal((await db.queryOne<{ count: number }>('SELECT COUNT(*)::int AS "count" FROM "physical_notes_submissions"'))?.count, 2);
    assert.ok(((await db.queryOne<{ count: number }>('SELECT COUNT(*)::int AS "count" FROM "physical_notes_verifications"'))?.count ?? 0) >= 5);
    assert.ok(((await db.queryOne<{ count: number }>('SELECT COUNT(*)::int AS "count" FROM "physical_notes_review_history"'))?.count ?? 0) >= 5);

    const day = await auth(api.get('/api/daily-learning/today'), student).expect(200);
    assert.equal(day.body[0].status, 'Faculty Verified');
    assert.equal(day.body[0].dailyCompleted, true);
    assert.equal(day.body[0].videoCompletionPercent, 100);
    assert.ok(day.body[0].physicalSubmission.history.length >= 4);

    const alerts = await auth(api.get('/api/daily-learning/notifications'), student).expect(200);
    assert.equal(alerts.body[0].kind, 'FACULTY_VERIFIED');

    const empty = await auth(api.get('/api/daily-learning/today'), outsider).expect(200);
    assert.deepEqual(empty.body, []);

    const departmentReport = await auth(api.get('/api/monitoring/department'), hod).expect(200);
    assert.equal(departmentReport.body.find((r: { student: { id: string } }) => r.student.id === student.id).status, 'Faculty Verified');
    const otherReport = await auth(api.get('/api/monitoring/department'), outOfDepartment).expect(200);
    assert.deepEqual(otherReport.body, []);

    const summary = await auth(api.get('/api/monitoring/summary'), principal).expect(200);
    assert.equal(summary.body.verifiedCount, 1);
    assert.equal(summary.body.exemptedCount, 1);
    assert.equal(summary.body.departments.length, 1);

    await auth(api.get('/api/monitoring/institution'), principal).expect(200);
    const monCourses = await auth(api.get(`/api/monitoring/courses?date=${date}&courseId=${course.id}`), lecturer).expect(200);
    assert.ok(monCourses.body.courses.some((c: { id: string; registeredCount: number }) => c.id === course.id && c.registeredCount >= 2));
    assert.ok(monCourses.body.selectedCourse.sections.some((s: { students: { id: string }[] }) => s.students.some(st => st.id === student.id)));
    const analyticsUrl = '/api/students/' + student.id + '/analytics';
    const individual = await auth(api.get(analyticsUrl), principal).expect(200);
    assert.ok(individual.body.courses.some((entry: { id: string; notebooks: number }) => entry.id === course.id && entry.notebooks === 1));
    await auth(api.get(analyticsUrl), lecturer).expect(200);
    await auth(api.get(analyticsUrl), student).expect(403);
    const notice = await auth(api.post('/api/academic-notices/generate-daily'), lecturer).send({ date, published: true }).expect(201);
    assert.match(notice.body.body, /Faculty Verified: 1/);
    assert.ok(notice.body.dispatchedCount >= 1);

    const examNotice = await auth(api.post('/api/academic-notices'), lecturer)
      .send({
        title: 'Midterm Practical Schedule',
        body: 'Bring signed lab notebooks tomorrow.',
        published: true,
        noticeType: 'EXAM_SCHEDULE',
        targetAudience: 'ALL'
      })
      .expect(201);
    assert.ok(examNotice.body.dispatchedCount >= 2);
    const studentInbox = await auth(api.get('/api/notifications'), student).expect(200);
    assert.ok(studentInbox.body.some((n: { kind: string; title: string }) => n.kind === 'EXAM_SCHEDULE' && n.title === 'Midterm Practical Schedule'));
    const hodInbox = await auth(api.get('/api/notifications'), hod).expect(200);
    assert.ok(hodInbox.body.some((n: { kind: string; title: string }) => n.kind === 'EXAM_SCHEDULE' && n.title === 'Midterm Practical Schedule'));

    await auth(api.post('/api/notifications/dispatch'), principal)
      .send({
        title: 'Faculty Academic Review Meeting',
        message: 'All staff logins please review section status.',
        noticeType: 'URGENT_ALERT',
        targetAudience: 'STAFF'
      })
      .expect(201);
    const hodUrgent = await auth(api.get('/api/notifications'), hod).expect(200);
    assert.ok(hodUrgent.body.some((n: { kind: string; title: string }) => n.kind === 'URGENT_ALERT' && n.title === 'Faculty Academic Review Meeting'));
    const hodPollTok = await auth(api.get('/api/auth/notification-token'), hod).expect(200);
    const hodDeviceFeed = await api.get('/api/notifications/device-feed').set('Authorization', 'Bearer ' + hodPollTok.body.token).expect(200);
    assert.ok(hodDeviceFeed.body.some((n: { title: string }) => n.title === 'Faculty Academic Review Meeting'));
    await auth(api.get('/api/notifications/device-feed'), hod).expect(401);
    const studentUrgentCheck = await auth(api.get('/api/notifications'), student).expect(200);
    assert.ok(!studentUrgentCheck.body.some((n: { title: string }) => n.title === 'Faculty Academic Review Meeting'));
    await auth(api.post('/api/notifications/read-all'), student).expect(201);

    const csv = await auth(api.get('/api/reports/daily'), lecturer).expect(200);
    assert.match(csv.text, /Faculty Verified/);
    assert.match(csv.text, /PIN-001/);
    await auth(api.get('/api/reports/daily'), student).expect(403);

    const enrollmentCount = (await db.queryOne<{ count: number }>('SELECT COUNT(*)::int AS "count" FROM "Enrollment" WHERE "courseId" = $1', [course.id]))?.count ?? 0;
    await auth(api.post(path + '/lifecycle'), student).send({ action: 'delete' }).expect(403);
    await auth(api.post(path + '/lifecycle'), hod).send({ action: 'delete' }).expect(201);
    await auth(api.get(path), student).expect(403);
    const deleted = await auth(api.get('/api/courses?status=DELETED'), hod).expect(200);
    assert.ok(deleted.body.some((item: { id: string }) => item.id === course.id));
    await auth(api.post(path + '/lifecycle'), hod).send({ action: 'restore' }).expect(201);
    assert.equal((await db.queryOne<{ count: number }>('SELECT COUNT(*)::int AS "count" FROM "Enrollment" WHERE "courseId" = $1', [course.id]))?.count, enrollmentCount);
    await auth(api.post(path + '/lifecycle'), hod).send({ action: 'permanent_delete' }).expect(409);
    await auth(api.post(path + '/lifecycle'), hod).send({ action: 'delete' }).expect(201);
    await auth(api.post(path + '/lifecycle'), student).send({ action: 'permanent_delete' }).expect(403);
    const permDeleted = await auth(api.post(path + '/lifecycle'), hod).send({ action: 'permanent_delete' }).expect(201);
    assert.equal(permDeleted.body.deleted, true);
    assert.equal(await db.queryOne(`SELECT "id" FROM "Course" WHERE "id" = $1`, [course.id]), null);
    await auth(api.post('/api/auth/password'), student).send({ currentPassword: password, newPassword: '1234567' }).expect(400);
    await auth(api.post('/api/auth/password'), student).send({ currentPassword: password, newPassword: '12345678' }).expect(201);
    await auth(api.get('/api/auth/me'), student).expect(401);
    const relogin = await api.post('/api/auth/login').send({ identifier: 'student@test.invalid', password: '12345678' }).expect(201);
    const refreshed = await api.post('/api/auth/refresh').set('Cookie', String(relogin.headers['set-cookie'][0]).split(';')[0]).expect(201);
    const pollTok = await api.get('/api/auth/notification-token').set('Authorization', 'Bearer ' + refreshed.body.token).expect(200);
    await api.get('/api/notifications/device-feed').set('Authorization', 'Bearer ' + pollTok.body.token).expect(200);
    await api.post('/api/auth/refresh').set('Cookie', String(relogin.headers['set-cookie'][0]).split(';')[0]).expect(401);
    await api.post('/api/auth/logout').set('Cookie', String(refreshed.headers['set-cookie'][0]).split(';')[0]).expect(201);
    await api.get('/api/auth/me').set('Authorization', 'Bearer ' + refreshed.body.token).expect(401);
    await api.get('/api/notifications/device-feed').set('Authorization', 'Bearer ' + pollTok.body.token).expect(401);
  } finally {
    await app.close();
    await server.stop();
    await embedded.close();
    await rm(dir, { force: true, recursive: true });
  }
});

test('academic hierarchy, class teacher boundaries, evaluation register, marks, rankings, corrections & reports', async () => {
  const embedded = await PGlite.create();
  const server = new PGLiteSocketServer({ db: embedded, port: 0, host: '127.0.0.1' });
  const dir = await mkdtemp(join(tmpdir(), 'nexus-eval-'));
  const password = 'temporary-test-password';
  for (const entry of (await readdir('database/migrations', { withFileTypes: true })).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    await embedded.exec(await readFile(join('database/migrations', entry.name, 'migration.sql'), 'utf8'));
  }
  await server.start();
  const url = 'postgresql://postgres:postgres@' + server.getServerConn() + '/postgres?sslmode=disable&connection_limit=1';
  Object.assign(process.env, {
    DATABASE_URL: url, DIRECT_DATABASE_URL: url, JWT_ACCESS_SECRET: 'test-access-secret-at-least-32-bytes',
    JWT_REFRESH_SECRET: 'test-refresh-secret-at-least-32-bytes', STORAGE_PROVIDER: 'local', LOCAL_STORAGE_PATH: dir,
    MEDIA_SERVER_URL: 'http://localhost:3000', STORAGE_MAX_BYTES: '100', NODE_ENV: 'test'
  });
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new DatabaseErrors());
  try {
    await app.init();
    const db = app.get(Db);
    const api = supertest(app.getHttpServer());
    const digest = await hash(password);

    const createLogin = async (handle: string, role: 'ADMIN' | 'PRINCIPAL' | 'HOD' | 'LECTURER' | 'LAB_TECHNICIAN' | 'STUDENT', departmentId?: string, employeeId?: string, pin?: string) => {
      const email = handle + '@giet.invalid';
      const user = (await db.queryOne<{ id: string }>(
        'INSERT INTO "User" ("id", "name", "email", "roles", "password", "departmentId", "employeeId", "pin") VALUES ($1, $2, $3, ARRAY[$4::"Role"], $5, $6, $7, $8) RETURNING "id"',
        [randomUUID(), handle, email, role, digest, departmentId ?? null, employeeId ?? null, pin ?? null]
      ))!;
      const res = await api.post('/api/auth/login').send({ identifier: email, password }).expect(201);
      return { id: user.id, token: 'Bearer ' + res.body.token };
    };
    const auth = (request: supertest.Test, who: { token: string }) => request.set('Authorization', who.token);

    const principal = await createLogin('principal', 'PRINCIPAL', undefined, 'EMP-PR-1');
    const tree0 = await auth(api.get('/api/academics/tree'), principal).expect(200);
    assert.ok(tree0.body.institutions.some((i: { code: string }) => i.code === 'GIET-POLY'));
    const evalPeriodId = tree0.body.evaluationPeriods[0].id as string;
    const catByCode = new Map<string, string>(tree0.body.categories.map((c: { code: string; id: string }) => [c.code, c.id]));

    const deptRes = await auth(api.post('/api/academics/departments'), principal).send({ code: 'DCME', name: 'Computer Engineering' }).expect(201);
    const deptId = deptRes.body.id as string;
    const admin = await createLogin('admin', 'ADMIN');
    const facultyInput = { name: 'New Faculty', email: 'new-faculty@giet.invalid', employeeId: 'EMP-NEW-1', departmentId: deptId, role: 'LECTURER', password: '12345678' };
    await auth(api.post('/api/admin/faculty'), principal).send(facultyInput).expect(403);
    const createdFaculty = await auth(api.post('/api/admin/faculty'), admin).send(facultyInput).expect(201);
    assert.equal(createdFaculty.body.employeeId, facultyInput.employeeId);
    await auth(api.post('/api/admin/faculty'), admin).send(facultyInput).expect(409);
    await api.post('/api/auth/login').send({ identifier: facultyInput.employeeId, password: facultyInput.password }).expect(201);
    const hod = await createLogin('hod-dcme', 'HOD', deptId, 'EMP-HOD-1');
    const classTeacher = await createLogin('class-teacher', 'LECTURER', deptId, 'EMP-CT-1');
    const subjectFaculty = await createLogin('subject-faculty', 'LECTURER', deptId, 'EMP-SF-1');
    const labTech = await createLogin('lab-tech', 'LAB_TECHNICIAN', deptId, 'EMP-LT-1');

    const branchRes = await auth(api.post('/api/academics/branches'), hod).send({ departmentId: deptId, name: 'Computer Science Engineering', code: 'CME' }).expect(201);
    const secRes = await auth(api.post('/api/academics/sections'), hod).send({ branchId: branchRes.body.id, semester: 'Semester 3', name: 'CME-A' }).expect(201);
    const sectionId = secRes.body.id as string;

    const subRes = await auth(api.post('/api/academics/subjects'), hod).send({ code: 'CM-301', name: 'Data Structures', departmentId: deptId, subjectType: 'BOTH', maxMarks: 100 }).expect(201);
    const subjectId = subRes.body.id as string;

    await auth(api.post(`/api/sections/${sectionId}/class-teacher`), hod).send({ lecturerId: classTeacher.id }).expect(201);
    await auth(api.post(`/api/sections/${sectionId}/subject-faculty`), hod).send({ facultyId: subjectFaculty.id, subjectId, responsibility: 'THEORY' }).expect(201);
    await auth(api.post(`/api/sections/${sectionId}/lab-technicians`), hod).send({ technicianId: labTech.id, subjectId }).expect(201);

    // Register students directly into section preserving leading-zero PIN format & natural sort
    const s1Res = await auth(api.post(`/api/sections/${sectionId}/students`), classTeacher).send({
      name: 'Student Two', pin: '0024-CS-010', email: 's10@giet.invalid', password: 'password123', mobile: '9876543210'
    }).expect(201);
    const s2Res = await auth(api.post(`/api/sections/${sectionId}/students`), classTeacher).send({
      name: 'Student One', pin: '0024-CS-002', email: 's02@giet.invalid', password: 'password123'
    }).expect(201);
    const s3Res = await auth(api.post(`/api/sections/${sectionId}/students`), classTeacher).send({
      name: 'Student Three', pin: '0024-CS-001', email: 's01@giet.invalid', password: 'password123'
    }).expect(201);

    const directory = await auth(api.get(`/api/sections/${sectionId}/students`), classTeacher).expect(200);
    assert.deepEqual(directory.body.items.map((s: { pin: string }) => s.pin), ['0024-CS-001', '0024-CS-002', '0024-CS-010']);

    const s1Login = await api.post('/api/auth/login').send({ identifier: '0024-CS-001', password: 'password123' }).expect(201);
    const s1Token = { token: 'Bearer ' + s1Login.body.token };

    // Class teacher does NOT automatically have authority to verify notes for subject taught by another lecturer
    await auth(api.post('/api/physical-notes/evaluations'), classTeacher).send({
      sectionId, subjectId, studentId: s3Res.body.id, academicDate: academicDate(), submissionStatus: 'VERIFIED', publish: true, isDraft: false
    }).expect(403);

    // Physical notes are verification-only: marks and mark rubrics must be rejected
    await auth(api.post('/api/physical-notes/evaluations'), subjectFaculty).send({
      sectionId, subjectId, studentId: s3Res.body.id, academicDate: academicDate(), submissionStatus: 'VERIFIED', maxMarks: 20, awardedMarks: 19
    }).expect(400);
    await auth(api.post('/api/physical-notes/rubrics'), subjectFaculty).send({
      name: 'DS Unit 1 Notebook Rubric',
      subjectId,
      criteria: [{ name: 'Completeness', maxMarks: 10, description: 'All lecture topics' }]
    }).expect(400);

    // Rejecting physical notes for rewrite without instructions must fail
    await auth(api.post('/api/physical-notes/evaluations'), subjectFaculty).send({
      sectionId, subjectId, studentId: s3Res.body.id, academicDate: academicDate(), evaluationPeriodId: evalPeriodId,
      submissionStatus: 'RESUBMISSION_PENDING', isDraft: true, publish: false
    }).expect(400);

    // Students cannot verify their own notebooks
    await auth(api.post('/api/physical-notes/evaluations'), s1Token).send({
      sectionId, subjectId, studentId: s3Res.body.id, academicDate: academicDate(), submissionStatus: 'VERIFIED'
    }).expect(403);

    // Reject physical notes for rewrite, then approve & verify after rewrite (no marks)
    const rejectedNote = await auth(api.post('/api/physical-notes/evaluations'), subjectFaculty).send({
      sectionId, subjectId, studentId: s3Res.body.id, academicDate: academicDate(), evaluationPeriodId: evalPeriodId,
      submissionStatus: 'RESUBMISSION_PENDING', correctionsRequired: 'Rewrite Unit 1 stack trace diagrams cleanly', isDraft: true, publish: false
    }).expect(201);
    assert.equal(rejectedNote.body.isDraft, true);
    assert.equal(rejectedNote.body.publishedAt, null);

    const verifiedNote = await auth(api.post('/api/physical-notes/evaluations'), subjectFaculty).send({
      sectionId, subjectId, studentId: s3Res.body.id, academicDate: academicDate(), evaluationPeriodId: evalPeriodId,
      submissionStatus: 'VERIFIED', remarks: 'Rewritten cleanly and approved', publish: true, isDraft: false
    }).expect(201);
    assert.equal(verifiedNote.body.submissionStatus, 'VERIFIED');
    assert.equal(verifiedNote.body.correctionsRequired, null);

    await auth(api.post('/api/physical-notes/evaluations/bulk'), subjectFaculty).send({
      sectionId, subjectId, academicDate: academicDate(), evaluationPeriodId: evalPeriodId, confirm: true, isDraft: false, publish: true,
      items: [
        { studentId: s2Res.body.id, submissionStatus: 'VERIFIED', remarks: 'Verified notebook' },
        { studentId: s1Res.body.id, submissionStatus: 'VERIFIED', remarks: 'Verified notebook' }
      ]
    }).expect(201);

    // Marks Register: save 4 weighted categories (Assignments 20%, Practicals 20%, Internal Exam 20%, Course Assessment 40%) -> 20+20+20+40=100
    const saveCat = (studentId: string, catCode: string, obtainedMarks: number, maxMarks: number) =>
      auth(api.post('/api/evaluation/records'), subjectFaculty).send({
        studentId, sectionId, subjectId, evaluationPeriodId: evalPeriodId,
        categoryId: catByCode.get(catCode), title: `${catCode} Main`, maxMarks, obtainedMarks, isDraft: false
      }).expect(201);

    // Student 3 (0024-CS-001): Assign 18/20 + Pract 19/20 + Internal 19/20 + Exam 38/40 = 94% -> Rank 1
    await saveCat(s3Res.body.id, 'ASSIGNMENT', 18, 20);
    await saveCat(s3Res.body.id, 'PRACTICAL', 19, 20);
    await saveCat(s3Res.body.id, 'INTERNAL_EXAM', 19, 20);
    await saveCat(s3Res.body.id, 'COURSE_ASSESSMENT', 38, 40);

    // Student 2 (0024-CS-002): Assign 17/20 + Pract 17/20 + Internal 18/20 + Exam 36/40 = 88% -> Tied Rank 2
    await saveCat(s2Res.body.id, 'ASSIGNMENT', 17, 20);
    await saveCat(s2Res.body.id, 'PRACTICAL', 17, 20);
    await saveCat(s2Res.body.id, 'INTERNAL_EXAM', 18, 20);
    const s2Exam = await saveCat(s2Res.body.id, 'COURSE_ASSESSMENT', 36, 40);

    // Student 1 (0024-CS-010): Assign 18/20 + Pract 16/20 + Internal 18/20 + Exam 36/40 = 88% -> Tied Rank 2
    await saveCat(s1Res.body.id, 'ASSIGNMENT', 18, 20);
    await saveCat(s1Res.body.id, 'PRACTICAL', 16, 20);
    await saveCat(s1Res.body.id, 'INTERNAL_EXAM', 18, 20);
    await saveCat(s1Res.body.id, 'COURSE_ASSESSMENT', 36, 40);

    await auth(api.post('/api/results/calculate'), subjectFaculty).send({ sectionId, evaluationPeriodId: evalPeriodId }).expect(201);
    await auth(api.post('/api/results/publish'), hod).send({ sectionId, evaluationPeriodId: evalPeriodId }).expect(201);
    await auth(api.post('/api/results/publish'), hod).send({ sectionId, evaluationPeriodId: evalPeriodId }).expect(409);
    await auth(api.post('/api/physical-notes/evaluations'), subjectFaculty).send({
      sectionId, subjectId, studentId: s1Res.body.id, evaluationPeriodId: evalPeriodId,
      academicDate: '2026-08-20', submissionStatus: 'VERIFIED', isDraft: false, publish: true
    }).expect(409);

    const rankRes = await auth(api.post('/api/rankings/calculate'), hod).send({ scopeType: 'SECTION', scopeId: sectionId, evaluationPeriodId: evalPeriodId }).expect(201);
    assert.equal(rankRes.body.cohorts.find((c: { scopeType: string; scopeId: string }) => c.scopeType === 'SECTION' && c.scopeId === sectionId)?.comparable, true);
    const sectionRanks = await auth(api.get(`/api/rankings/section/${sectionId}`), hod).expect(200);
    const snapMap = new Map<string, number | null>(sectionRanks.body.map((x: { studentId: string; rank: number | null }) => [x.studentId, x.rank]));
    assert.equal(snapMap.get(s3Res.body.id), 1);
    assert.equal(snapMap.get(s2Res.body.id), 2);
    assert.equal(snapMap.get(s1Res.body.id), 2);

    // Published marks cannot be silently overwritten without correction workflow
    await auth(api.post('/api/evaluation/records'), subjectFaculty).send({
      studentId: s2Res.body.id, sectionId, subjectId, evaluationPeriodId: evalPeriodId,
      categoryId: catByCode.get('COURSE_ASSESSMENT'), title: 'COURSE_ASSESSMENT Main', maxMarks: 40, obtainedMarks: 40, isDraft: false
    }).expect(409);

    // Submit & approve official correction -> raises 0024-CS-002 from 88% to 92% (still Rank 2, breaks tie above 0024-CS-010)
    const corr = await auth(api.post('/api/results/corrections'), subjectFaculty).send({
      evaluationRecordId: s2Exam.body.id, revisedMarks: 40, reason: 'Re-totaling verification confirmed 40/40'
    }).expect(201);
    await auth(api.post(`/api/results/corrections/${corr.body.id}/approve`), hod).send({ approve: true }).expect(201);

    // Lab technician cannot award final practical marks on course practicals
    const courseRes = await auth(api.post('/api/courses'), subjectFaculty).send({
      title: 'DS Practical Lab', description: 'Lab work', category: 'MANDATORY', branch: 'Computer Science Engineering', semester: 'Semester 3', subjectCode: 'CM-301', sectionId, subjectId
    }).expect(201);
    await auth(api.post(`/api/courses/${courseRes.body.id}/lessons`), subjectFaculty).send({ title: 'Stacks', unit: 'Unit 1', chapter: 'Ch 1', position: 1, duration: 120 }).expect(201);
    await auth(api.post(`/api/courses/${courseRes.body.id}/submit-review`), subjectFaculty).expect(201);
    await auth(api.post(`/api/courses/${courseRes.body.id}/approve`), hod).expect(201);
    await auth(api.post(`/api/courses/${courseRes.body.id}/publish`), hod).expect(201);
    await auth(api.post(`/api/courses/${courseRes.body.id}/enroll`), subjectFaculty).send({ studentId: s3Res.body.id }).expect(201);
    const prac = await auth(api.post(`/api/courses/${courseRes.body.id}/practicals`), labTech).send({
      studentId: s3Res.body.id, date: academicDate(), topic: 'Stack Push Pop', observations: 'Completed accurately', notebookReceived: true, maxMarks: 20
    }).expect(201);
    await auth(api.patch(`/api/practicals/${prac.body.id}/grade`), labTech).send({ marks: 19 }).expect(403);
    await auth(api.patch(`/api/practicals/${prac.body.id}/grade`), subjectFaculty).send({ marks: 19 }).expect(200);

    // Student portal, profile, executive telemetry & PDF/CSV reports
    const myRes = await auth(api.get('/api/students/me/results'), s1Token).expect(200);
    assert.equal(myRes.body.subjectMarks.length, 1);
    assert.equal(myRes.body.academicResults[0].percentage, 94);
    await auth(api.post('/api/rankings/alias'), s1Token).send({ alias: 'CodeFalcon' }).expect(403);
    const myRnk = await auth(api.get('/api/students/me/rankings'), s1Token).expect(200);
    assert.equal(myRnk.body.preferences.name, 'Student Three');
    assert.equal(myRnk.body.rankings[0].rank, 1);

    const studProf = await auth(api.get('/api/students/0024-CS-001/academic-profile'), principal).expect(200);
    assert.equal(studProf.body.institutional.classTeacher.id, classTeacher.id);

    const exec = await auth(api.get('/api/monitoring/executive'), principal).expect(200);
    assert.ok(exec.body.totals.physicalNotesVerified >= 3);

    const pdfRep = await auth(api.get(`/api/reports/academic?type=RANKINGS&format=PDF&sectionId=${sectionId}`), hod).expect(200);
    assert.equal(pdfRep.body.subarray(0, 5).toString('utf8'), '%PDF-');
    const csvRep = await auth(api.get(`/api/reports/academic?type=RESULTS&format=CSV&sectionId=${sectionId}`), classTeacher).expect(200);
    assert.match(csvRep.text, /0024-CS-001/);
    const notesRep = await auth(api.get(`/api/reports/academic?type=PHYSICAL_NOTES&format=CSV&sectionId=${sectionId}`), classTeacher).expect(200);
    assert.match(notesRep.text, /Verification Status/);
    assert.doesNotMatch(notesRep.text, /"Awarded"/);

    // Administrator & Management user + academic unit CRUD controls
    const vpCreated = await auth(api.post('/api/admin/users'), principal).send({
      name: 'Campus VP',
      email: 'vp-mgmt@giet.invalid',
      employeeId: 'EMP-VP-9',
      role: 'VICE_PRINCIPAL',
      password: 'password123'
    }).expect(201);
    assert.deepEqual(vpCreated.body.roles, ['VICE_PRINCIPAL']);
    await auth(api.post('/api/admin/users'), hod).send({
      name: 'Disallowed Exec',
      email: 'bad-hod-exec@giet.invalid',
      role: 'PRINCIPAL',
      departmentId: deptId,
      password: 'password123'
    }).expect(403);
    const hodCreatedLec = await auth(api.post('/api/admin/users'), hod).send({
      name: 'Dept Lecturer Two',
      email: 'lec2@giet.invalid',
      employeeId: 'EMP-LEC-2',
      role: 'LECTURER',
      departmentId: deptId,
      password: 'password123'
    }).expect(201);

    // Bulk faculty / staff sheet creation enforces HOD boundaries and resolves departments & role aliases per row
    await auth(api.post('/api/admin/users/bulk'), hod).send({
      users: [{ name: 'Bad Role', email: 'badhod@giet.invalid', employeeId: 'EMP-BAD-1', role: 'PRINCIPAL', password: 'password123' }]
    }).expect(403);
    await auth(api.post('/api/admin/users/bulk'), hod).send({
      users: [{ name: 'Out Dept', email: 'outfac@giet.invalid', employeeId: 'EMP-OUT-1', role: 'LECTURER', department: 'OTHER-DEPT', password: 'password123' }]
    }).expect(403);

    const bulkFacultyRes = await auth(api.post('/api/admin/users/bulk'), principal).send({
      users: [
        {
          name: 'Bulk Lecturer One',
          email: 'bulk-lec1@giet.invalid',
          employeeId: 'EMP-BULK-1',
          role: 'Lecturer',
          department: 'CS',
          mobile: '+919111122222',
          password: 'password123'
        },
        {
          name: 'Bulk Lab Tech One',
          email: 'bulk-lab1@giet.invalid',
          employeeId: 'EMP-BULK-2',
          role: 'Lab Technician',
          department: 'Electronics',
          password: 'password123'
        }
      ]
    }).expect(201);
    assert.equal(bulkFacultyRes.body.createdCount, 2);
    const dupBulkFacultyRes = await auth(api.post('/api/admin/users/bulk'), principal).send({
      users: [{ name: 'Dup Emp', email: 'dup-emp@giet.invalid', employeeId: 'EMP-BULK-1', role: 'LECTURER', department: 'CS', password: 'password123' }]
    }).expect(201);
    assert.equal(dupBulkFacultyRes.body.createdCount, 0);
    assert.equal(dupBulkFacultyRes.body.skippedCount, 1);
    const bulkFacultyLogin = await api.post('/api/auth/login').send({ identifier: 'EMP-BULK-1', password: 'password123' }).expect(201);
    assert.ok(bulkFacultyLogin.body.token);
    const updatedVp = await auth(api.patch(`/api/admin/users/${vpCreated.body.id}`), admin).send({
      name: 'Campus VP Updated',
      mobile: '+919876500001'
    }).expect(200);
    assert.equal(updatedVp.body.name, 'Campus VP Updated');
    await auth(api.delete(`/api/admin/users/${principal.id}`), principal).expect(403);
    await auth(api.delete(`/api/admin/users/${admin.id}`), principal).expect(403);
    await auth(api.delete(`/api/admin/users/${hodCreatedLec.body.id}`), hod).expect(200);
    await auth(api.delete(`/api/admin/users/${vpCreated.body.id}`), principal).expect(200);
    const tempSec = await auth(api.post('/api/admin/academic-structure'), principal).send({
      kind: 'section',
      branchId: branchRes.body.id,
      semester: 'Semester 4',
      name: 'CME-TEMP'
    }).expect(201);
    await auth(api.delete(`/api/admin/academic-structure/section/${tempSec.body.id}`), principal).expect(200);

    // Promote section to next semester, next year, and promote entire branch cleanly
    const treeNow = await auth(api.get('/api/academics/tree'), principal).expect(200);
    const sem3 = treeNow.body.academicYears[0].yearsOfStudy
      .flatMap((y: { semesters: { id: string; number: number; name: string }[] }) => y.semesters)
      .find((s: { number: number }) => s.number === 3);
    assert.ok(sem3);
    const promoSec = await auth(api.post('/api/academics/sections'), hod).send({
      branchId: branchRes.body.id,
      semesterId: sem3.id,
      name: 'CME-PROMO'
    }).expect(201);
    const promoStud = await auth(api.post(`/api/sections/${promoSec.body.id}/students`), hod).send({
      name: 'Promo Student',
      pin: '0024-CS-PROMO',
      email: 'promo-stud@giet.invalid',
      password: 'password123'
    }).expect(201);

    await auth(api.post(`/api/academics/sections/${promoSec.body.id}/promote`), subjectFaculty).send({ promotionType: 'NEXT_SEMESTER' }).expect(403);
    const semPromo = await auth(api.post(`/api/academics/sections/${promoSec.body.id}/promote`), hod).send({
      promotionType: 'NEXT_SEMESTER',
      mode: 'rollover'
    }).expect(201);
    assert.equal(semPromo.body.fromSemester, 'Semester 3');
    assert.equal(semPromo.body.toSemester, 'Semester 4');
    assert.equal(semPromo.body.promotedStudentsCount, 1);

    const studRowAfterSem = await db.queryOne<{ sectionId: string }>(`SELECT "sectionId" FROM "User" WHERE "id" = $1`, [promoStud.body.id]);
    assert.equal(studRowAfterSem?.sectionId, semPromo.body.destinationSectionId);

    const yearPromo = await auth(api.post(`/api/academics/sections/${semPromo.body.destinationSectionId}/promote`), hod).send({
      promotionType: 'NEXT_YEAR',
      mode: 'rollover'
    }).expect(201);
    assert.equal(yearPromo.body.toSemester, 'Semester 5');
    assert.equal(yearPromo.body.promotedStudentsCount, 1);

    const branchPromo = await auth(api.post(`/api/academics/branches/${branchRes.body.id}/promote`), hod).send({
      promotionType: 'NEXT_SEMESTER',
      sourceSemesterId: treeNow.body.academicYears[0].yearsOfStudy
        .flatMap((y: { semesters: { id: string; number: number }[] }) => y.semesters)
        .find((s: { number: number }) => s.number === 5).id
    }).expect(201);
    assert.ok(branchPromo.body.promotedCount >= 1);
    assert.ok(branchPromo.body.totalStudentsMoved >= 1);
    assert.ok(branchPromo.body.promoted.some((p: { sectionName: string; toSemester: string }) => p.sectionName === 'CME-PROMO' && p.toSemester === 'Semester 6'));

    // Sheet-only bulk registration reads department, branch, semester, section, mobile per row without manual selectors
    await auth(api.post('/api/students/bulk'), hod).send({
      students: [{
        name: 'Out Dept Sheet Student',
        pin: '24-ECE-999',
        email: 'out-sheet@giet.invalid',
        password: 'password123',
        department: 'ECE-EXTERNAL',
        branch: 'Electronics',
        semester: 'Semester 3',
        section: 'A'
      }]
    }).expect(403);

    const sheetBatch = await auth(api.post('/api/students/bulk'), principal).send({
      students: [
        {
          name: 'Sheet AI Student',
          pin: '24-AI-001',
          email: 'sheet-ai@giet.invalid',
          password: 'password123',
          department: 'CS',
          branch: 'AI and Machine Learning',
          semester: 'Sem 3',
          section: 'A',
          mobile: '+919000011111',
          academicYear: treeNow.body.academicYears[0].label
        },
        {
          name: 'Sheet ECE Student',
          pin: '24-EC-001',
          email: 'sheet-ec@giet.invalid',
          password: 'password123',
          department: 'Electronics',
          branch: 'ECE Core',
          semester: 'Semester 5',
          section: 'B',
          mobile: '+919000022222'
        }
      ]
    }).expect(201);
    assert.equal(sheetBatch.body.length, 2);

    const directoryAfterSheet = await auth(api.get('/api/students'), principal).expect(200);
    const aiStud = directoryAfterSheet.body.find((s: { pin: string }) => s.pin === '24-AI-001');
    const ecStud = directoryAfterSheet.body.find((s: { pin: string }) => s.pin === '24-EC-001');
    assert.ok(aiStud);
    assert.equal(aiStud.mobile, '+919000011111');
    assert.equal(aiStud.section?.branch?.name, 'AI and Machine Learning');
    assert.equal(aiStud.section?.semester, 'Semester 3');
    assert.equal(aiStud.section?.name, 'A');
    assert.ok(ecStud);
    assert.equal(ecStud.mobile, '+919000022222');
    assert.equal(ecStud.department?.name, 'Electronics');
    assert.equal(ecStud.section?.branch?.name, 'ECE Core');
    assert.equal(ecStud.section?.semester, 'Semester 5');
    assert.equal(ecStud.section?.name, 'B');

    // Physical notebook verification works even in a newly created section with no mapped subjects yet (for Admin/Principal/HOD)
    const noSubSecRes = await auth(api.get(`/api/sections/${aiStud.section.id}/physical-notes`), principal).expect(200);
    assert.ok(noSubSecRes.body.rows.some((r: { studentId: string }) => r.studentId === aiStud.id));
    await auth(api.post('/api/physical-notes/evaluations'), subjectFaculty).send({
      sectionId: aiStud.section.id,
      subjectId: '',
      studentId: aiStud.id,
      submissionStatus: 'VERIFIED',
      isDraft: false,
      publish: true
    }).expect(403);
    const autoSubApprove = await auth(api.post('/api/physical-notes/evaluations'), principal).send({
      sectionId: aiStud.section.id,
      subjectId: '',
      studentId: aiStud.id,
      submissionStatus: 'VERIFIED',
      isDraft: false,
      publish: true
    }).expect(201);
    assert.equal(autoSubApprove.body.submissionStatus, 'VERIFIED');
    const afterAutoApprove = await auth(api.get(`/api/sections/${aiStud.section.id}/physical-notes`), principal).expect(200);
    const approvedRow = afterAutoApprove.body.rows.find((r: { studentId: string }) => r.studentId === aiStud.id);
    assert.equal(approvedRow?.submissionStatus, 'VERIFIED');

    // Name letters-only validation, encrypted user creation, structured PIN parsing (24295-AI-001), auto role employeeId, mobile update, and Google Authenticator TOTP 2FA
    await auth(api.post('/api/admin/users'), principal).send({
      name: 'Invalid123 Name',
      email: 'bad-name@giet.invalid',
      role: 'LECTURER',
      departmentId: deptId,
      password: 'password123'
    }).expect(400);

    const previewHod = await auth(api.get('/api/admin/next-employee-id?role=HOD'), principal).expect(200);
    assert.match(previewHod.body.employeeId, /^GIET-HOD-\d{3}$/);

    const autoStaffRes = await auth(api.post('/api/admin/users'), principal).send({
      name: 'Dr. Kavitha Rao',
      email: 'kavitha@giet.invalid',
      role: 'LECTURER',
      departmentId: deptId,
      mobile: '+91 98765 01234',
      password: 'password123'
    }).expect(201);
    assert.match(autoStaffRes.body.employeeId, /^GIET-LEC-\d{3}$/);
    assert.equal(autoStaffRes.body.mobile, '+919876501234');

    const bulkAutoRes = await auth(api.post('/api/admin/users/bulk'), principal).send({
      users: [
        { name: 'Ramesh Babu', email: 'ramesh@giet.invalid', role: 'Lab Technician', department: 'CS', password: 'password123' },
        { name: 'Sunitha Devi', email: 'sunitha@giet.invalid', role: 'HOD', department: 'CS', password: 'password123' }
      ]
    }).expect(201);
    assert.match(bulkAutoRes.body.users[0].employeeId, /^GIET-LAB-\d{3}$/);
    assert.match(bulkAutoRes.body.users[1].employeeId, /^GIET-HOD-\d{3}$/);

    const staffRowDb = await db.queryOne<{ encrypted_profile: string | null }>(
      `SELECT "encrypted_profile" FROM "User" WHERE "id" = $1`,
      [autoStaffRes.body.id]
    );
    assert.ok(staffRowDb?.encrypted_profile);
    const decryptedStaff = JSON.parse(decryptSecret(staffRowDb.encrypted_profile));
    assert.equal(decryptedStaff.name, 'Dr. Kavitha Rao');
    assert.equal(decryptedStaff.mobile, '+919876501234');
    assert.equal(decryptedStaff.employeeId, autoStaffRes.body.employeeId);

    // Structured Student PIN parsing: 24295-ai-001 => Joined 2024, College 295, Branch AI, PIN 001
    const pinStudBatch = await auth(api.post('/api/students/bulk'), principal).send({
      students: [{
        name: 'Kiranmai Naidu',
        pin: '24295-ai-001',
        email: 'kiranmai@giet.invalid',
        password: 'password123',
        department: 'CS',
        semester: 'Semester 3',
        section: 'A',
        mobile: '9876509988'
      }]
    }).expect(201);
    const pinStudLogin = await api.post('/api/auth/login').send({ identifier: '24295-AI-001', password: 'password123' }).expect(201);
    const pinStudToken = { token: 'Bearer ' + pinStudLogin.body.token };
    const pinProfile = await auth(api.get('/api/auth/student-profile'), pinStudToken).expect(200);
    assert.equal(pinProfile.body.pin, '24295-AI-001');
    assert.equal(pinProfile.body.pinDetails.joinedYear, '2024');
    assert.equal(pinProfile.body.pinDetails.collegeCode, '295');
    assert.equal(pinProfile.body.pinDetails.branchCode, 'AI');
    assert.equal(pinProfile.body.pinDetails.pinNumber, '001');
    assert.equal(pinProfile.body.mobile, '9876509988');
    assert.equal(pinProfile.body.totpEnabled, false);
    await auth(api.post('/api/auth/2fa/setup'), { token: 'Bearer ' + pinStudLogin.body.token }).send({}).expect(403);

    // Staff profile mobile update + Google Authenticator TOTP QR setup, verification & 2FA login
    const staffLogin = await api.post('/api/auth/login').send({ identifier: autoStaffRes.body.employeeId, password: 'password123' }).expect(201);
    const staffAuth = { token: 'Bearer ' + staffLogin.body.token };
    const updatedStaffProfile = await auth(api.post('/api/auth/profile'), staffAuth).send({
      name: 'Dr. Kavitha Rao M',
      email: 'kavitha@giet.invalid',
      mobile: '+919876509999',
      currentPassword: 'password123'
    }).expect(201);
    assert.equal(updatedStaffProfile.body.mobile, '+919876509999');

    const setup2fa = await auth(api.post('/api/auth/2fa/setup'), staffAuth).send({}).expect(201);
    assert.ok(setup2fa.body.secret);
    assert.match(setup2fa.body.otpauthUri, /^otpauth:\/\/totp\//);
    assert.match(setup2fa.body.qrDataUrl, /^data:image\/png;base64,/);
    assert.match(setup2fa.body.qrSvg, /<svg/);

    await auth(api.post('/api/auth/2fa/verify'), staffAuth).send({ code: '000000' }).expect(401);
    const totpNow = generateTotpCode(setup2fa.body.secret);
    const enabled2fa = await auth(api.post('/api/auth/2fa/verify'), staffAuth).send({ code: totpNow }).expect(201);
    assert.equal(enabled2fa.body.enabled, true);

    const checkCode = await auth(api.post('/api/auth/2fa/verify-code'), staffAuth).send({ code: generateTotpCode(setup2fa.body.secret) }).expect(201);
    assert.equal(checkCode.body.valid, true);

    const challengeLogin = await api.post('/api/auth/login').send({ identifier: 'kavitha@giet.invalid', password: 'password123' }).expect(201);
    assert.equal(challengeLogin.body.requiresTwoFactor, true);
    assert.ok(challengeLogin.body.challengeToken);
    assert.equal(challengeLogin.body.token, undefined);

    await api.post('/api/auth/login/2fa').send({ challengeToken: challengeLogin.body.challengeToken, code: '999999' }).expect(401);
    const final2faLogin = await api.post('/api/auth/login/2fa').send({
      challengeToken: challengeLogin.body.challengeToken,
      code: generateTotpCode(setup2fa.body.secret)
    }).expect(201);
    assert.ok(final2faLogin.body.token);

    await auth(api.post('/api/auth/2fa/disable'), staffAuth).send({ currentPassword: 'password123' }).expect(201);
    const plainLogin = await api.post('/api/auth/login').send({ identifier: 'kavitha@giet.invalid', password: 'password123' }).expect(201);
    assert.ok(plainLogin.body.token);
    assert.equal(plainLogin.body.requiresTwoFactor, undefined);

    // Mobile auto-update version manifest endpoint
    const mobileVer = await api.get('/api/mobile/version').expect(200);
    assert.equal(mobileVer.body.versionCode, 14);
    assert.equal(mobileVer.body.versionName, '1.6.7');
    assert.match(mobileVer.body.apkUrl, /\/downloads\/NEXUS-LMS\.apk$/);

    // Contact directory & support message endpoints + Administration inbox
    const contactDir = await auth(api.get('/api/contact/directory'), { token: 'Bearer ' + pinStudLogin.body.token }).expect(200);
    assert.equal(contactDir.body.institution, 'GIET Polytechnic College');
    assert.ok(Array.isArray(contactDir.body.contacts));
    assert.ok(contactDir.body.contacts.every((c: { role: string }) => c.role === 'HOD'));
    const contactMsg = await auth(api.post('/api/contact/message'), { token: 'Bearer ' + pinStudLogin.body.token }).send({
      category: 'Mobile App & Notifications',
      subject: 'Update check help',
      message: 'Please confirm automatic APK update rollout status.',
      mobile: '9876509988'
    }).expect(201);
    assert.equal(contactMsg.body.ok, true);
    assert.ok(contactMsg.body.id);
    assert.ok(contactMsg.body.recipientsNotified >= 1);

    const adminInbox = await auth(api.get('/api/admin/contact-messages'), principal).expect(200);
    assert.ok(adminInbox.body.some((m: { id: string; subject: string; status: string }) => m.id === contactMsg.body.id && m.status === 'OPEN'));
    const resolvedMail = await auth(api.patch(`/api/admin/contact-messages/${contactMsg.body.id}`), principal).send({
      status: 'RESOLVED',
      adminReply: 'Release v1.6.7 is active and verified.'
    }).expect(200);
    assert.equal(resolvedMail.body.status, 'RESOLVED');
    assert.equal(resolvedMail.body.adminReply, 'Release v1.6.7 is active and verified.');

    // Bulk registration skips both in-sheet and already-registered duplicates cleanly
    const dedupStudBatch = await auth(api.post('/api/students/bulk'), principal).send({
      students: [
        { name: 'Kiranmai Naidu', pin: '24295-ai-001', email: 'kiranmai@giet.invalid', password: 'password123', department: 'CS', semester: 'Semester 3', section: 'A' },
        { name: 'Fresh Student', pin: '24295-ai-099', email: 'fresh-dup@giet.invalid', password: 'password123', department: 'CS', semester: 'Semester 3', section: 'A' },
        { name: 'Fresh Student Dup', pin: '24295-ai-099', email: 'fresh-dup2@giet.invalid', password: 'password123', department: 'CS', semester: 'Semester 3', section: 'A' }
      ]
    }).expect(201);
    assert.equal(dedupStudBatch.body.length, 1);

    const dedupStaffBatch = await auth(api.post('/api/admin/users/bulk'), principal).send({
      users: [
        { name: 'Ramesh Babu', email: 'ramesh@giet.invalid', role: 'Lab Technician', department: 'CS', password: 'password123' },
        { name: 'New Faculty', email: 'new-faculty-dedup@giet.invalid', role: 'LECTURER', department: 'CS', password: 'password123' },
        { name: 'New Faculty Dup', email: 'new-faculty-dedup@giet.invalid', role: 'LECTURER', department: 'CS', password: 'password123' }
      ]
    }).expect(201);
    assert.equal(dedupStaffBatch.body.createdCount, 1);
    assert.equal(dedupStaffBatch.body.skippedCount, 2);

    // Failed login count clears on successful login instead of triggering spurious 429 later
    for (let i = 0; i < 6; i++) {
      await api.post('/api/auth/login').send({ identifier: 'kavitha@giet.invalid', password: 'wrongpass' }).expect(401);
    }
    await api.post('/api/auth/login').send({ identifier: 'kavitha@giet.invalid', password: 'password123' }).expect(201);
    for (let i = 0; i < 6; i++) {
      await api.post('/api/auth/login').send({ identifier: 'kavitha@giet.invalid', password: 'wrongpass' }).expect(401);
    }
    const postRecoveryLogin = await api.post('/api/auth/login').send({ identifier: 'kavitha@giet.invalid', password: 'password123' }).expect(201);
    assert.ok(postRecoveryLogin.body.token);
  } finally {
    await app.close();
    await server.stop();
    await embedded.close();
    await rm(dir, { force: true, recursive: true });
  }
});
