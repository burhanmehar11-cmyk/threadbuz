/**
 * Writes the layout Vercel deploys: static files for the pages and one function for the API and sockets.
 * https://vercel.com/docs/build-output-api
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import Fastify from 'fastify';
import { ConfigError, loadConfig } from './src/config.ts';
import { fromVercel, originOn } from './src/hosting/vercel-env.ts';
import { securityHeaders } from './src/http/site.ts';

const at = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const out = at('../../.vercel/output');
const func = `${out}/functions/api.func`;
const web = at('../web/dist');
if (!existsSync(`${web}/index.html`)) throw new Error('Build the web client first: pnpm --filter @threadbuz/web build');

rmSync(out, { recursive: true, force: true });
mkdirSync(func, { recursive: true });
cpSync(web, `${out}/static`, { recursive: true });

await build({
  entryPoints: { index: at('src/hosting/vercel.ts') },
  outdir: func,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  minifySyntax: true,
  // Everything is in one file, so nothing depends on how node_modules is laid out on the host.
  external: ['pg-native'],
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  alias: { '@threadbuz/contracts': at('../../packages/contracts/src/index.ts'), '@threadbuz/db': at('../../packages/db/src/index.ts') },
  logLevel: 'warning',
});
cpSync(at('../../packages/db/migrations'), `${func}/migrations`, { recursive: true });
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
const api = '^/(?:api|socket\\.io)(?:/.*)?$';
writeFileSync(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '^/(?!api(?:/|$)|socket\\.io(?:/|$)).*$', headers: { ...(await pageHeaders()), 'cache-control': 'no-cache' }, continue: true },
        { src: '^/assets/.*$', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
        { handle: 'filesystem' },
        { src: api, dest: '/api', check: true },
        { src: '^/(?:healthz|readyz)$', dest: '/api', check: true },
        // Page addresses have no file extension. A missing file stays a real 404.
        { src: '^/(?!assets/)[^.]*$', dest: '/index.html', check: true },
      ],
    },
    null,
    2,
  ),
);

try {
  loadConfig(fromVercel(process.env));
  console.log('Settings are complete.');
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.log(`\nThe site is built, but sign-in stays closed until these settings exist in the Vercel project:\n${error.problems.map((problem) => `  - ${problem}`).join('\n')}\n`);
}
