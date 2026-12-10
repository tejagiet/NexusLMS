import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

async function main() {
  if (process.env.RUN_MIGRATIONS === 'true') {
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', event: 'migrations.start' }));
    const { runMigrations } = require(resolve(process.cwd(), 'dist-server/database/migrate.js'));
    await runMigrations();
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', event: 'migrations.complete' }));
  }

  const serverEntry = resolve(process.cwd(), 'dist-server/src/server/main.js');
  const child = spawn(process.execPath, [serverEntry], { stdio: 'inherit', env: process.env });

  const forward = signal => {
    if (!child.killed) child.kill(signal);
  };
  process.on('SIGTERM', () => forward('SIGTERM'));
  process.on('SIGINT', () => forward('SIGINT'));

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 0);
  });
}

main().catch(error => {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'error',
    event: 'startup.failed',
    error: error instanceof Error ? error.message : String(error)
  }));
  process.exit(1);
});
