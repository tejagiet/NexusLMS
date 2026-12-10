import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { NestFactory } from '@nestjs/core';
import { AppModule, DatabaseErrors } from '../src/server/main';
import { Db } from '../src/server/core';
import { seed } from '../database/seed';

async function main() {
  const embedded = await PGlite.create();
  for (const entry of (await readdir('database/migrations', { withFileTypes: true })).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    await embedded.exec(await readFile(join('database/migrations', entry.name, 'migration.sql'), 'utf8'));
  }
  const socket = new PGLiteSocketServer({ db: embedded, port: 0, host: '127.0.0.1' });
  await socket.start();
  const url = 'postgresql://postgres:postgres@' + socket.getServerConn() + '/postgres?sslmode=disable&connection_limit=1';
  Object.assign(process.env, { DATABASE_URL: url, DIRECT_DATABASE_URL: url, NODE_ENV: 'development' });
  const media = await mkdtemp(join(tmpdir(), 'nexus-browser-'));
  process.env.STORAGE_PROVIDER = 'local';
  process.env.LOCAL_STORAGE_PATH = media;
  const app = await NestFactory.create(AppModule, { logger: ['warn', 'error'] });
  try {
    await seed(app.get(Db));
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new DatabaseErrors());
    const web = resolve('dist');
    app.use(express.static(web));
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    process.env.FRONTEND_URL = origin;
    process.env.MEDIA_SERVER_URL = origin;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, ['tests/browser-smoke.cjs'], { cwd: process.cwd(), env: { ...process.env, NEXUS_DEMO_WEB: origin }, stdio: 'inherit' });
      child.once('error', reject);
      child.once('exit', code => code === 0 ? resolve() : reject(new Error('Browser smoke process failed')));
    });
  } finally {
    await app.close();
    await socket.stop();
    await embedded.close();
    await rm(media, { force: true, recursive: true });
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
