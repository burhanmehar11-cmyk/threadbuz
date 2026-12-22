import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { expectedVersion, schemaVersion } from '@threadbuz/db';

export type Readiness = { ready: true } | { ready: false; reason: 'database_unreachable' | 'schema_mismatch' | 'unsafe_role' };

const expected = expectedVersion();

/** The process may serve traffic: database reachable, schema at least as new as this build, and a role that row security applies to. */
export async function checkReadiness(pool: pg.Pool): Promise<Readiness> {
  try {
    const { rows } = await pool.query<{ unsafe: boolean }>(
      `SELECT rolsuper OR rolbypassrls OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname IN ('public', 'auth', 'authz') AND c.relowner = r.oid) AS unsafe
       FROM pg_roles r WHERE rolname = current_user`,
    );
    if (rows[0]?.unsafe !== false) return { ready: false, reason: 'unsafe_role' };
    // During a release the database is a step ahead of the version it replaces. Every change to it is additive.
    if (((await schemaVersion(pool)) ?? 0) < expected) return { ready: false, reason: 'schema_mismatch' };
    return { ready: true };
  } catch {
    return { ready: false, reason: 'database_unreachable' };
  }
}

export function healthRoutes(app: FastifyInstance, pool: pg.Pool): void {
  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async (_request, reply) => {
    const state = await checkReadiness(pool);
    return reply.code(state.ready ? 200 : 503).send(state.ready ? { status: 'ready' } : { status: 'not_ready', reason: state.reason });
  });
}
