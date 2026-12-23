/**
 * Writes the layout Vercel deploys: static files for the pages and one function for the API and sockets.
 * https://vercel.com/docs/build-output-api
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SiteManifest } from '@threadbuz/contracts';
import { migrate, prepareManaged, SetupRefused } from '@threadbuz/db';
import { build } from 'esbuild';
import Fastify from 'fastify';
import type { Release } from './src/hosting/vercel.ts';
import { configOn, databaseOn, mailHint, originOn, ownerStep } from './src/hosting/vercel-env.ts';
import { hostingConfig } from './src/hosting/vercel-routes.ts';
import { securityHeaders } from './src/http/site.ts';

const at = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const out = at('../../.vercel/output');
const func = `${out}/functions/api.func`;
const web = at('../web/dist');
if (!existsSync(`${web}/site.json`)) throw new Error('Build the web client first. pnpm build:vercel does both.');
const site = SiteManifest.parse(JSON.parse(readFileSync(`${web}/site.json`, 'utf8')));
if (process.env.VERCEL && site.review) throw new Error('These pages were built for one machine and can contain drafts. pnpm build:vercel builds the right ones.');

rmSync(out, { recursive: true, force: true });
mkdirSync(func, { recursive: true });
cpSync(web, `${out}/static`, { recursive: true, filter: (file) => file !== `${web}/site.json` });

await build({
  entryPoints: { index: at('src/hosting/vercel.ts') },
  outdir: func,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  minifySyntax: true,
  // Everything is in one file, so nothing depends on how node_modules is laid out on the host. Except sharp, see below.
  external: ['pg-native', 'sharp'],
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  alias: { '@threadbuz/contracts': at('../../packages/contracts/src/index.ts'), '@threadbuz/db': at('../../packages/db/src/index.ts') },
  logLevel: 'warning',
});
cpSync(at('../../packages/db/migrations'), `${func}/migrations`, { recursive: true });

// The library that decodes pictures is native code. It travels as packages, with the build for the machine a function runs on.
const native = path.dirname(realpathSync(at('node_modules/sharp')));
const { dependencies } = JSON.parse(readFileSync(`${native}/sharp/package.json`, 'utf8')) as { dependencies: Record<string, string> };
for (const name of ['sharp', ...Object.keys(dependencies), '@img/sharp-linux-x64', '@img/sharp-libvips-linux-x64']) {
  cpSync(realpathSync(`${native}/${name}`), `${func}/node_modules/${name}`, { recursive: true, filter: (file) => !/\/sharp\/(?:src|install|node_modules)$/.test(file) });
}
if (process.platform === 'linux' && process.arch === 'x64') {
  // From outside of this repository, where only what was copied can be found.
  const probe = `const { default: sharp } = await import(process.argv[1]); const { info } = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#f00' } }).webp().toBuffer({ resolveWithObject: true }); if (info.width !== 2) process.exit(1);`;
  execFileSync(process.execPath, ['--input-type=module', '-e', probe, `${func}/node_modules/sharp/dist/index.mjs`], { cwd: '/', stdio: 'inherit' });
}
writeFileSync(
  `${func}/.vc-config.json`,
  JSON.stringify({ runtime: 'nodejs24.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 300 }, null, 2),
);

/** The same page headers the server sends, read from the server's own code. */
async function pageHeaders(): Promise<Record<string, string>> {
  const probe = Fastify();
  await securityHeaders(probe, { APP_ORIGIN: originOn(process.env), hosted: true });
  probe.get('/', async () => '');
  const { headers } = await probe.inject('/');
  await probe.close();
  const skip = new Set(['content-length', 'content-type', 'date', 'connection']);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !skip.has(name)).map(([name, value]) => [name, String(value)]));
}
writeFileSync(`${out}/config.json`, JSON.stringify(hostingConfig(site, await pageHeaders()), null, 2));

/** Whether people can use the version that is live now. If so, keeping it is better than replacing it with one that waits for its owner. */
async function inUse(): Promise<boolean> {
  try {
    const response = await fetch(`${originOn(process.env)}/readyz`, { signal: AbortSignal.timeout(20_000) });
    if (response.status === 404) return false;
    const body = (await response.json()) as { error?: { code?: string } };
    return body.error?.code !== 'not_configured';
  } catch {
    return true;
  }
}

async function prepareDatabase(): Promise<{ problem: string | null; accounts: boolean }> {
  // Only a build on Vercel changes a database. A build on somebody's own machine never does.
  if (!process.env.VERCEL) return { problem: null, accounts: false };
  const use = process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
  const database = databaseOn(process.env);
  try {
    if (database) {
      console.log('\nPreparing the connected database.');
      return { problem: null, ...(await prepareManaged({ ...database, use, log: (line) => console.log(`  ${line}`) })) };
    }
    if (process.env.MIGRATION_DATABASE_URL) await migrate(process.env.MIGRATION_DATABASE_URL, { log: console.log });
    return { problem: null, accounts: false };
  } catch (error) {
    const problem = error instanceof SetupRefused ? error.message : 'The connected database couldn’t be updated. The deployment log says why.';
    console.error(`\n${problem}\n${(error instanceof SetupRefused ? error.detail : (error as Error).message) ?? ''}`);
    if (use === 'production' && (await inUse())) {
      console.error('\nNothing is released. The version that is live now stays as it is.');
      process.exit(1);
    }
    return { problem, accounts: false };
  }
}

// Last, so that a release that does not build leaves the database alone.
const { problem, accounts } = await prepareDatabase();
const system = ['VERCEL', 'VERCEL_ENV', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL'];
const release: Release = { env: Object.fromEntries(system.flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : []))), problem };
writeFileSync(`${func}/release.json`, JSON.stringify(release, null, 2));

const { steps } = configOn(process.env);
if (problem) steps.database = problem;
if (!accounts) Object.assign(steps, ownerStep(process.env));
const left = Object.values(steps);
const hint = mailHint(process.env);
if (hint) console.log(`\n${hint}`);
console.log(left.length ? `\nThe site is built, but it stays closed until its owner has done this and redeployed:\n${left.map((step) => `  - ${step}`).join('\n')}\n` : '\nSettings are complete.\n');
