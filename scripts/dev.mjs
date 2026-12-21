import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const tsxCli = resolve('node_modules/tsx/dist/cli.mjs');
const viteCli = resolve('node_modules/vite/bin/vite.js');

const cloud = process.argv.includes('--cloud');
const children = [];

function start(name, args, env = process.env) {
  const child = spawn(process.execPath, args, {
    stdio: ['ignore', 'inherit', 'inherit'],
    env
  });
  child.on('exit', (code, signal) => {
    if (signal) return;
    if (code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
      shutdown(code);
    }
  });
  children.push(child);
}

function shutdown(code = 0) {
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

if (cloud) {
  start('api', ['--env-file=.env', '--env-file=.env.cloud.local', tsxCli, 'watch', '--tsconfig', 'tsconfig.server.json', 'src/server/main.ts']);
} else {
  start('api', [tsxCli, 'watch', '--tsconfig', 'tsconfig.server.json', 'src/server/main.ts']);
}
const webPort = process.env.WEB_PORT || '5173';
start('web', [viteCli, '--host', '--port', webPort, '--strictPort']);
