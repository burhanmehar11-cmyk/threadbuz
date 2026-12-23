import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, migrate, withoutTenant, withTenant, sql } from '@threadbuz/db';
import { buildApp, loadConfig } from '@threadbuz/server';
import { seed, SeedRefused } from '@threadbuz/server/seed';
import { createTestDatabase, type TestDatabase } from '@threadbuz/testkit';

const envFor = (db: TestDatabase): NodeJS.ProcessEnv => ({ ...process.env, ...db.env, APP_ENV: 'test', LOG_LEVEL: 'silent' });

describe('health', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase({ migrated: false });
  });
  afterAll(() => db.destroy());

  it('is live but not ready until the schema is at least the one this build expects', async () => {
    const app = await buildApp({ config: loadConfig(envFor(db)), pool: db.pool('app') });
    expect((await app.inject('/healthz')).json()).toEqual({ status: 'ok' });
    const early = await app.inject('/readyz');
    expect([early.statusCode, early.json()]).toEqual([503, { status: 'not_ready', reason: 'schema_mismatch' }]);
    await migrate(db.urls.migrator, { to: 1 });
    expect((await app.inject('/readyz')).statusCode).toBe(503);
    await migrate(db.urls.migrator);
    expect((await app.inject('/readyz')).json()).toEqual({ status: 'ready' });
    // The next release adds to the database before it replaces this one. That must not take this one down.
    await db.pool('migrator', 1).query(`INSERT INTO schema_migrations (version, name, checksum) VALUES (9999, 'next_release', 'x')`);
    expect((await app.inject('/readyz')).json()).toEqual({ status: 'ready' });
    await app.close();
  });

  it('refuses a role that row security does not bind', async () => {
    const app = await buildApp({ config: loadConfig(envFor(db)), pool: db.pool('migrator') });
    expect((await app.inject('/readyz')).json()).toEqual({ status: 'not_ready', reason: 'unsafe_role' });
    await app.close();
  });

  it('tells a login the database refuses from a database that is away', async () => {
    const reason = async (change: (url: URL) => void) => {
      const url = new URL(db.urls.app);
      change(url);
      const pool = createPool(url.toString(), { max: 1, applicationName: 'threadbuz-tests' });
      const app = await buildApp({ config: loadConfig(envFor(db)), pool });
      const { reason } = (await app.inject('/readyz')).json<{ reason: string }>();
      await app.close();
      await pool.end();
      return reason;
    };
    expect(await reason((url) => (url.password = 'an-old-password'))).toBe('login_refused');
    expect(await reason((url) => (url.pathname = '/gone'))).toBe('login_refused');
    expect(await reason((url) => (url.port = '1'))).toBe('database_unreachable');
  });

  it('answers unknown API paths with a safe error and strict headers', async () => {
    const app = await buildApp({ config: loadConfig(envFor(db)), pool: db.pool('app') });
    const response = await app.inject('/api/v1/nothing-here');
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: 'not_found', requestId: response.headers['x-request-id'] } });
    expect(response.headers).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' });
    const policy = String(response.headers['content-security-policy']);
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    await app.close();
  });
});

describe('sample data', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.destroy());

  it('refuses production settings, remote databases and unmarked databases', async () => {
    const env = envFor(db);
    await expect(seed({ ...env, APP_ENV: 'production' }, () => undefined)).rejects.toBeInstanceOf(SeedRefused);
    await expect(seed({ ...env, DATABASE_URL: 'postgresql://app:x@db.example.com/teamchat' }, () => undefined)).rejects.toThrow(/does not point at this machine/);
    await db.markAs('production');
    await expect(seed(env, () => undefined)).rejects.toThrow(/not marked as a development database/);
    await db.markAs('test');
    await expect(db.pool('app').query(`ALTER DATABASE "${db.name}" SET threadbuz.environment = 'development'`)).rejects.toMatchObject({ code: '42501' });
    const { rows } = await db.pool('migrator').query('SELECT count(*)::int AS n FROM auth."user"');
    expect(rows[0]).toEqual({ n: 0 });
  });

  it('creates two workspaces once and changes nothing the second time', async () => {
    const lines: string[] = [];
    const files = await mkdtemp(path.join(tmpdir(), 'tb-seed-'));
    for (let round = 0; round < 2; round++) await seed({ ...envFor(db), FILE_ROOT: files }, (line) => lines.push(line));
    expect(lines.at(-1)).toMatch(/already there/);
    // One picture and its preview.
    expect((await readdir(files, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())).toHaveLength(2);
    await rm(files, { recursive: true });
    const { rows } = await db.pool('migrator').query('SELECT w.slug, count(m.*)::int AS members FROM workspaces w JOIN memberships m ON m.workspace_id = w.id GROUP BY 1 ORDER BY 1');
    expect(rows).toEqual([{ slug: 'harbor-collective', members: 2 }, { slug: 'northstar-studio', members: 5 }]);
  });

  it('is invisible without a tenant context and separated between workspaces on one pooled connection', async () => {
    const owner = db.pool('migrator');
    const { rows } = await owner.query<{ slug: string; id: string; burhan: string; nora: string }>(
      `SELECT w.slug, w.id, (SELECT id FROM auth."user" WHERE email LIKE 'burhan@%') AS burhan, (SELECT id FROM auth."user" WHERE email LIKE 'nora@%') AS nora FROM workspaces w ORDER BY slug`,
    );
    const [harbor, northstar] = rows as [typeof rows[0], typeof rows[0]];
    // One connection, so any context that leaked from the previous request would show up here.
    const pool = db.pool('app', 1);
    const count = (table: 'messages' | 'rooms' | 'memberships') => ({ messages: sql`SELECT count(*)::int AS n FROM messages`, rooms: sql`SELECT count(*)::int AS n FROM rooms`, memberships: sql`SELECT count(*)::int AS n FROM memberships` })[table];
    for (let round = 0; round < 3; round++) {
      for (const table of ['messages', 'rooms', 'memberships'] as const) {
        expect(await withoutTenant(pool, (tx) => tx.one(count(table)))).toEqual({ n: 0 });
      }
      const inNorthstar = await withTenant(pool, { workspaceId: northstar!.id, userId: northstar!.burhan }, (tx) => tx.one<{ n: number }>(count('messages')));
      expect(inNorthstar.n).toBe(17);
      const inHarbor = await withTenant(pool, { workspaceId: harbor!.id, userId: harbor!.burhan }, (tx) => tx.one<{ n: number }>(count('messages')));
      expect(inHarbor.n).toBe(0);
      // Nora has never been a member of Northstar, so naming its id yields nothing.
      for (const table of ['messages', 'rooms', 'memberships'] as const) {
        expect(await withTenant(pool, { workspaceId: northstar!.id, userId: northstar!.nora }, (tx) => tx.one(count(table)))).toEqual({ n: 0 });
      }
    }
  });
});

it.skipIf(!existsSync(new URL('../../apps/web/dist/index.html', import.meta.url)))('serves the built client for page addresses only', async () => {
  const db = await createTestDatabase();
  const app = await buildApp({ config: loadConfig(envFor(db)), pool: db.pool('app') });
  const page = await app.inject('/w/anything/c/else');
  expect([page.statusCode, page.headers['content-type'], page.headers['cache-control']]).toEqual([200, 'text/html; charset=utf-8', 'no-store']);
  expect((await app.inject('/missing.js')).statusCode).toBe(404);
  expect((await app.inject('/assets/missing')).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/w/anything' })).statusCode).toBe(404);
  await app.close();
  await db.destroy();
});
