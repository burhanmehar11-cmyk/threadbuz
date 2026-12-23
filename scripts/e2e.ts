/**
 * Browser tests against the built application: a throwaway database, the bundled API and worker,
 * and captured mail. Extra arguments go to Playwright, for example `pnpm test:e2e -- --project=app`.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { loadEnv, ROOT } from './env.ts';

loadEnv();
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const skipBuild = args.includes('--no-build');
/** `pnpm test:load [minutes]` measures the same built application under load instead. */
const load = args.includes('--load');
const forwarded = args.filter((arg) => arg !== '--no-build' && arg !== '--load');
const node = process.execPath;

const port = process.env.E2E_PORT ?? '3191';
const origin = `http://localhost:${port}`;
if (!skipBuild) {
  // Pages as an invitation-only release offers them, with signing in.
  const site = { ...process.env, APP_ORIGIN: origin, PUBLIC_SITE_ORIGIN: '', SITE_MODE: 'pilot' };
  const builds = [spawn(node, ['site/build.ts'], { cwd: path.join(ROOT, 'apps/web'), stdio: 'inherit', env: site }), spawn(node, ['build.ts'], { cwd: path.join(ROOT, 'apps/server'), stdio: 'inherit' })];
  const codes = await Promise.all(builds.map((child) => new Promise<number>((resolve) => child.on('exit', (code) => resolve(code ?? 1)))));
  if (codes.some((code) => code !== 0)) process.exit(1);
}

const { createTestDatabase, prepareTemplate } = await import('../packages/testkit/src/database.ts');
const { seed } = await import('../apps/server/src/seed.ts');
await prepareTemplate();
const db = await createTestDatabase();
const files = mkdtempSync(path.join(tmpdir(), 'tb-e2e-files-'));
// Everybody may register, so a test can make the people it needs. All of them come from one address, which the limits
// per address would stop. Both settings have their own tests on the server. Google is a stand-in, see tests/e2e/app/google.ts.
const env: NodeJS.ProcessEnv = { ...process.env, ...db.env, APP_ENV: 'test', ENABLE_MEDIA_CALLS: 'true', HOOKS_ALLOW_LOCAL: 'true', ENABLE_WEB_PUSH: 'true', ASSIST_DRIVER: 'local', MAIL_DAILY_LIMIT: '10000', ALLOW_PUBLIC_SIGNUP: 'true', OWNER_EMAIL: 'operator@threadbuz.example', AUTH_ATTEMPTS_PER_MINUTE: '1000', GOOGLE_CLIENT_ID: 'stand-in.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'not-a-real-secret', APP_ORIGIN: origin, PORT: port, HOST: '127.0.0.1', FILE_ROOT: files, LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'warn', WEB_ROOT: path.join(ROOT, 'apps/web/dist') };

const children: ChildProcess[] = [];
/** Warnings and errors the server or worker wrote. Nothing in these tests explains one, except wrong passwords, which the sign-in library reports. */
const complaints: string[] = [];
const start = (file: string) => {
  const child = spawn(node, ['--enable-source-maps', '--import', pathToFileURL(path.join(ROOT, 'tests/e2e/app/google.ts')).href, path.join(ROOT, 'apps/server/dist', file)], { stdio: ['ignore', 'pipe', 'inherit'], env });
  createInterface(child.stdout!).on('line', (line) => {
    console.log(line);
    if (/"level":[456]0/.test(line) && !line.includes('"source":"auth"')) complaints.push(line);
  });
  children.push(child);
  return child;
};
let status: number;
try {
  await seed(env, () => undefined);
  start('main.js');
  if (existsSync(path.join(ROOT, 'apps/server/dist/worker.js'))) start('worker.js');
  const deadline = Date.now() + 20_000;
  for (;;) {
    const ready = await fetch(`${origin}/readyz`).then((response) => response.ok, () => false);
    if (ready) break;
    if (Date.now() > deadline || children[0]!.exitCode !== null) throw new Error('The server did not become ready.');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const run = spawn(node, load ? [path.join(ROOT, 'tests/load/run.ts'), ...forwarded] : [path.join(ROOT, 'node_modules/@playwright/test/cli.js'), 'test', '-c', path.join(ROOT, 'tests/e2e/playwright.config.ts'), ...forwarded], {
    stdio: 'inherit',
    env: { ...env, E2E_SERVER_PID: String(children[0]!.pid), E2E_BASE_URL: origin, E2E_ADMIN_URL: db.urls.migrator, FORCE_COLOR: process.env.FORCE_COLOR },
  });
  status = await new Promise<number>((resolve) => run.on('exit', (code) => resolve(code ?? 1)));
} finally {
  await Promise.all(children.map((child) => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve(null);
    child.on('exit', resolve);
    child.kill('SIGTERM');
  })));
  await db.destroy();
  rmSync(files, { recursive: true, force: true });
}
if (complaints.length) console.error(`The server complained ${complaints.length} times, see above.`);
process.exit(status || (complaints.length ? 1 : 0));
