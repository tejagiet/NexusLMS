import assert from 'node:assert/strict';
import { NestFactory } from '@nestjs/core';
import supertest from 'supertest';
import { AppModule, DatabaseErrors } from '../src/server/main';

async function check() {
  const database = new URL(process.env.DATABASE_URL ?? '');
  assert.match(database.hostname, /\.neon\.tech$/, 'The smoke test requires the intended Neon profile');
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new DatabaseErrors());
  try {
    await app.init();
    const request = supertest(app.getHttpServer());
    const health = await request.get('/api/health').expect(200);
    assert.equal(health.body.status, 'ok');
    const login = await request.post('/api/auth/login').send({ identifier: 'student@demo.nexus.invalid', password: process.env.DEMO_PASSWORD }).expect(201);
    const courses = await request.get('/api/courses').set('Authorization', 'Bearer ' + login.body.token).expect(200);
    assert.ok(Array.isArray(courses.body));
    await request.post('/api/auth/logout').set('Cookie', String(login.headers['set-cookie'][0]).split(';')[0]).expect(201);
    const principal = await request.post('/api/auth/login').send({ identifier: 'principal@demo.nexus.invalid', password: process.env.DEMO_PASSWORD }).expect(201);
    try {
      const token = 'Bearer ' + principal.body.token;
      const summary = await request.get('/api/students/analytics').set('Authorization', token).expect(200);
      assert.ok(Array.isArray(summary.body));
      const directory = await request.get('/api/students').set('Authorization', token).expect(200);
      const student = directory.body.find((entry: { pin: string }) => entry.pin === 'DEMO-PIN-1');
      assert.ok(student, 'The seeded demo student is available');
      const analytics = await request.get('/api/students/' + student.id + '/analytics').set('Authorization', token).expect(200);
      assert.ok(Array.isArray(analytics.body.courses));
    } finally {
      await request.post('/api/auth/logout').set('Cookie', String(principal.headers['set-cookie'][0]).split(';')[0]).expect(201);
    }
    console.log('Neon-backed login, catalog, student directory, analytics summary and individual analytics passed.');
  } finally { await app.close(); }
}
void check().catch(error => { console.error(error.name + ': ' + String(error.message).replace(/postgres(?:ql)?:\/\/[^\s`"'<>]+/g, '[database URL]')); process.exitCode = 1; });
