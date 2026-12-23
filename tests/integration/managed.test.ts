import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MessagePage } from '@threadbuz/contracts';
import { isAway, prepareManaged, SetupRefused } from '@threadbuz/db';
import { asProvider, hasDocker, openDatabase, POSTGRES_VERSIONS, PROVIDER_LOGIN as OWNER, startPostgres, type OpenDatabase, type OwnPostgres, type PostgresVersion } from '@threadbuz/testkit';
import { databaseOn } from '../../apps/server/src/hosting/vercel-env.ts';
import { createWorkspace, ORIGIN, startServer, Tab, until, type Browser, type TestServer, type Workspace } from './support.ts';

/*
 * A database as a provider such as Neon hands it out, in every version the application accepts. Each one is a
 * server of its own, so these tests can also pull its plug while people are talking.
 */
if (!hasDocker && process.env.CI) throw new Error('These tests need Docker.');

const servers = new Map<PostgresVersion, OwnPostgres>();
beforeAll(async () => {
  if (!hasDocker) return;
  await Promise.all(
    POSTGRES_VERSIONS.map(async (version) => {
      const server = await startPostgres(version);
      servers.set(version, server);
      await asProvider(server, 'npg_First1', 'neondb', 'shop');
      await server.root(`CREATE SCHEMA neon_auth CREATE TABLE users_sync (id int)`, 'neondb');
      await server.root(`CREATE TABLE public.orders (id int)`, 'shop');
    }),
  );
}, 200_000);
afterAll(() => Promise.all([...servers.values()].map((server) => server.remove())), 60_000);

describe.skipIf(!hasDocker).each(POSTGRES_VERSIONS)('PostgreSQL %i from a provider', (version) => {
  const on = () => servers.get(version)!;
  const connected = (password = 'npg_First1', database = 'neondb') => databaseOn({ DATABASE_URL: on().url(OWNER, password, database) })!;
  const refusal = async (work: Promise<unknown>) => {
    const error = await work.then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(SetupRefused);
    return error as SetupRefused;
  };

  it('is prepared once, also when two deployments build at the same moment', async () => {
    const both = await Promise.all([1, 2].map(() => prepareManaged({ ...connected(), use: 'production' })));
    const steps = readdirSync(new URL('../../packages/db/migrations', import.meta.url)).filter((file) => file.endsWith('.sql')).length;
    expect(both.map((result) => result.applied.length).sort((a, b) => a - b)).toEqual([0, steps]);
    expect(both.every((result) => !result.accounts)).toBe(true);
    expect(await prepareManaged({ ...connected(), use: 'production' })).toEqual({ applied: [], accounts: false });
  });

  it('gives the application a login that owns nothing and reads nothing without a workspace', async () => {
    const database = openDatabase(connected().urls);
    const app = database.pool('app', 1);
    await expect(app.query('CREATE TABLE public.mine (id int)')).rejects.toMatchObject({ code: '42501' });
    await expect(app.query('ALTER TABLE messages DISABLE ROW LEVEL SECURITY')).rejects.toMatchObject({ code: '42501' });
    expect((await app.query('SELECT id FROM messages')).rows).toEqual([]);
    expect((await on().root<{ name: string }>(`SELECT rolname AS name FROM pg_roles WHERE rolname IN ('app', 'worker', 'review_portal', 'ops_reader', 'migrator') AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)`))).toEqual([]);
    await database.destroy();
  });

  it('refuses a preview on the live database, and a database that holds something else', async () => {
    expect((await refusal(prepareManaged({ ...connected(), use: 'preview' }))).message).toMatch(/holds the live workspaces/);
    const tables = `SELECT schemaname || '.' || tablename AS name FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`;
    expect(await refusal(prepareManaged({ ...connected('npg_First1', 'shop'), use: 'production' }))).toMatchObject({ message: expect.stringMatching(/isn’t empty/), detail: expect.stringContaining('public.orders') });
    expect(await on().root(tables, 'shop')).toEqual([{ name: 'public.orders' }]);
  });

  describe('while people are talking', () => {
    let database: OpenDatabase;
    let server: TestServer;
    let address: string;
    let studio: Workspace;
    let maya: Browser;
    const tabs: Tab[] = [];
    const join = async (who: Browser) => {
      const tab = new Tab(address, { origin: ORIGIN, cookie: who.cookie });
      tabs.push(tab);
      await tab.connected();
      expect((await tab.watch(studio.id)).ok).toBe(true);
      return tab;
    };
    const open = async () => {
      server = await startServer({}, database);
      address = await server.listen();
    };
    const history = async (who: Browser) => (await who.get<MessagePage>(`${studio.url}/rooms/${studio.generalId}/messages`)).body.messages.map(({ id, seq, body, senderId, createdAt }) => ({ id, seq, body, senderId, createdAt }));
    const ready = async () => (await server.app.inject('/readyz')).statusCode;
    beforeAll(async () => {
      database = openDatabase(connected().urls);
      await open();
      studio = await createWorkspace(server, 'Restart');
      maya = await studio.add('Maya');
    });
    afterAll(async () => {
      for (const tab of tabs) tab.socket.disconnect();
      await server.close();
      await database.destroy();
    });

    it('keeps every message when the plug is pulled, and goes on by itself', async () => {
      const [ownerTab, mayaTab] = [await join(studio.owner), await join(maya)];
      for (let n = 1; n <= 10; n++) expect((await studio.send(n % 2 ? studio.owner : maya, studio.generalId, `Message ${n}`)).status).toBe(200);
      const before = await history(maya);
      expect(before.map((message) => message.body)).toEqual(Array.from({ length: 10 }, (_, n) => `Message ${n + 1}`));
      expect(await prepareManaged({ ...connected(), use: 'production' })).toEqual({ applied: [], accounts: true });

      const halfway = database.pool('app', 1).query('SELECT pg_sleep(60)').then(() => null, (reason: unknown) => reason);
      await expect.poll(() => on().root(`SELECT 1 AS runs FROM pg_stat_activity WHERE query = 'SELECT pg_sleep(60)' AND state = 'active'`)).toHaveLength(1);
      await on().kill();
      expect(isAway(await halfway)).toBe(true);
      expect((await server.app.inject('/healthz')).statusCode).toBe(200);
      expect((await server.app.inject('/readyz')).json()).toEqual({ status: 'not_ready', reason: 'database_unreachable' });
      const unsent = { clientMessageId: randomUUID(), body: 'Written during the outage' };
      const post = () => maya.post<{ seq: string; duplicate: boolean }>(`${studio.url}/rooms/${studio.generalId}/messages`, unsent);
      const asked = Date.now();
      expect(await post()).toMatchObject({ status: 503, code: 'unavailable' });
      expect(await studio.owner.get('/api/v1/me')).toMatchObject({ status: 503, code: 'unavailable' });
      // Nobody is told that their password is wrong when it could not be checked.
      expect(await server.browser().post('/api/v1/auth/sign-in', { email: maya.email, password: 'correct horse battery' })).toMatchObject({ status: 503, code: 'unavailable' });
      expect(await server.browser().post('/api/v1/auth/verify', { token: 'a'.repeat(40) })).toMatchObject({ status: 503, code: 'unavailable' });
      expect(Date.now() - asked).toBeLessThan(5000);
      for (const tab of [ownerTab, mayaTab]) Object.assign(tab, { changes: [], rooms: [], presence: null });

      await on().start();
      await expect.poll(ready, { timeout: 10_000 }).toBe(200);
      expect(await history(studio.owner)).toEqual(before);
      // Whoever stayed connected is told to look for what they missed, and both count as present again.
      await until(() => [ownerTab, mayaTab].every((tab) => tab.changes.some((change) => change.what === 'resync')), 'the call to catch up', 15_000);
      await until(() => ownerTab.presence?.online.length === 2, 'both people to be present', 10_000);

      const sent = await post();
      expect(sent).toMatchObject({ status: 200, body: { duplicate: false, seq: String(Number(before.at(-1)!.seq) + 1) } });
      await until(() => ownerTab.rooms.some((hint) => hint.seq === sent.body.seq), 'the new message to arrive live');
      expect((await post()).body).toEqual({ ...sent.body, duplicate: true });
      expect((await history(studio.owner)).map((message) => message.body)).toEqual([...before.map((message) => message.body), unsent.body]);
    }, 90_000);

    it('keeps people signed in and their history when the application restarts too', async () => {
      const before = await history(maya);
      await server.close();
      await open();
      [studio.owner, maya] = [studio.owner.at(server.carry), maya.at(server.carry)];
      expect(before.length).toBeGreaterThan(10);
      expect(await history(maya)).toEqual(before);
      const mayaTab = await join(maya);
      const sent = await studio.send(studio.owner, studio.generalId, 'After the restart');
      await until(() => mayaTab.rooms.some((hint) => hint.seq === sent.body.seq), 'the first message after the restart');
    });
  });

  it('gets new logins when the provider changes its password', async () => {
    const old = connected();
    await on().root(`ALTER ROLE ${OWNER} PASSWORD 'npg_Second2'`);
    expect((await refusal(prepareManaged({ ...old, use: 'production' }))).message).toMatch(/refuses its own login/);
    const next = connected('npg_Second2');
    expect(await prepareManaged({ ...next, use: 'production' })).toEqual({ applied: [], accounts: true });
    const [before, after] = [openDatabase(old.urls), openDatabase(next.urls)];
    await expect(before.pool('app', 1).query('SELECT 1')).rejects.toMatchObject({ code: '28P01' });
    expect((await after.pool('app', 1).query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }]);
    await Promise.all([before.destroy(), after.destroy()]);
  });
});

describe.skipIf(!hasDocker)('a database that can’t be prepared', () => {
  const why = async (url: string) => {
    const error = await prepareManaged({ ...databaseOn({ DATABASE_URL: url })!, use: 'production' }).then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(SetupRefused);
    expect(`${(error as SetupRefused).message} ${(error as SetupRefused).detail}`).not.toContain('npg_');
    return (error as SetupRefused).message;
  };
  it('says what its owner can do about it', async () => {
    const at = servers.get(18)!.url(OWNER, 'npg_Second2', 'neondb');
    expect(await why(`postgres://${OWNER}:npg_Second2@127.0.0.1:1/neondb?sslmode=disable`)).toMatch(/can’t be reached/);
    // Outside a test the connection must be encrypted, and this server offers no encryption.
    expect(await why(at.replace('?sslmode=disable', ''))).toMatch(/isn’t safe/);
    await servers.get(18)!.root(`CREATE ROLE reader LOGIN PASSWORD 'npg_Reader3'`);
    await servers.get(18)!.root(`CREATE DATABASE empty OWNER reader`);
    expect(await why(servers.get(18)!.url('reader', 'npg_Reader3', 'empty'))).toMatch(/may not create other logins/);
  });
});
