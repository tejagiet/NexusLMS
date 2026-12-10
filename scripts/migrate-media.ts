import 'dotenv/config';
import { GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Transform, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Db } from '../src/server/db';

const db = new Db();
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const rollback = args.includes('--rollback');
const batch = Number(args.find(arg => arg.startsWith('--batch='))?.slice(8) ?? 25);
const root = resolve(process.env.LOCAL_STORAGE_PATH ?? 'media-data');

async function run() {
  if (!Number.isInteger(batch) || batch < 1 || batch > 100) throw new Error('Batch must be between 1 and 100');
  if (rollback && !apply) throw new Error('Rollback requires --apply --rollback');
  const names = ['B2_KEY_ID', 'B2_APPLICATION_KEY', 'B2_BUCKET_NAME', 'B2_ENDPOINT', 'B2_REGION'];
  if (apply && (!process.env.LOCAL_STORAGE_PATH || names.some(name => !process.env[name]))) {
    throw new Error('Configure Backblaze and the destination storage path first');
  }
  const from = rollback ? 'local' : 'backblaze';
  const to = rollback ? 'backblaze' : 'local';
  const records = await db.queryAll<{ id: string; key: string; bytes: string }>(
    `SELECT "id", "key", "bytes" FROM "Media" WHERE "provider" = $1 AND "state" = 'READY'::"MediaState" ORDER BY "id" ASC LIMIT $2`,
    [from, batch]
  );
  console.log((apply ? 'Applying' : 'Dry run for') + ' ' + records.length + ' ready objects in this batch');
  if (!apply) {
    for (const record of records) console.log(record.id + ' ' + String(record.bytes) + ' bytes');
    return;
  }

  const source = new S3Client({
    region: process.env.B2_REGION!,
    endpoint: process.env.B2_ENDPOINT!,
    credentials: { accessKeyId: process.env.B2_KEY_ID!, secretAccessKey: process.env.B2_APPLICATION_KEY! },
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 3
  });
  try {
    for (const row of records) {
      const address = { Bucket: process.env.B2_BUCKET_NAME!, Key: row.key };
      const expectedBytes = BigInt(row.bytes);
      let temporary: string | undefined;
      try {
        if (rollback) {
          const migration = await db.queryOne<{ action: string }>(
            `SELECT "action" FROM "Audit"
             WHERE "target" = $1 AND "action" IN ('MEDIA_MIGRATE_TO_LOCAL', 'MEDIA_MIGRATE_ROLLBACK')
             ORDER BY "createdAt" DESC LIMIT 1`,
            [row.id]
          );
          if (migration?.action !== 'MEDIA_MIGRATE_TO_LOCAL') continue;
          const remote = await source.send(new HeadObjectCommand(address));
          if (remote.ContentLength === undefined || BigInt(remote.ContentLength) !== expectedBytes) {
            throw new Error('Source object size changed');
          }
        } else {
          const destination = resolve(root, row.key);
          if (!destination.startsWith(root + sep)) throw new Error('Object path is outside the media directory');
          await mkdir(dirname(destination), { recursive: true });
          temporary = destination + '.' + randomUUID() + '.migration';
          const remote = await source.send(new GetObjectCommand(address));
          if (!(remote.Body instanceof Readable)) throw new Error('No readable object returned');
          const incoming = createHash('sha256');
          const checksum = new Transform({
            transform(chunk, _encoding, callback) {
              incoming.update(chunk);
              callback(null, chunk);
            }
          });
          await pipeline(remote.Body, checksum, createWriteStream(temporary, { flags: 'wx' }));
          if (BigInt((await stat(temporary)).size) !== expectedBytes) throw new Error('Object size mismatch');
          const outgoing = createHash('sha256');
          for await (const chunk of createReadStream(temporary)) outgoing.update(chunk);
          if (outgoing.digest('hex') !== incoming.digest('hex')) throw new Error('Object checksum mismatch');
          await rename(temporary, destination);
        }
        const changed = await db.transaction(async tx => {
          const count = await tx.execute(
            `UPDATE "Media" SET "provider" = $1 WHERE "id" = $2 AND "provider" = $3 AND "state" = 'READY'::"MediaState"`,
            [to, row.id, from]
          );
          if (count) {
            await tx.execute(
              `INSERT INTO "Audit" ("id", "target", "action") VALUES ($1, $2, $3)`,
              [randomUUID(), row.id, rollback ? 'MEDIA_MIGRATE_ROLLBACK' : 'MEDIA_MIGRATE_TO_LOCAL']
            );
          }
          return count;
        });
        console.log(row.id + (changed ? ' updated' : ' already changed'));
      } catch {
        console.error(row.id + ' failed verification or transfer. Its provider reference was not changed by this operation.');
        process.exitCode = 1;
      } finally {
        if (temporary) await rm(temporary, { force: true });
      }
    }
  } finally {
    source.destroy();
  }
}

void run()
  .catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => db.onModuleDestroy());
