/**
 * Entry for Vercel: one function that serves the API and the sockets. Pages and assets come from the CDN.
 * The export is a plain HTTP server, which is what the platform needs to pass on socket upgrades.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { ErrorBody } from '@threadbuz/contracts';
import { createPool } from '@threadbuz/db';
import { pino } from 'pino';
import { buildApp } from '../app.ts';
import { checkReadiness, type Readiness } from '../http/health.ts';
import { AppError } from '../lib/errors.ts';
import { createUpkeep, IDLE_MS, REST_MS } from './upkeep.ts';
import { configOn, fromVercel, ownerStep, type Steps } from './vercel-env.ts';

/** Written by the build: where this deployment runs, and why its database could not be prepared. */
export interface Release {
  env: Record<string, string>;
  problem: string | null;
}
const release = ((): Release => {
  const file = new URL('./release.json', import.meta.url);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Release) : { env: {}, problem: null };
})();

const NOT_READY: Record<Exclude<Readiness, { ready: true }>['reason'], string> = {
  database_unreachable: 'The connected database can’t be reached.',
  login_refused: 'The connected database doesn’t accept the login of this deployment. Redeploy to renew it.',
  schema_mismatch: 'The connected database isn’t set up for this version yet. Redeploy to finish it.',
  unsafe_role: 'DATABASE_URL logs in with more rights than the app may have. Use the login the build created.',
};

/** Answers every request the same way until the owner has supplied what is missing. */
function closed(steps: Steps): Server {
  const { code, message, status } = new AppError('not_configured');
  const body: ErrorBody = { error: { code, message, fields: steps } };
  console.error(`Not ready yet:\n${Object.values(steps).map((step) => `  - ${step}`).join('\n')}`);
  return createServer((_request, response) => {
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  });
}

/** Set by the platform around each request. */
interface RequestContext {
  waitUntil?: (work: Promise<unknown>) => void;
}
const context = () => (globalThis as { [key: symbol]: { get?: () => RequestContext | undefined } | undefined })[Symbol.for('@vercel/request-context')]?.get?.();
const hold = (work: Promise<unknown>) => context()?.waitUntil?.(work);

async function start(): Promise<Server> {
  const env = { ...release.env, ...process.env };
  const { config, steps } = configOn(env);
  const url = fromVercel(env).DATABASE_URL;
  const pool = url && !steps.settings ? createPool(url, { max: config?.DATABASE_POOL_MAX ?? 2, idleMs: IDLE_MS, applicationName: 'threadbuz-api' }) : null;
  const state = pool && (await checkReadiness(pool));
  // A database that is only asleep or restarting answers later. Anything else needs the owner.
  const asleep = state?.ready === false && state.reason === 'database_unreachable' && !release.problem;
  if (state && !state.ready && !asleep) steps.database = release.problem ?? NOT_READY[state.reason];
  const accounts = state?.ready ? Boolean((await pool!.query('SELECT 1 FROM auth."user" LIMIT 1')).rowCount) : asleep;
  if (!accounts) Object.assign(steps, ownerStep(env));
  if (!config || !pool || Object.keys(steps).length) {
    await pool?.end();
    return closed(steps);
  }

  const upkeep = createUpkeep({ config, log: pino({ level: config.LOG_LEVEL, base: null, name: 'upkeep' }), hold });
  const app = await buildApp({ config, pool, suspends: { idleMs: IDLE_MS, restMs: REST_MS, onBackground: upkeep.track } });
  upkeep.attach(app.server);
  await app.ready();
  return app.server;
}

export default await start();
