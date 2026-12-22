import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { backoffSeconds, createTransport, loadConfig, MailError, runDue, scheduleRecurring, type RunDeps } from '@threadbuz/server';
import { startServer, type TestServer } from './support.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.close());
beforeEach(() => server.db.pool('migrator', 1).query('DELETE FROM outbox_jobs'));

const add = async (extra: Record<string, unknown> = {}) => {
  const id = randomUUID();
  const row = { id, queue: 'notify', kind: 'test', dedupe_key: id, ...extra };
  const keys = Object.keys(row);
  await server.db.pool('worker', 2).query(`INSERT INTO outbox_jobs (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`, Object.values(row));
  return id;
};
const state = async (id: string) => (await server.db.pool('migrator', 1).query(`SELECT state, attempts, failure_class AS failure, provider_ref AS ref, extract(epoch FROM run_at - now())::float AS wait, sealed IS NULL AS cleared FROM outbox_jobs WHERE id = $1`, [id])).rows[0];
const deps = (handler: NonNullable<RunDeps['handlers']>[string]): RunDeps => ({ ...server.worker, handlers: { test: handler } });

describe('the job queue', () => {
  it('runs each job once, even with several workers looking at the same time', async () => {
    const ids = await Promise.all(Array.from({ length: 25 }, () => add()));
    const runs = new Map<string, number>();
    const work = deps(async (job) => {
      runs.set(job.id, (runs.get(job.id) ?? 0) + 1);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { done: true };
    });
    let handled = 0;
    while (handled < 25) handled += (await Promise.all(Array.from({ length: 4 }, () => runDue(work, 5)))).reduce((sum, count) => sum + count, 0);
    expect([...runs.values()]).toEqual(Array(25).fill(1));
    expect((await Promise.all(ids.map(state))).every((row) => row.state === 'done')).toBe(true);
  });

  it('tries again later after a passing failure, and stops after the last attempt', async () => {
    const id = await add({ max_attempts: 2 });
    const failing = deps(() => Promise.reject(new MailError('provider_503', false)));
    await runDue(failing);
    const first = await state(id);
    expect(first).toMatchObject({ state: 'queued', attempts: 1, failure: 'provider_503' });
    expect(first.wait).toBeGreaterThan(10);
    expect(await runDue(failing)).toBe(0);
    await server.db.pool('migrator', 1).query('UPDATE outbox_jobs SET run_at = now() WHERE id = $1', [id]);
    await runDue(failing);
    expect(await state(id)).toMatchObject({ state: 'failed', attempts: 2, failure: 'provider_503', cleared: true });
  });

  it('gives up at once when trying again cannot help', async () => {
    const id = await add();
    await runDue(deps(() => Promise.reject(new MailError('provider_422', true))));
    expect(await state(id)).toMatchObject({ state: 'failed', attempts: 1, failure: 'provider_422' });
    const unknown = await add({ kind: 'nobody.knows' });
    await runDue(deps(async () => ({ done: true })));
    expect(await state(unknown)).toMatchObject({ state: 'failed', failure: 'unknown_kind' });
  });

  it('picks up work from a worker that died, and ignores that worker if it comes back', async () => {
    const id = await add();
    let release = () => undefined as void;
    const slow = runDue(deps(() => new Promise((resolve) => (release = () => resolve({ done: true, ref: 'late' })))));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await runDue(deps(async () => ({ done: true, ref: 'too early' })))).toBe(0);
    await server.db.pool('migrator', 1).query(`UPDATE outbox_jobs SET lease_until = now() - interval '1 second' WHERE id = $1`, [id]);
    await runDue(deps(async () => ({ done: true, ref: 'second' })));
    release();
    await slow;
    expect(await state(id)).toMatchObject({ state: 'done', attempts: 2, ref: 'second' });
  });

  it('sends sign-in mail before anything else that waits', async () => {
    const order: string[] = [];
    for (const queue of ['maintenance', 'notify', 'review', 'auth']) await add({ queue, data: JSON.stringify({ queue }) });
    const work = deps(async (job) => (order.push(job.queue), { done: true }));
    for (let i = 0; i < 4; i++) await runDue(work, 1);
    expect(order).toEqual(['auth', 'review', 'notify', 'maintenance']);
  });

  it('waits longer after every failure, up to an hour', () => {
    expect([1, 2, 3, 4].map((attempt) => backoffSeconds(attempt, 0.5))).toEqual([20, 40, 80, 160]);
    expect(backoffSeconds(30, 1)).toBeCloseTo(3600 * 1.2);
  });

  it('cleans up expired sessions, counters and old events once an hour', async () => {
    const owner = server.db.pool('migrator', 1);
    const person = await server.person('Expired');
    await owner.query(`UPDATE auth.session SET "expiresAt" = now() - interval '1 minute' WHERE "userId" = $1`, [person.userId]);
    const at = new Date('2026-05-05T10:20:00Z');
    await Promise.all([scheduleRecurring(server.worker.pool, at), scheduleRecurring(server.worker.pool, at)]);
    expect((await owner.query('SELECT count(*)::int AS n FROM outbox_jobs')).rows[0].n).toBe(1);
    await runDue(server.worker);
    expect((await owner.query('SELECT state FROM outbox_jobs')).rows).toEqual([{ state: 'done' }]);
    expect((await owner.query(`SELECT 1 FROM auth.session WHERE "userId" = $1`, [person.userId])).rowCount).toBe(0);
  });

  it('announces new work, and stays quiet when it only looks again', async () => {
    const pool = server.db.pool('worker', 1);
    const ears = await pool.connect();
    let signals = 0;
    ears.on('notification', () => signals++);
    await ears.query('LISTEN tb_job');
    const at = new Date('2026-05-05T11:20:00Z');
    for (let look = 0; look < 5; look++) await scheduleRecurring(server.worker.pool, at);
    await ears.query('SELECT 1');
    // A worker wakes up on each signal and then looks again. A signal for nothing would keep it running forever.
    await expect.poll(() => signals).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(signals).toBe(1);
    ears.release(true);
  });
});

describe('the hosted mail provider', () => {
  let provider: Server;
  let requests: { headers: Record<string, unknown>; body: Record<string, unknown> }[] = [];
  let answer: { status: number; headers?: Record<string, string>; body?: object } = { status: 200, body: { id: 'provider-1' } };
  let url: string;
  beforeAll(async () => {
    provider = createServer((request, response) => {
      let text = '';
      request.on('data', (chunk) => (text += chunk));
      request.on('end', () => {
        requests.push({ headers: request.headers, body: JSON.parse(text) });
        response.writeHead(answer.status, { 'content-type': 'application/json', ...answer.headers }).end(JSON.stringify(answer.body ?? {}));
      });
    });
    await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  });
  afterAll(() => provider.close());
  const send = () => {
    requests = [];
    const config = loadConfig({ ...process.env, ...server.db.env, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', APP_ENV: 'test', APP_ORIGIN: 'http://localhost:3000', MAIL_DRIVER: 'resend', RESEND_API_KEY: 'test-key', RESEND_API_URL: url });
    return createTransport(config).send({ id: 'job-1', to: 'a@example.com', subject: 'Hello', text: 'Text', html: '<p>Text</p>' });
  };

  it('is asked once per job, with a key that makes repeats harmless', async () => {
    answer = { status: 200, body: { id: 'provider-1' } };
    expect(await send()).toBe('provider-1');
    expect(requests).toEqual([{ headers: expect.objectContaining({ authorization: 'Bearer test-key', 'idempotency-key': 'job-1' }), body: { from: expect.any(String), to: ['a@example.com'], subject: 'Hello', text: 'Text', html: '<p>Text</p>' } }]);
  });

  it('tells passing trouble from permanent trouble', async () => {
    answer = { status: 429, headers: { 'retry-after': '7' } };
    await expect(send()).rejects.toMatchObject({ kind: 'provider_429', permanent: false, retryAfterMs: 7000 });
    answer = { status: 500 };
    await expect(send()).rejects.toMatchObject({ kind: 'provider_500', permanent: false });
    answer = { status: 422 };
    await expect(send()).rejects.toMatchObject({ kind: 'provider_422', permanent: true });
    answer = { status: 302, headers: { location: 'http://127.0.0.1:1/' } };
    await expect(send()).rejects.toMatchObject({ kind: 'provider_unreachable', permanent: false });
  });
});
