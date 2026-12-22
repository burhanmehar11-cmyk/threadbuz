import { randomUUID } from 'node:crypto';
import type { ErrorBody } from '@threadbuz/contracts';
import Fastify, { LogController, type FastifyError, type FastifyInstance } from 'fastify';
import type pg from 'pg';
import { ZodError } from 'zod';
import type { Config } from './config.ts';
import { healthRoutes } from './http/health.ts';
import { securityHeaders, site } from './http/site.ts';
import { AppError, fromDatabase } from './lib/errors.ts';

export interface AppDeps {
  config: Config;
  pool: pg.Pool;
}

export async function buildApp({ config, pool }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.LOG_LEVEL, base: null },
    // Raw addresses can contain review locators and invitation tokens. Only route patterns are logged.
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => randomUUID(),
    trustProxy: config.trustProxy,
    bodyLimit: 131_072,
    routerOptions: { maxParamLength: 200 },
    requestTimeout: 60_000,
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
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

  await securityHeaders(app, config);
  healthRoutes(app, pool);

  const page = await site(app, config);
  app.setNotFoundHandler((request, reply) => {
    const wantsPage = (request.method === 'GET' || request.method === 'HEAD') && !/^\/(api|socket\.io)(\/|$)/.test(request.url);
    const sent = wantsPage ? page(request.url, reply) : null;
    if (sent) return sent;
    throw new AppError('not_found');
  });
  return app;
}
