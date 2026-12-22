import type pg from 'pg';
import { transaction, type Db, type TxOptions } from './client.ts';
import { sql } from './sql.ts';

export interface TenantContext {
  workspaceId: string;
  userId: string;
}

/**
 * Runs `fn` with a transaction-local tenant context. Row security reads these settings, and
 * `set_config(..., true)` clears them at COMMIT or ROLLBACK, so a pooled connection can never
 * carry one tenant's context into another tenant's request.
 */
export function withTenant<T>(
  pool: pg.Pool,
  context: TenantContext,
  fn: (db: Db) => Promise<T>,
  options?: TxOptions,
): Promise<T> {
  return transaction(
    pool,
    async (db) => {
      await db.exec(
        sql`SELECT set_config('app.workspace_id', ${context.workspaceId}, true), set_config('app.user_id', ${context.userId}, true)`,
      );
    },
    fn,
    options,
  );
}

/** User context without a workspace: onboarding, the workspace switcher, invite acceptance. */
export function withUser<T>(
  pool: pg.Pool,
  userId: string,
  fn: (db: Db) => Promise<T>,
  options?: TxOptions,
): Promise<T> {
  return transaction(
    pool,
    async (db) => {
      await db.exec(sql`SELECT set_config('app.user_id', ${userId}, true)`);
    },
    fn,
    options,
  );
}

/** Worker jobs: one workspace at a time, on the `worker` role, never with a user identity. */
export function withWorkspaceJob<T>(
  pool: pg.Pool,
  workspaceId: string,
  fn: (db: Db) => Promise<T>,
  options?: TxOptions,
): Promise<T> {
  return transaction(
    pool,
    async (db) => {
      await db.exec(sql`SELECT set_config('app.workspace_id', ${workspaceId}, true)`);
    },
    fn,
    options,
  );
}

/** No context at all. Tenant tables return nothing. */
export function withoutTenant<T>(pool: pg.Pool, fn: (db: Db) => Promise<T>, options?: TxOptions): Promise<T> {
  return transaction(pool, async () => undefined, fn, options);
}
