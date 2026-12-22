/** Starts, stops or resets the local PostgreSQL and Mailpit containers. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { bootstrap, bootstrapOptionsFromEnv } from '../packages/db/src/bootstrap.ts';
import { loadEnv, ROOT } from './env.ts';

loadEnv();
const action = process.argv[2];
const file = path.join(ROOT, 'infra/compose.yaml');
const compose = (...args: string[]) => {
  const result = spawnSync('docker', ['compose', '-f', file, ...args], { stdio: 'inherit' });
  if (result.error) throw new Error('Docker with Compose is required. See docs/setup.md for alternatives.');
  if (result.status !== 0) {
    console.error('Docker Compose failed. If it could not connect, start Docker first (docs/setup.md).');
    process.exit(result.status ?? 1);
  }
};

if (action === 'up') {
  compose('up', '-d', '--wait');
  await bootstrap(bootstrapOptionsFromEnv(process.env));
  console.log('PostgreSQL and Mailpit are ready. Database roles are in place.');
  console.log('Captured mail: http://localhost:8025');
} else if (action === 'down') {
  compose('down');
} else if (action === 'reset') {
  if (process.env.APP_ENV !== 'development') throw new Error('Reset is allowed only when APP_ENV=development.');
  compose('down', '--volumes');
  console.log('Local database and captured mail were deleted.');
} else {
  console.error('Usage: infra.ts up | down | reset');
  process.exit(1);
}
