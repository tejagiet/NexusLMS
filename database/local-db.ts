import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

export async function startLocalDb(options: { dataDir?: string; migrationsDir?: string; port?: number; host?: string } = {}) {
  const dataDir = options.dataDir ?? resolve(process.cwd(), 'media-data/demo-db');
  const migrationsDir = options.migrationsDir ?? resolve(process.cwd(), 'database/migrations');
  const port = options.port ?? 5433;
  const host = options.host ?? '127.0.0.1';

  mkdirSync(resolve(dataDir, '..'), { recursive: true });
  const db = await PGlite.create(dataDir);
  await db.exec('CREATE TABLE IF NOT EXISTS "_nexus_local_migrations" ("name" TEXT PRIMARY KEY, "applied_at" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)');

  const existingUser = await db.query<{ table_name: string | null }>("SELECT to_regclass('public.\"User\"')::text AS table_name");
  if (existingUser.rows[0].table_name) {
    await db.exec('INSERT INTO "_nexus_local_migrations" ("name") VALUES (\'20261201000000_initial\') ON CONFLICT DO NOTHING');
  }
  const existingPhysical = await db.query<{ table_name: string | null }>("SELECT to_regclass('public.\"physical_notes_submissions\"')::text AS table_name");
  if (existingPhysical.rows[0].table_name) {
    await db.exec('INSERT INTO "_nexus_local_migrations" ("name") VALUES (\'20261201120000_physical_notes_workflow\') ON CONFLICT DO NOTHING');
  }

  const applied = new Set((await db.query<{ name: string }>('SELECT "name" FROM "_nexus_local_migrations"')).rows.map(row => row.name));
  const entries = readdirSync(migrationsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (applied.has(entry.name)) continue;
    const sql = readFileSync(join(migrationsDir, entry.name, 'migration.sql'), 'utf8');
    await db.exec(sql);
    await db.query('INSERT INTO "_nexus_local_migrations" ("name") VALUES ($1) ON CONFLICT DO NOTHING', [entry.name]);
    console.log('Applied local database migration: ' + entry.name);
  }

  const server = new PGLiteSocketServer({ db, port, host, maxConnections: 8 });
  await server.start();
  return {
    db,
    server,
    async close() {
      await server.stop();
      await db.close();
    }
  };
}

if (require.main === module) {
  void startLocalDb()
    .then(handle => {
      console.log('Development PostgreSQL endpoint ready on 127.0.0.1:5433');
      process.on('SIGINT', () => { void handle.close().then(() => process.exit(0)); });
      process.on('SIGTERM', () => { void handle.close().then(() => process.exit(0)); });
    })
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
}
