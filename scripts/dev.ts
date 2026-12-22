/** Starts everything for local development: API, worker and the web client with live reload. */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createPool, expectedVersion, schemaVersion } from '../packages/db/src/index.ts';
import { ENV_FILE, loadEnv, ROOT } from './env.ts';

if (!existsSync(ENV_FILE)) {
  console.error('No .env file yet. Run pnpm setup:local first.');
  process.exit(1);
}
loadEnv();
if (process.env.APP_ENV !== 'development') {
  console.error('pnpm dev is only for APP_ENV=development.');
  process.exit(1);
}

const pool = createPool(process.env.DATABASE_URL!, { max: 1 });
try {
  const current = await schemaVersion(pool);
  if (current !== expectedVersion()) {
    console.error(`The database schema is ${current ?? 'empty'} and this code expects ${expectedVersion()}. Run pnpm db:migrate.`);
    process.exit(1);
  }
} catch {
  console.error('PostgreSQL is not reachable. Run pnpm infra:up.');
  process.exit(1);
} finally {
  await pool.end();
}

const webPort = new URL(process.env.APP_ORIGIN!).port || '3000';
const apiPort = process.env.API_PORT ?? '3001';
const children: ChildProcess[] = [];
let stopping = false;
const stop = (code: number) => {
  if (stopping) return;
  stopping = true;
  children.forEach((child) => child.kill('SIGTERM'));
  setTimeout(() => process.exit(code), 1500);
};
function run(name: string, args: string[], cwd: string, env: Record<string, string>) {
  const child = spawn(process.execPath, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, ...env } });
  child.on('exit', (code) => {
    if (!stopping) console.error(`${name} stopped with code ${code ?? 'none'}.`);
    stop(code ?? 1);
  });
  children.push(child);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

run('API', ['--watch', '--watch-preserve-output', 'src/main.ts'], path.join(ROOT, 'apps/server'), { PORT: apiPort, WEB_ROOT: '/nonexistent' });
if (existsSync(path.join(ROOT, 'apps/server/src/worker/main.ts'))) {
  run('Worker', ['--watch', '--watch-preserve-output', 'src/worker/main.ts'], path.join(ROOT, 'apps/server'), {});
}
run('Web', [path.join(ROOT, 'apps/web/node_modules/vite/bin/vite.js')], path.join(ROOT, 'apps/web'), { WEB_PORT: webPort, API_ORIGIN: `http://127.0.0.1:${apiPort}` });
console.log(`\nThreadBuz: ${process.env.APP_ORIGIN}\nCaptured mail: http://localhost:8025\nInterface preview without a server: ${process.env.APP_ORIGIN}/preview.html\n`);
