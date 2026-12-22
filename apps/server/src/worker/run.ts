import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { Sealer } from '../lib/crypto.ts';
import { MailError } from '../mail/transport.ts';
import { HANDLERS, type Handler, type Job, type JobContext, type Outcome } from './jobs.ts';

export interface RunDeps extends JobContext {
  sealer: Sealer;
  log: { info: (data: object, message: string) => void; warn: (data: object, message: string) => void };
  handlers?: Record<string, Handler>;
}

const LEASE_SECONDS = 120;
/** 20 s, 40 s, 80 s and so on up to an hour, spread out so that a recovering provider is not hit at once. */
export const backoffSeconds = (attempt: number, random = Math.random()) => Math.min(3600, 20 * 2 ** (attempt - 1)) * (0.8 + random * 0.4);

interface Row {
  id: string;
  workspace_id: string | null;
  queue: string;
  kind: string;
  data: Record<string, unknown>;
  sealed: Buffer | null;
  attempts: number;
  max_attempts: number;
  created_at: string;
}

/**
 * Claims and runs up to `limit` due jobs. Several workers may do this at the same time: rows are claimed with a
 * lease, and a job whose worker died is picked up again when the lease ends. Returns how many were handled.
 */
export async function runDue(deps: RunDeps, limit = 10): Promise<number> {
  const { pool, sealer, log, handlers = HANDLERS } = deps;
  const lease = randomUUID();
  const { rows } = await pool.query<Row>(
    `UPDATE outbox_jobs SET state = 'running', attempts = attempts + 1, lease_token = $1, lease_until = now() + make_interval(secs => $2)
     WHERE id IN (
       SELECT id FROM outbox_jobs WHERE (state = 'queued' AND run_at <= now()) OR (state = 'running' AND lease_until < now())
       ORDER BY array_position(ARRAY['auth', 'review', 'notify', 'maintenance'], queue), run_at LIMIT $3 FOR UPDATE SKIP LOCKED)
     RETURNING id, workspace_id, queue, kind, data, sealed, attempts, max_attempts, created_at`,
    [lease, LEASE_SECONDS, limit],
  );
  await Promise.all(rows.map((row) => runOne(row)));
  return rows.length;

  async function runOne(row: Row): Promise<void> {
    const base = { job: row.id, kind: row.kind, attempt: row.attempts };
    // Only the current lease holder may finish a job.
    const finish = (state: string, failure: string | null, ref: string | null = null) =>
      pool.query(
        `UPDATE outbox_jobs SET state = $3, failure_class = $4, provider_ref = $5, sealed = NULL, lease_token = NULL, lease_until = NULL, finished_at = now()
         WHERE id = $1 AND lease_token = $2`,
        [row.id, lease, state, failure, ref],
      );
    try {
      const handler = handlers[row.kind];
      if (!handler) throw new MailError('unknown_kind', true);
      if (row.attempts > row.max_attempts) throw new MailError('too_many_attempts', true);
      const job: Job = {
        id: row.id,
        workspaceId: row.workspace_id,
        queue: row.queue,
        kind: row.kind,
        data: row.data,
        secret: row.sealed ? sealer.open(row.sealed, row.id) : null,
        createdAt: row.created_at,
        attempts: row.attempts,
      };
      const outcome: Outcome = await handler(job, deps);
      if ('skipped' in outcome) {
        await finish('cancelled', outcome.skipped);
        log.info({ ...base, reason: outcome.skipped }, 'job skipped');
      } else {
        await finish('done', null, outcome.ref ?? null);
        log.info(base, 'job done');
      }
    } catch (error) {
      const known = error instanceof MailError ? error : null;
      const kind = known?.kind ?? (error as { code?: string }).code ?? (error as Error).name;
      if (known?.permanent || row.attempts >= row.max_attempts) {
        await finish('failed', kind);
        log.warn({ ...base, failure: kind }, 'job failed');
        return;
      }
      const seconds = Math.max(backoffSeconds(row.attempts), (known?.retryAfterMs ?? 0) / 1000);
      await pool.query(
        `UPDATE outbox_jobs SET state = 'queued', failure_class = $3, run_at = now() + make_interval(secs => $4), lease_token = NULL, lease_until = NULL WHERE id = $1 AND lease_token = $2`,
        [row.id, lease, kind, seconds],
      );
      log.warn({ ...base, failure: kind, retryInSeconds: Math.round(seconds) }, 'job will be tried again');
    }
  }
}

/** Runs until nothing is due. Used by tests and by hosts without a long-running worker. */
export async function drain(deps: RunDeps, maxRounds = 50): Promise<number> {
  let handled = 0;
  for (let round = 0; round < maxRounds; round++) {
    const count = await runDue(deps);
    if (!count) break;
    handled += count;
  }
  return handled;
}

/** Puts recurring work in the queue. The hour in the key means many workers still create one job. */
export async function scheduleRecurring(pool: pg.Pool, now = new Date()): Promise<void> {
  const key = `maintenance:${now.toISOString().slice(0, 13)}`;
  // The database signals every insert, also one that adds nothing. Without this look a worker would wake itself forever.
  const { rowCount } = await pool.query('SELECT FROM outbox_jobs WHERE dedupe_key = $1', [key]);
  if (rowCount) return;
  await pool.query(
    `INSERT INTO outbox_jobs (id, queue, kind, dedupe_key, max_attempts) VALUES ($1, 'maintenance', 'maintenance.hourly', $2, 3) ON CONFLICT DO NOTHING`,
    [randomUUID(), key],
  );
}
