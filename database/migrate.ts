import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from 'pg';

export async function runMigrations(options: { databaseUrl?: string; migrationsDir?: string } = {}) {
  const url = options.databaseUrl ?? process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DIRECT_DATABASE_URL or DATABASE_URL must be set');
  const parsed = new URL(url);
  const useSsl = parsed.hostname.endsWith('.neon.tech') || parsed.searchParams.get('sslmode') === 'require';
  const client = new Client({
    connectionString: url,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined
  });

  await client.connect();
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS "_nexus_migrations" ("name" TEXT PRIMARY KEY, "applied_at" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)`
    );

    const legacyTable = await client.query<{ table_name: string | null }>(
      `SELECT to_regclass('public."_prisma_migrations"')::text AS table_name`
    );
    if (legacyTable.rows[0]?.table_name) {
      await client.query(
        `INSERT INTO "_nexus_migrations" ("name")
         SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL
         ON CONFLICT DO NOTHING`
      );
    }

    const applied = new Set(
      (await client.query<{ name: string }>(`SELECT "name" FROM "_nexus_migrations"`)).rows.map(r => r.name)
    );

    const migrationsDir = options.migrationsDir ?? resolve(process.cwd(), 'database/migrations');
    const entries = readdirSync(migrationsDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name));

    let appliedCount = 0;
    for (const entry of entries) {
      if (applied.has(entry.name)) continue;
      const sql = readFileSync(join(migrationsDir, entry.name, 'migration.sql'), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(`INSERT INTO "_nexus_migrations" ("name") VALUES ($1) ON CONFLICT DO NOTHING`, [entry.name]);
        await client.query('COMMIT');
        appliedCount += 1;
        console.log('Applied database migration: ' + entry.name);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }

    if (appliedCount === 0) {
      console.log('Database schema is up to date.');
    }
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  void runMigrations().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
