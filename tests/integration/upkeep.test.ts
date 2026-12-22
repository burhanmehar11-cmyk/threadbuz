import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '@threadbuz/server';
import { createTestDatabase, type TestDatabase } from '@threadbuz/testkit';
import { createUpkeep, type Upkeep } from '../../apps/server/src/hosting/upkeep.ts';
import { ORIGIN } from './support.ts';

/* The queue on a host without a worker, where the process stands still as soon as nobody waits for it. */
let db: TestDatabase;
let upkeep: Upkeep;
let url: string;
/** Work the host was asked to wait for. */
const held = new Set<Promise<unknown>>();
/** What the next request leaves in the queue, in seconds from now. */
let leaves: number[] = [];

const pool = () => db.pool('migrator', 2);
let query: (text: string, values?: unknown[]) => Promise<Record<string, unknown>[]>;
async function add(seconds: number): Promise<string> {
  const id = randomUUID();
  await query(`INSERT INTO outbox_jobs (id, queue, kind, dedupe_key, run_at) VALUES ($1::uuid, 'maintenance', 'maintenance.hourly', $1::text, now() + make_interval(secs => $2))`, [id, seconds]);
  return id;
}
const state = async (id: string) => (await query('SELECT state FROM outbox_jobs WHERE id = $1', [id]))[0]?.state;
const front = createServer((_request, response) => {
  void Promise.all(leaves.splice(0).map(add)).then((ids) => response.end(JSON.stringify(ids)));
});
const ask = async (method: 'GET' | 'POST', ...jobs: number[]) => {
  leaves = jobs;
  return (await (await fetch(url, { method })).json()) as string[];
};
const quiet = { info: () => undefined, warn: () => undefined };

beforeAll(async () => {
  db = await createTestDatabase();
  const migrator = pool();
  query = async (text, values) => (await migrator.query<Record<string, unknown>>(text, values)).rows;
  const config = loadConfig({ ...process.env, ...db.env, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', APP_ENV: 'test', APP_ORIGIN: ORIGIN });
  upkeep = createUpkeep({
    config,
    log: quiet,
    hold: (work) => {
      held.add(work);
      void work.finally(() => held.delete(work));
    },
  });
  upkeep.attach(front);
  await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  front.closeAllConnections();
  front.close();
  await upkeep.close();
  await db.destroy();
});

describe('a host without a worker', () => {
  it('does the work a request leaves behind, and lets the process sleep once it is done', async () => {
    const [id] = await ask('POST', 0);
    expect(held.size).toBe(1);
    await expect.poll(() => state(id!)).toBe('done');
    await expect.poll(() => held.size, { timeout: 9000 }).toBe(0);
    // A connection that stays open in a sleeping process would keep the database awake too.
    expect(await query(`SELECT FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'threadbuz-worker'`)).toEqual([]);
  });

  it('stays awake for work that is due soon', async () => {
    const [id] = await ask('POST', 0.7);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await state(id!)).toBe('queued');
    await expect.poll(() => state(id!), { timeout: 3000 }).toBe('done');
  });

  it('looks only once a minute after a request that changes nothing', async () => {
    const id = await add(0);
    await ask('GET');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await state(id)).toBe('queued');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    await ask('GET');
    await expect.poll(() => state(id)).toBe('done');
  });

  it('never lets new work wait for later work', async () => {
    const [later] = await ask('POST', 60);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const [now] = await ask('POST', 0);
    await expect.poll(() => state(now!)).toBe('done');
    expect(await state(later!)).toBe('queued');
  });
});
