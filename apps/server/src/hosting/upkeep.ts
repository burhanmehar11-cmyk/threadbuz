import type { Server } from 'node:http';
import { createPool } from '@threadbuz/db';
import type { Config } from '../config.ts';
import { createStore } from '../files/store.ts';
import { createSealer } from '../lib/crypto.ts';
import { createTransport } from '../mail/transport.ts';
import { IDLE_LISTENER_MS } from '../realtime/gateway.ts';
import { LEAVE_GRACE_MS } from '../realtime/presence.ts';
import { drain, scheduleRecurring, type RunDeps } from '../worker/run.ts';

export interface UpkeepDeps {
  config: Config;
  log: RunDeps['log'];
  /** Keeps the process awake until the promise settles. */
  hold: (work: Promise<unknown>) => void;
}

/** Unused database connections close this soon, so none is left open in a suspended process. */
export const IDLE_MS = 5000;
/** The platform counts the time in which any connection is open, so nobody stays connected to an empty workspace. */
export const REST_MS = 5 * 60_000;
/** The gateway waits before it says who left, and the connection it uses for that closes a while later. */
const AFTER_SOCKET_MS = Math.max(LEAVE_GRACE_MS + IDLE_MS, IDLE_LISTENER_MS) + 1000;
const LOOK_EVERY_MS = 60_000;
/** One round of work, including waiting for a retry that is due soon. */
const ROUND_MS = 120_000;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Stands in for the worker on a host that suspends the process as soon as nobody waits for it. Queued work runs
 * right after the request that caused it. Other requests, including the daily one from the host's timer, look
 * for retries and clean-up at most once a minute.
 */
export function createUpkeep({ config, log, hold }: UpkeepDeps) {
  const pool = createPool(config.WORKER_DATABASE_URL, { max: 2, idleMs: IDLE_MS, applicationName: 'threadbuz-worker' });
  const deps: RunDeps = { config, pool, mail: createTransport(config), files: createStore(config, pool), sealer: createSealer(config.OUTBOX_SECRET), log };
  const tasks = new Set<Promise<unknown>>();
  let current: Promise<void> | null = null;
  let again = false;
  let closing = false;
  let lastLook = 0;
  let wake: () => void = () => undefined;

  /** Milliseconds until the next queued job, or null when there is none. */
  const nextDue = async (): Promise<number | null> => {
    const { rows } = await pool.query<{ ms: number | null }>(`SELECT extract(epoch FROM min(run_at) - now())::float8 * 1000 AS ms FROM outbox_jobs WHERE state = 'queued'`);
    // Not left to SQL: its greatest() passes over null, and then "nothing to do" looks like "due now".
    const ms = rows[0]?.ms ?? null;
    return ms === null ? null : Math.max(0, ms);
  };
  const round = async () => {
    const until = Date.now() + ROUND_MS;
    try {
      do {
        again = false;
        lastLook = Date.now();
        await scheduleRecurring(pool);
        await drain(deps);
        const due = await nextDue();
        if (closing || again || due === null || Date.now() + due > until) continue;
        // A message that failed is tried again soon, not when somebody next opens the site.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, due + 50);
          wake = () => (clearTimeout(timer), resolve());
        });
        again = true;
      } while (again && !closing && Date.now() < until);
    } catch (error) {
      log.warn({ name: (error as Error).name, code: (error as { code?: string }).code }, 'could not look for work');
    }
    // In the same step as the last look at `again`, so no request falls between the two.
    current = null;
  };
  const run = () => {
    if (current) {
      again = true;
      wake();
    } else current = round();
    return current;
  };

  const afterRequest = async (method: string | undefined) => {
    await Promise.allSettled(tasks);
    if ((method !== 'GET' && method !== 'HEAD') || Date.now() - lastLook > LOOK_EVERY_MS) await run();
    await pause(IDLE_MS + 250);
  };

  return {
    /** Work a response did not wait for. The follow-up of that request waits for it. */
    track(work: Promise<unknown>): void {
      tasks.add(work);
      void work.finally(() => tasks.delete(work));
    },
    attach(server: Server): void {
      server.prependListener('request', (request, response) => hold(new Promise<void>((resolve) => response.once('close', () => void afterRequest(request.method).finally(resolve)))));
      server.prependListener('upgrade', (_request, socket) => hold(new Promise<void>((resolve) => socket.once('close', () => void pause(AFTER_SOCKET_MS).then(resolve)))));
    },
    async close(): Promise<void> {
      closing = true;
      wake();
      await current;
      deps.mail.close();
      await pool.end();
    },
  };
}
export type Upkeep = ReturnType<typeof createUpkeep>;
