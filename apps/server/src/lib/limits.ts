import { sql, type Db } from '@threadbuz/db';
import type pg from 'pg';
import { AppError } from './errors.ts';

const refuse = (wait: number | undefined): void => {
  if (wait) throw new AppError('rate_limited', { retryAfter: wait });
};
/** Counts in PostgreSQL, so the limit holds across server instances. For sign-in, mail and codes. The review login has its own door. */
export async function takeShared(pool: pg.Pool, key: string, max: number, windowSeconds: number, door: 'authz' | 'portal' = 'authz'): Promise<void> {
  const { rows } = await pool.query<{ wait: number }>(`SELECT ${door}.take($1, $2, $3) AS wait`, [key, max, windowSeconds]);
  refuse(rows[0]?.wait);
}
/** The same as part of a change: what is undone doesn't count. */
export const takeWithin = async (db: Db, key: string, max: number, windowSeconds: number): Promise<void> =>
  refuse((await db.one<{ wait: number }>(sql`SELECT authz.take(${key}, ${max}, ${windowSeconds}) AS wait`)).wait);

/** Counts in this process. For frequent, cheap requests where one instance is accurate enough. */
export function createLimiter(maxKeys = 20_000) {
  const windows = new Map<string, { count: number; resetsAt: number }>();
  return {
    take(key: string, max: number, windowMs: number, now = Date.now()): void {
      const current = windows.get(key);
      if (!current || current.resetsAt <= now) {
        windows.delete(key);
        // Oldest first. A flood of new keys cannot grow memory without bound.
        if (windows.size >= maxKeys) for (const oldest of windows.keys()) {
          windows.delete(oldest);
          if (windows.size < maxKeys * 0.9) break;
        }
        windows.set(key, { count: 1, resetsAt: now + windowMs });
        return;
      }
      if (current.count >= max) throw new AppError('rate_limited', { retryAfter: Math.max(1, Math.ceil((current.resetsAt - now) / 1000)) });
      current.count += 1;
    },
  };
}
export type Limiter = ReturnType<typeof createLimiter>;
