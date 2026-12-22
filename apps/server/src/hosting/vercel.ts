/**
 * Entry for Vercel: one function that serves the API and the sockets. Pages and assets come from the CDN.
 * The export is a plain HTTP server, which is what the platform needs to pass on socket upgrades.
 */
import { createServer, type Server } from 'node:http';
import type { ErrorBody } from '@threadbuz/contracts';
import { createPool } from '@threadbuz/db';
import { buildApp } from '../app.ts';
import { ConfigError, loadConfig } from '../config.ts';
import { checkReadiness } from '../http/health.ts';
import { AppError } from '../lib/errors.ts';
import { fromVercel } from './vercel-env.ts';

/** Answers every request the same way until the owner has supplied what is missing. */
function closed(code: 'not_configured' | 'unavailable'): Server {
  const { message, status } = new AppError(code);
  const body: ErrorBody = { error: { code, message } };
  return createServer((_request, response) => {
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  });
}

async function start(): Promise<Server> {
  let config;
  try {
    config = loadConfig(fromVercel(process.env));
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    // Names and rules only, never a value.
    console.error(error.message);
    return closed('not_configured');
  }
  const pool = createPool(config.DATABASE_URL, { max: config.DATABASE_POOL_MAX, applicationName: 'threadbuz-api' });
  const readiness = await checkReadiness(pool);
  // A database that is only asleep or restarting answers later. The other two need the owner.
  if (!readiness.ready && readiness.reason !== 'database_unreachable') {
    console.error(`Refusing to serve: ${readiness.reason}. Run the database setup for this release.`);
    await pool.end();
    return closed('not_configured');
  }
  const app = await buildApp({ config, pool });
  await app.ready();
  return app.server;
}

export default await start();
