import { randomUUID } from 'node:crypto';
import type { ErrorBody } from '@threadbuz/contracts';
import Fastify, { LogController, type FastifyError, type FastifyInstance } from 'fastify';
import { createPool } from '@threadbuz/db';
import type pg from 'pg';
import { ZodError } from 'zod';
import { createBridge } from './auth/bridge.ts';
import { createConfirmation } from './auth/confirm.ts';
import { createReviewerAccess } from './auth/reviewer.ts';
import { createSessions } from './auth/session.ts';
import { createStaffAuth } from './auth/staff.ts';
import type { Config } from './config.ts';
import { createStore } from './files/store.ts';
import { healthRoutes } from './http/health.ts';
import { createRouter } from './http/route.ts';
import { securityHeaders, site } from './http/site.ts';
import { createSealer } from './lib/crypto.ts';
import { AppError, fromDatabase } from './lib/errors.ts';
import { createLimiter } from './lib/limits.ts';
import { createGateway } from './realtime/gateway.ts';
import { accountRoutes } from './routes/accounts.ts';
import { activityRoutes } from './routes/activity.ts';
import { billingRoutes } from './billing/webhook.ts';
import { dataRoutes } from './routes/data.ts';
import { fileListRoutes, fileRoutes } from './routes/files.ts';
import { callRoutes } from './routes/calls.ts';
import { accessRoutes } from './routes/access.ts';
import { assistantFor, type Assistant } from './lib/assistant.ts';
import { appRoutes } from './routes/apps.ts';
import { assistRoutes } from './routes/assist.ts';
import { contentRoutes } from './routes/content.ts';
import { importRoutes } from './routes/imports.ts';
import { planningRoutes } from './routes/planning.ts';
import { operatorRoutes } from './routes/operator.ts';
import { portalRoutes } from './routes/portal.ts';
import { reviewRoutes } from './routes/reviews.ts';
import { clientRoutes } from './routes/clients.ts';
import { roomRoutes } from './routes/rooms.ts';
import { workspaceRoutes } from './routes/workspaces.ts';

export interface AppDeps {
  config: Config;
  /** Ordinary application role. Row security applies to every query it runs. */
  pool: pg.Pool;
  /** Where log lines go instead of standard output. */
  logTo?: { write: (line: string) => void };
  /** Instead of the one named in the settings. */
  assistant?: Assistant | null;
  /** For a host that suspends the process between requests. */
  suspends?: {
    /** How long an unused database connection may stay open. */
    idleMs: number;
    /** How long browsers stay connected while nobody is active. */
    restMs: number;
    /** Told about work that goes on after the response. */
    onBackground: (work: Promise<unknown>) => void;
  };
}

export async function buildApp({ config, pool, logTo, suspends, assistant }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.LOG_LEVEL, base: null, ...(logTo ? { stream: logTo } : {}) },
    // Raw addresses can contain review locators and invitation tokens. Only route patterns are logged.
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => randomUUID(),
    trustProxy: config.trustProxy,
    bodyLimit: 131_072,
    routerOptions: { maxParamLength: 200 },
    // A picture over a slow line takes a few minutes.
    requestTimeout: 300_000,
  });

  // JSON is the only body this API reads. A plain-text form post from another site is refused before any handler.
  app.removeContentTypeParser('text/plain');

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });
  const limiter = createLimiter();
  // Far above what an office behind one address needs. Everything that costs more has its own, lower limit.
  app.addHook('onRequest', async (request) => {
    // A whole office can share one address: 100 people in busy rooms ask 7000 times a minute, see tests/load/run.ts.
    if (request.url.startsWith('/api/')) limiter.take(`address:${request.ip}`, 15_000, 60_000);
  });
  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url;
    if (route === '/healthz' || route === '/readyz') return;
    const line = { method: request.method, route: route ?? 'unmatched', status: reply.statusCode, ms: Math.round(reply.elapsedTime) };
    if (reply.statusCode >= 500) request.log.error(line, 'request');
    else request.log.info(line, 'request');
  });

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    let known: AppError | null = error instanceof AppError ? error : fromDatabase(error);
    if (!known && error instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const issue of error.issues) fields[issue.path.join('.') || 'form'] ??= issue.message;
      known = new AppError('validation_failed', { fields });
    }
    if (!known && 'statusCode' in error && typeof error.statusCode === 'number' && error.statusCode < 500) {
      known = new AppError(error.statusCode === 413 ? 'too_large' : error.statusCode === 429 ? 'rate_limited' : 'bad_request');
    }
    if (!known) {
      // Name, code and stack only. Driver errors can carry row values in other fields.
      request.log.error({ route: request.routeOptions.url, name: error.name, code: 'code' in error ? error.code : undefined, stack: error.stack }, 'unhandled error');
      known = new AppError('internal');
    } else if (known.status === 403 || known.status === 404) {
      request.log.info({ route: request.routeOptions.url, code: known.code }, 'denied');
    } else if (known.code === 'unavailable' && known !== error) {
      const reason = error.cause instanceof Error ? error.cause : error;
      request.log.warn({ route: request.routeOptions.url, reason: 'code' in reason ? reason.code : reason.message }, 'the database did not answer');
    }
    if (known.retryAfter) reply.header('retry-after', known.retryAfter);
    const body: ErrorBody = {
      error: {
        code: known.code,
        message: known.message,
        ...(known.fields ? { fields: known.fields } : {}),
        ...(known.retryAfter ? { retryAfter: known.retryAfter } : {}),
        requestId: request.id,
      },
    };
    return reply.code(known.status).send(body);
  });

  /* Work that a response does not wait for, such as queueing mail. Finished before the process ends. */
  const running = new Set<Promise<unknown>>();
  const background = (task: Promise<unknown>) => {
    const tracked: Promise<unknown> = task.catch((error: Error) => app.log.error({ name: error.name, code: 'code' in error ? error.code : undefined }, 'background work failed')).finally(() => running.delete(tracked));
    running.add(tracked);
    suspends?.onBackground(tracked);
  };

  const quarter = { max: Math.max(2, Math.ceil(config.DATABASE_POOL_MAX / 4)), dates: true, ...(suspends ? { idleMs: suspends.idleMs } : {}) };
  const authPool = createPool(config.DATABASE_URL, { ...quarter, searchPath: 'auth', applicationName: 'threadbuz-auth' });
  // Clients come in under a login of their own, which can't reach what the staff side works with.
  const reviewPool = createPool(config.REVIEW_DATABASE_URL, { ...quarter, searchPath: 'review_auth', applicationName: 'threadbuz-review' });
  const sealer = createSealer(config.OUTBOX_SECRET);
  const auth = createStaffAuth({ config, pool, authPool, sealer, log: app.log, background });
  const sessions = createSessions(auth);
  const route = createRouter(app, { config, pool, sessions });
  const files = createStore(config, pool);

  await securityHeaders(app, config);
  healthRoutes(app, pool);
  const confirm = createConfirmation(auth, authPool, pool);
  const bridge = createBridge(auth, config, authPool);
  accountRoutes(app, route, { config, pool, bridge, confirm, sessions });
  const opsPool = createPool(config.OPS_DATABASE_URL, { max: 2, dates: true, ...(suspends ? { idleMs: suspends.idleMs } : {}), applicationName: 'threadbuz-operator' });
  accessRoutes(route, { app, pool, config, limiter, sealer, sessions });
  assistRoutes(route, { config, limiter, assistant: assistant ?? assistantFor(config) });
  contentRoutes(route, { limiter });
  appRoutes(route, { pool, config, limiter, sealer });
  callRoutes(route, { config, limiter });
  planningRoutes(route, { limiter, sealer });
  importRoutes(route);
  operatorRoutes(route, { config, pool, opsPool, bridge });
  await billingRoutes(app, { config, pool: opsPool });
  dataRoutes(route, { config, confirm, files });
  workspaceRoutes(route, { config, pool, sealer, limiter });
  roomRoutes(route, { config, limiter });
  activityRoutes(route, { config, limiter });
  fileListRoutes(route);
  reviewRoutes(route, { config, sealer, limiter, files });
  clientRoutes(route, { config, sealer, limiter, files });
  await app.register(async (scope) => {
    // Here a body stays on the line until the handler knows who sends it, and that there is room for it.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_request, payload, done) => done(null, payload));
    const raw = createRouter(scope, { config, pool, sessions });
    fileRoutes(raw, { config, limiter, files });
    portalRoutes(route, raw, { config, pool: reviewPool, access: createReviewerAccess({ config, pool: reviewPool, sealer, log: app.log }), files, limiter, background });
  });

  const gateway = createGateway({ server: app.server, config, pool, sessions, log: app.log, restMs: suspends?.restMs });
  app.addHook('preClose', () => gateway.close());
  app.addHook('onClose', async () => {
    await Promise.allSettled(running);
    await Promise.all([authPool.end(), reviewPool.end(), opsPool.end()]);
  });

  const page = await site(app, config);
  app.setNotFoundHandler((request, reply) => {
    const wantsPage = (request.method === 'GET' || request.method === 'HEAD') && !/^\/(?:api|socket\.io)(?:[/?]|$)/.test(request.url);
    const sent = wantsPage ? page(request, reply) : null;
    if (sent) return sent;
    throw new AppError('not_found');
  });
  return app;
}
