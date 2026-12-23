/** Starts, stops or resets the local PostgreSQL and Mailpit containers. */
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { bootstrap, bootstrapOptionsFromEnv } from '../packages/db/src/bootstrap.ts';
import { haveImage, mailpitImages, postgresImages } from '../packages/testkit/src/images.ts';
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
  try {
    process.env.POSTGRES_IMAGE ||= await haveImage(postgresImages('18.7'));
    process.env.MAILPIT_IMAGE ||= await haveImage(mailpitImages('v1.35.1'));
  } catch (error) {
    console.error(`${(error as Error).message}\nIf Docker could not be reached, start it first (docs/setup.md).`);
    process.exit(1);
  }
  compose('up', '-d', '--wait');
  await bootstrap(bootstrapOptionsFromEnv(process.env));
  console.log('PostgreSQL and Mailpit are ready. Database roles are in place.');
  console.log('Captured mail: http://localhost:8025');
} else if (action === 'down') {
  compose('down');
} else if (action === 'reset') {
  if (process.env.APP_ENV !== 'development') throw new Error('Reset is allowed only when APP_ENV=development.');
  compose('down', '--volumes');
  // Pictures belong to the rows that are gone. Another place than the usual one may hold more than this app's files.
  const pictures = path.join(ROOT, 'var/private');
  if (path.resolve(ROOT, process.env.FILE_ROOT ?? 'var/private') === pictures) rmSync(pictures, { recursive: true, force: true });
  console.log('Local database, captured mail and stored pictures were deleted. Start again with: pnpm infra:up && pnpm db:migrate && pnpm db:seed');
} else {
  console.error('Usage: infra.ts up | down | reset');
  process.exit(1);
}
