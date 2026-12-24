import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drain, MailError } from '@threadbuz/server';
import type { AuditPage, ExportResult, SignInResult, TwoStepSetup, Usage } from '@threadbuz/contracts';
import { totp } from '@threadbuz/testkit/totp';
import { asking, clientOf, desk, forgetCounters, mailbox } from './review-support.ts';
import { createWorkspace, PASSWORD, startServer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer({ MAIL_DAILY_LIMIT: '6', MAIL_AUTH_RESERVE: '3' });
});
afterAll(() => server.close());
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => server.db.pool('migrator', 2).query<T>(text, values).then(({ rows }) => rows);

/** The entries of a ZIP file, read by its directory as any program would. */
function unzip(file: Buffer): Map<string, Buffer> {
  const end = file.length - 22;
  expect(file.readUInt32LE(end)).toBe(0x06054b50);
  const entries = new Map<string, Buffer>();
  for (let at = file.readUInt32LE(end + 16), left = file.readUInt16LE(end + 10); left; left--) {
    expect(file.readUInt32LE(at)).toBe(0x02014b50);
    const name = file.toString('utf8', at + 46, at + 46 + file.readUInt16LE(at + 28));
    const local = file.readUInt32LE(at + 42);
    const body = file.subarray(local + 30 + file.readUInt16LE(local + 26), local + 30 + file.readUInt16LE(local + 26) + file.readUInt32LE(at + 20));
    entries.set(name, file.readUInt16LE(at + 10) ? inflateRawSync(body) : body);
    at += 46 + file.readUInt16LE(at + 28);
  }
  return entries;
}

describe('mail', () => {
  const day = async () => (await sql<{ signin: number; other: number }>('SELECT signin, other FROM mail_days'))[0]!;

  it('keeps room for signing in when everything else has used its share', async () => {
    const counts = [];
    for (const signin of [false, false, false, false, true, true, true, true]) counts.push((await server.worker.pool.query<{ ok: boolean }>('SELECT authz.take_mail($1, 6, 3) AS ok', [signin])).rows[0]!.ok);
    expect(counts).toEqual([true, true, true, false, true, true, true, false]);
    expect(await day()).toEqual({ signin: 3, other: 3 });
    await sql('DELETE FROM mail_days');
    // Nothing is held back twice: once more people signed in than were expected, the rest is for everybody.
    const later = [];
    for (const signin of [true, true, true, true, false, false, false]) later.push((await server.worker.pool.query<{ ok: boolean }>('SELECT authz.take_mail($1, 6, 3) AS ok', [signin])).rows[0]!.ok);
    expect(later).toEqual([true, true, true, true, true, true, false]);
    await sql('DELETE FROM mail_days');
  });

  it('survives an outage of the provider: nothing is lost, nothing is sent twice', async () => {
    const kim = server.browser();
    let trouble: Error | null = new MailError('timeout', false);
    const tried: string[] = [];
    const flaky = { ...server.worker, mail: { ...server.worker.mail, send: async (message: { id: string; to: string }) => {
      tried.push(message.id);
      if (trouble) throw trouble;
      return server.worker.mail.send(message as never);
    } } };
    expect((await kim.post('/api/v1/auth/sign-up', { name: 'Kim', email: 'kim@example.com', password: PASSWORD })).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await drain(flaky);
    expect(tried).toHaveLength(1);
    expect((await sql<{ state: string; failure_class: string }>(`SELECT state, failure_class FROM outbox_jobs WHERE id = $1`, [tried[0]]))[0]).toEqual({ state: 'queued', failure_class: 'timeout' });
    // Whatever wasn't sent doesn't count against the day.
    expect(await day()).toEqual({ signin: 0, other: 0 });
    trouble = null;
    await sql(`UPDATE outbox_jobs SET run_at = now() WHERE id = $1`, [tried[0]]);
    await drain(flaky);
    await drain(flaky);
    expect(new Set(tried)).toEqual(new Set([tried[0]]));
    expect(server.sent.filter(({ to }) => to === 'kim@example.com')).toHaveLength(1);
    expect(await day()).toEqual({ signin: 1, other: 0 });

    // The day is used up: the letter waits for the next one instead of failing.
    await sql('UPDATE mail_days SET signin = 6');
    expect((await kim.post('/api/v1/auth/recovery', { email: 'kim@example.com' })).status).toBe(200);
    await server.flush();
    const [waiting] = await sql<{ state: string; reason: string; tomorrow: boolean }>(`SELECT state, failure_class AS reason, run_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '1 day' AS tomorrow FROM outbox_jobs WHERE failure_class = 'daily_limit'`);
    expect(waiting).toEqual({ state: 'queued', reason: 'daily_limit', tomorrow: true });
    const [health] = await sql('SELECT * FROM authz.health()');
    expect(health).toMatchObject({ queued: '1', mail_signin: 6 });
    await sql('DELETE FROM mail_days');
    await sql(`DELETE FROM outbox_jobs WHERE state = 'queued'`);
  });
});

describe('two-step sign-in', () => {
  it('asks for a code after the password, once per code, and lets nobody in with the password alone', async () => {
    const ana = await server.person('Ana');
    expect((await ana.post('/api/v1/auth/two-step/start', { password: 'not the password' })).status).toBe(422);
    const setup = await ana.post<TwoStepSetup>('/api/v1/auth/two-step/start', { password: PASSWORD });
    expect(setup.status).toBe(200);
    expect(setup.body.uri).toMatch(/^otpauth:\/\/totp\/ThreadBuz/);
    expect(setup.body.codes.length).toBeGreaterThanOrEqual(8);
    // Nothing changes before the app has shown one right code.
    expect((await server.browser().post<SignInResult>('/api/v1/auth/sign-in', { email: ana.email, password: PASSWORD })).body.next).toBe('done');
    expect((await ana.post('/api/v1/auth/two-step/confirm', { code: '000000' })).code).toBe('code_invalid');
    expect((await ana.post('/api/v1/auth/two-step/confirm', { code: totp(setup.body.secret) })).status).toBe(200);
    expect((await ana.get<{ user: { mfaEnabled: boolean } }>('/api/v1/me')).body.user.mfaEnabled).toBe(true);

    const other = server.browser();
    expect((await other.post<SignInResult>('/api/v1/auth/sign-in', { email: ana.email, password: PASSWORD })).body.next).toBe('two_factor');
    expect((await other.get('/api/v1/me')).status).toBe(401);
    expect((await other.post('/api/v1/auth/two-step', { code: '123456' })).code).toBe('code_invalid');
    expect((await other.post('/api/v1/auth/two-step', { code: totp(setup.body.secret, Date.now() + 30_000).replace(/^.../, '$& ') })).status).toBe(200);
    expect((await other.get('/api/v1/me')).status).toBe(200);

    // A recovery code works once.
    const code = setup.body.codes[0]!;
    const lost = server.browser();
    await lost.post('/api/v1/auth/sign-in', { email: ana.email, password: PASSWORD });
    expect((await lost.post('/api/v1/auth/two-step', { code, recovery: true })).status).toBe(200);
    const thief = server.browser();
    await thief.post('/api/v1/auth/sign-in', { email: ana.email, password: PASSWORD });
    expect((await thief.post('/api/v1/auth/two-step', { code, recovery: true })).code).toBe('code_invalid');
    // Without the first step there is nothing a code could finish.
    expect((await server.browser().post('/api/v1/auth/two-step', { code: totp(setup.body.secret) })).status).toBe(401);

    expect((await other.post('/api/v1/auth/two-step/off', { password: PASSWORD })).status).toBe(200);
    expect((await server.browser().post<SignInResult>('/api/v1/auth/sign-in', { email: ana.email, password: PASSWORD })).body.next).toBe('done');
  });

  it('can be required of everybody who manages a workspace', async () => {
    const strict = await startServer({ REQUIRE_PRIVILEGED_MFA: 'true' }, server.db as never);
    try {
      const studio = await createWorkspace(server, 'Strict');
      const boss = strict.browser();
      await boss.signIn(studio.owner.email);
      expect((await boss.get(`${studio.url}/usage`)).code).toBe('mfa_required');
      expect((await boss.get(`${studio.url}/rooms`)).status).toBe(200);
      const { body } = await boss.post<TwoStepSetup>('/api/v1/auth/two-step/start', { password: PASSWORD });
      expect((await boss.post('/api/v1/auth/two-step/confirm', { code: totp(body.secret) })).status).toBe(200);
      expect((await boss.get(`${studio.url}/usage`)).status).toBe(200);
    } finally {
      await strict.close();
    }
  });
});

describe('usage, export and deletion', () => {
  let studio: Workspace;
  let foreign: Workspace;
  let leo: Browser;
  let admin: Browser;
  let shared: string;
  let secret: string;
  let team: ReturnType<typeof desk>;
  let client: Awaited<ReturnType<typeof clientOf>>;
  beforeAll(async () => {
    await sql(`INSERT INTO mail_days VALUES ((now() AT TIME ZONE 'UTC')::date, -1000, -1000) ON CONFLICT (day) DO UPDATE SET signin = -1000, other = -1000`);
    studio = await createWorkspace(server, 'Pilot');
    foreign = await createWorkspace(server, 'Other');
    team = desk(server, studio);
    leo = await studio.add('Leo');
    admin = await studio.add('Ada');
    expect((await studio.owner.patch(`${studio.url}/members/${admin.userId}`, { role: 'admin' })).status).toBe(200);
    await forgetCounters(server);
    shared = await studio.createRoom(studio.owner, 'launch', 'private', [admin.userId]);
    secret = await studio.createRoom(leo, 'quiet', 'private', []);
    const { messageId, file } = await team.pictureMessage(studio.owner, shared);
    await studio.send(studio.owner, shared, 'Grüße, "quoted" & <b>bold</b> 🎉');
    const gone = await studio.send(studio.owner, shared, 'taken back');
    await studio.owner.del(`${studio.url}/messages/${gone.body.messageId}`);
    await studio.send(leo, secret, 'only for Leo');
    const email = mailbox();
    const draft = (await team.create(studio.owner, asking(messageId, email, { image: { fileId: file.id } }))).body;
    await team.send(studio.owner, draft);
    client = await clientOf(server, email);
  });

  it('shows managers what the plan holds and what was done, without anybody’s words', async () => {
    const { body } = await admin.get<Usage>(`${studio.url}/usage`);
    expect(body).toMatchObject({ tier: 'agency', seats: { used: 3, limit: 15 }, projects: { used: 1, limit: 20 }, reviews: { used: 1, limit: 400 }, messages: 3 });
    expect(body.storage.used).toBeGreaterThan(0);
    const log = await admin.get<AuditPage>(`${studio.url}/audit`);
    expect(log.body.entries.map(({ action }) => action)).toEqual(expect.arrayContaining(['member.changed', 'review.sent']));
    expect(JSON.stringify(log.body)).not.toMatch(/quiet|launch|Sola|@/);
    for (const path of ['usage', 'audit']) {
      expect((await leo.get(`${studio.url}/${path}`)).code).toBe('forbidden');
      expect((await foreign.owner.get(`${studio.url}/${path}`)).status).toBe(404);
    }
  });

  it('hands over what this person can read, and nothing else', async () => {
    expect((await leo.post(`${studio.url}/exports`, { password: PASSWORD })).code).toBe('forbidden');
    expect((await foreign.owner.post(`${studio.url}/exports`, { password: PASSWORD })).status).toBe(404);
    expect((await admin.post(`${studio.url}/exports`, { password: 'wrong password' })).status).toBe(422);
    expect((await admin.post(`${studio.url}/exports`, {})).status).toBe(422);
    const page = (await admin.post<{ id: string }>(`${studio.url}/clients`, { client: 'Sola Drinks', roomId: studio.generalId })).body.id;
    await admin.post(`${studio.url}/clients/${page}/people`, { email: 'nora@client.example' });
    await admin.put(`${studio.url}/clients/${page}/items/${randomUUID()}`, { kind: 'news', title: 'The studio is booked' });
    const made = await admin.post<ExportResult>(`${studio.url}/exports`, { password: PASSWORD });
    expect(made.status).toBe(201);
    const answer = await admin.get(`${studio.url}/exports/${made.body.id}`);
    expect(answer.status).toBe(200);
    expect(answer.headers).toMatchObject({ 'content-type': 'application/zip', 'content-disposition': expect.stringMatching(/^attachment; filename="threadbuz-/) });
    const files = unzip(answer.bytes);
    expect(JSON.parse(files.get('client-pages.json')!.toString())).toMatchObject([{ client: 'Sola Drinks', people: ['nora@client.example'], items: [{ kind: 'news', title: 'The studio is booked' }] }]);
    const all = Buffer.concat([...files.values()]).toString('utf8');
    expect(all).not.toMatch(/only for Leo|quiet|taken back/);
    expect(all).not.toContain('objectKey');
    const launch = JSON.parse(files.get([...files.keys()].find((name) => name.startsWith('conversations/launch-'))!)!.toString()) as { members: string[]; messages: { text: string; files: { path: string }[] }[] };
    expect(launch.members).toContain(admin.userId);
    expect(launch.messages.map(({ text }) => text)).toContain('Grüße, "quoted" & <b>bold</b> 🎉');
    const picture = launch.messages.flatMap((message) => message.files)[0]!;
    expect(files.get(picture.path)!.subarray(1, 4).toString()).toBe('PNG');
    const [review] = JSON.parse(files.get('reviews.json')!.toString()) as { client: string; versions: { state: string; picture: string; key?: string }[] }[];
    expect(review).toMatchObject({ client: 'Sola Drinks', versions: [{ state: 'pending' }] });
    expect(review!.versions[0]!.key).toBeUndefined();
    expect(files.has(review!.versions[0]!.picture)).toBe(true);

    // The address works for nobody else, not after an hour, and not for somebody who is no longer a manager.
    expect((await studio.owner.get(`${studio.url}/exports/${made.body.id}`)).status).toBe(404);
    expect((await leo.get(`${studio.url}/exports/${made.body.id}`)).code).toBe('forbidden');
    expect((await server.browser().get(`${studio.url}/exports/${made.body.id}`)).status).toBe(401);
    await studio.owner.patch(`${studio.url}/members/${admin.userId}`, { role: 'member' });
    expect((await admin.get(`${studio.url}/exports/${made.body.id}`)).code).toBe('forbidden');
    await studio.owner.patch(`${studio.url}/members/${admin.userId}`, { role: 'admin' });
    await sql(`UPDATE export_jobs SET expires_at = now() WHERE id = $1`, [made.body.id]);
    expect((await admin.get(`${studio.url}/exports/${made.body.id}`)).status).toBe(404);
  });

  it('closes a workspace at once, forgets it after a week, and leaves the others alone', async () => {
    const before = await sql<{ n: string }>('SELECT count(*) AS n FROM messages WHERE workspace_id = $1', [foreign.id]);
    expect((await admin.post(`${studio.url}/deletion`, { name: 'Pilot', password: PASSWORD })).code).toBe('forbidden');
    expect((await studio.owner.post(`${studio.url}/deletion`, { name: 'pilot', password: PASSWORD })).status).toBe(422);
    expect((await studio.owner.post(`${studio.url}/deletion`, { name: 'Pilot', password: 'no such password' })).status).toBe(422);
    await client.open();
    expect((await client.read()).body.review).not.toBeNull();
    const deleted = await studio.owner.post<{ purgeAfter: string }>(`${studio.url}/deletion`, { name: 'Pilot', password: PASSWORD });
    expect(deleted.status).toBe(200);
    expect(Date.parse(deleted.body.purgeAfter) - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    for (const who of [studio.owner, admin, leo]) for (const path of ['bootstrap', 'rooms', `rooms/${shared}/messages`, 'usage', 'search?q=bold']) expect((await who.get(`${studio.url}/${path}`)).status, path).toBe(404);
    // The client's link ends with it.
    expect((await client.read()).body.review ?? null).toBeNull();
    // Too early.
    expect((await sql<{ more: boolean }>('SELECT authz.purge_due() AS more'))[0]!.more).toBe(false);
    await sql(`UPDATE deletions SET purge_after = now()`);
    expect((await sql<{ more: boolean }>('SELECT authz.purge_due() AS more'))[0]!.more).toBe(true);
    const { rows: tables } = await server.db.pool('migrator', 2).query<{ name: string }>(`SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'workspace_id' AND table_name <> 'deletions'`);
    expect(tables.length).toBeGreaterThan(20);
    for (const { name } of tables) expect((await sql<{ n: string }>(`SELECT count(*) AS n FROM "${name}" WHERE workspace_id = $1`, [studio.id]))[0], name).toEqual({ n: '0' });
    expect(Number((await sql<{ n: string }>('SELECT count(*) AS n FROM discarded_objects'))[0]!.n)).toBeGreaterThan(0);
    await server.flush();
    expect((await sql('SELECT 1 FROM discarded_objects')).length).toBe(0);
    expect(await sql('SELECT count(*) AS n FROM messages WHERE workspace_id = $1', [foreign.id])).toEqual(before);
    expect((await foreign.owner.get(`${foreign.url}/rooms`)).status).toBe(200);
    expect((await sql('SELECT requested_by, purged_at IS NOT NULL AS done FROM deletions'))).toEqual([{ requested_by: null, done: true }]);
  });
});
