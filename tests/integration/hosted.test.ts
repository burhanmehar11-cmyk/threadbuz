import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Deliverable, MessagePage, PublicReview, ReviewVersion } from '@threadbuz/contracts';
import { prepareManaged } from '@threadbuz/db';
import { asProvider, hasDocker, PROVIDER_LOGIN, startHost, startPostgres, type Host, type OwnPostgres } from '@threadbuz/testkit';
import { databaseOn } from '../../apps/server/src/hosting/vercel-env.ts';
import { asking } from './review-support.ts';
import { Browser, Tab, until, type Carry } from './support.ts';

/*
 * What runs on Vercel, in processes of its own and on a database as Neon provides it. Google is the stand-in of the
 * browser tests. Everything else, from the settings to the sockets, is what a deployment runs.
 */
if (!hasDocker && process.env.CI) throw new Error('These tests need Docker.');

const ORIGIN = 'https://threadbuz.test';
const ENTRY = new URL('../../apps/server/src/hosting/vercel.ts', import.meta.url);
const GOOGLE = new URL('../e2e/app/google.ts', import.meta.url);
/** The pages are not beside the function. The platform serves them by itself. */
const PLATFORM = { PATH: process.env.PATH!, VERCEL: '1', VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'threadbuz.test', WEB_ROOT: '/nowhere', LOG_LEVEL: 'warn' };

const SENDER = 'ThreadBuz <hello@example.com>';
interface Letter {
  from: string;
  to: string[];
  subject: string;
  text: string;
  authorization: string | undefined;
}

let provider: OwnPostgres;
const hosts: Host[] = [];
const run = async (env: Record<string, string>) => {
  const host = await startHost({ entry: ENTRY, env: { ...PLATFORM, ...env }, imports: [GOOGLE] });
  hosts.push(host);
  return host;
};
/** What its owner enters in the project's settings. An address of this machine would count as copied from .env.example. */
const settings = () => ({
  DATABASE_URL: provider.url(PROVIDER_LOGIN, 'npg_Hosted1', 'neondb').replace('127.0.0.1', '0.0.0.0'),
  GOOGLE_CLIENT_ID: 'stand-in.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'not-a-real-secret',
  OWNER_EMAIL: 'owner@example.com',
});
const over = (host: Host): Carry => async ({ method, url, headers, remoteAddress, payload }) => {
  const response = await fetch(host.url + url, {
    method,
    redirect: 'manual',
    headers: { 'x-forwarded-for': remoteAddress, ...(payload ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(payload ? { body: payload instanceof Buffer ? new Uint8Array(payload) : JSON.stringify(payload) } : {}),
  });
  return { statusCode: response.status, headers: { ...Object.fromEntries(response.headers), 'set-cookie': response.headers.getSetCookie() }, rawPayload: Buffer.from(await response.arrayBuffer()) };
};
const visitor = (host: Host) => new Browser(over(host), ORIGIN);
/** Signs in the way a browser does, except that Google agrees at once. */
async function withGoogle(host: Host, account: { email: string; name: string }, inviteToken?: string): Promise<Browser> {
  const browser = visitor(host);
  const { url } = (await browser.post<{ url: string }>('/api/v1/auth/google', inviteToken ? { inviteToken } : {})).body;
  const code = Buffer.from(JSON.stringify(account)).toString('base64url');
  const back = await browser.get(`/api/auth/callback/google?code=${code}&state=${new URL(url).searchParams.get('state')}`);
  expect(back.status).toBe(302);
  return browser;
}

beforeAll(async () => {
  if (!hasDocker) return;
  provider = await startPostgres(17);
  await asProvider(provider, 'npg_Hosted1', 'neondb');
}, 200_000);
afterAll(async () => {
  await Promise.all(hosts.map((host) => host.stop()));
  await provider?.remove();
}, 60_000);

describe.skipIf(!hasDocker)('a deployment that isn’t finished', () => {
  it('says what its owner has to do, whatever is asked', async () => {
    const host = await run({});
    for (const url of ['/api/v1/config', '/api/v1/me', '/readyz', '/healthz']) {
      const answer = await visitor(host).get<{ error: { fields: object } }>(url);
      expect(answer).toMatchObject({ status: 503, code: 'not_configured', headers: { 'cache-control': 'no-store' } });
      expect(Object.keys(answer.body.error.fields).sort()).toEqual(['database', 'owner', 'signin']);
    }
  });

  it('asks for a new deployment when nobody has prepared the database, instead of waiting for it', async () => {
    const answer = await visitor(await run(settings())).get('/api/v1/config');
    expect(answer).toMatchObject({ status: 503, code: 'not_configured', body: { error: { fields: { database: expect.stringMatching(/Redeploy/) } } } });
  });
});

describe.skipIf(!hasDocker)('a finished deployment', () => {
  let one: Host;
  let two: Host;
  let owner: Browser;
  let maya: Browser;
  let studio: { url: string; id: string; roomId: string };
  const history = async (who: Browser) => (await who.get<MessagePage>(`${studio.url}/rooms/${studio.roomId}/messages`)).body.messages.filter((message) => !message.deletedAt).map((message) => message.body);
  const say = (who: Browser, body: string) => who.post(`${studio.url}/rooms/${studio.roomId}/messages`, { clientMessageId: randomUUID(), body });
  /** An instance whose letters go to a stand-in for the mail service. */
  const withMail = async () => {
    const letters: Letter[] = [];
    const service = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));
      request.on('end', () => {
        letters.push({ ...(JSON.parse(body) as Letter), authorization: request.headers.authorization });
        response.writeHead(200, { 'content-type': 'application/json' }).end('{"id":"accepted"}');
      });
    });
    await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
    const host = await run({ ...settings(), RESEND_API_KEY: 're_not_a_real_key', MAIL_FROM: SENDER, RESEND_API_URL: `http://127.0.0.1:${(service.address() as AddressInfo).port}` });
    return { host, letters, stop: () => host.stop().finally(() => service.close()) };
  };
  beforeAll(async () => {
    await prepareManaged({ ...databaseOn(settings())!, use: 'production' });
    [one, two] = await Promise.all([run(settings()), run(settings())]);
  });

  it('lets its owner start with Google, and others in through a link the owner passes on', async () => {
    expect((await visitor(one).get('/readyz')).body).toEqual({ status: 'ready' });
    expect((await visitor(one).get('/api/v1/config')).body).toEqual({ origin: ORIGIN, google: true, email: false, publicSignup: false, setup: true });
    owner = await withGoogle(one, { email: 'owner@example.com', name: 'Owner' });
    const made = await owner.post<{ workspaceId: string; roomId: string }>('/api/v1/workspaces', { name: 'Studio', displayName: 'Owner' });
    expect(made.status).toBe(201);
    studio = { id: made.body.workspaceId, url: `/api/v1/workspaces/${made.body.workspaceId}`, roomId: made.body.roomId };
    const invited = await owner.post<{ results: { outcome: string; link: string }[] }>(`${studio.url}/invites`, { emails: ['maya@example.com'], role: 'member' });
    expect(invited.body.results).toMatchObject([{ outcome: 'link', link: expect.stringContaining(`${ORIGIN}/join#`) }]);
    const token = invited.body.results[0]!.link.split('#')[1]!;
    maya = await withGoogle(two, { email: 'maya@example.com', name: 'Maya' }, token);
    expect((await maya.post('/api/v1/invites/accept', { token, displayName: 'Maya' })).status).toBeLessThan(300);
  });

  it('works as one however many instances run, and tells browsers to hang up in quiet times', async () => {
    const tab = new Tab(two.url, { origin: ORIGIN, cookie: maya.cookie });
    await tab.connected();
    expect(await tab.watch(studio.id)).toMatchObject({ ok: true, restMs: 300_000 });
    expect((await say(owner, 'Hello from the other instance')).status).toBe(200);
    await until(() => tab.rooms.some((hint) => hint.roomId === studio.roomId), 'the message to be announced');
    expect(await history(maya)).toEqual(['Hello from the other instance']);
    tab.socket.disconnect();
  });

  it('keeps pictures where every instance finds them, and clears them away without a worker', async () => {
    const picture = await sharp({ create: { width: 1500, height: 1000, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 12 } } }).jpeg().toBuffer();
    const file = (await maya.upload(`${studio.url}/rooms/${studio.roomId}/files`, picture, { type: 'image/jpeg' })).body;
    const { messageId } = (await maya.post<{ messageId: string }>(`${studio.url}/rooms/${studio.roomId}/messages`, { clientMessageId: randomUUID(), body: '', fileIds: [file.id] })).body;
    const [full, preview] = await Promise.all([owner.get(`${studio.url}/files/${file.id}`), owner.get(`${studio.url}/files/${file.id}?size=preview`)]);
    expect([full.bytes.length, (await sharp(full.bytes).metadata()).width, (await sharp(preview.bytes).metadata()).width]).toEqual([file.bytes, 1500, 960]);
    const left = async () => (await provider.root<{ count: number }>('SELECT count(*)::int AS count FROM stored_objects', 'neondb'))[0]!.count;
    expect(await left()).toBe(2);
    await maya.del(`${studio.url}/messages/${messageId}`);
    await expect.poll(left).toBe(0);
  });

  it('sends its mail without a worker', async () => {
    const { host, letters, stop } = await withMail();
    const invited = await owner.at(over(host)).post(`${studio.url}/invites`, { emails: ['zoe@example.com'], role: 'member' });
    expect(invited.body).toMatchObject({ results: [{ outcome: 'sent' }] });
    await until(() => letters.length === 1, 'the invitation to be mailed', 4000);
    expect(letters[0]).toMatchObject({ authorization: 'Bearer re_not_a_real_key', from: SENDER, to: ['zoe@example.com'], subject: expect.stringContaining('invited you') });
    await stop();
  });

  it('takes work to a client and back, though every step may meet another instance', async () => {
    const { host, letters, stop } = await withMail();
    const letterTo = async (to: string, subject: RegExp): Promise<string> => {
      const find = () => letters.findLast((letter) => letter.to[0] === to && subject.test(letter.subject));
      await until(() => find() !== undefined, `a letter to ${to}`, 6000);
      return find()!.text;
    };
    const boss = owner.at(over(host));
    const picture = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#f60' } }).png().toBuffer();
    const file = (await boss.upload(`${studio.url}/rooms/${studio.roomId}/files`, picture, { type: 'image/png' })).body;
    const { messageId } = (await boss.post<{ messageId: string }>(`${studio.url}/rooms/${studio.roomId}/messages`, { clientMessageId: randomUUID(), body: 'Only for us', fileIds: [file.id] })).body;
    const draft = (await boss.post<Deliverable>(`${studio.url}/deliverables`, asking(messageId, 'nora@client.example', { image: { fileId: file.id } }))).body;
    const [version] = draft.versions as [ReviewVersion];
    // An instance that can't send mail doesn't pretend to.
    expect(await owner.post(`${studio.url}/versions/${version.id}/send`, { key: randomUUID(), revision: 1, reviewerEmail: 'nora@client.example' })).toMatchObject({ status: 403, code: 'sharing_disabled' });
    expect((await boss.post(`${studio.url}/versions/${version.id}/send`, { key: randomUUID(), revision: 1, reviewerEmail: 'nora@client.example' })).status).toBe(200);
    // Nobody asks for anything in between: each letter leaves right after the request that caused it.
    const link = /\/review\/([\w-]{43})/.exec(await letterTo('nora@client.example', /your decision/))![1]!;
    const nora = visitor(host);
    expect((await nora.post(`/api/review/${link}/code`)).status).toBe(200);
    const code = /^\d{3} \d{3}$/m.exec(await letterTo('nora@client.example', /^Your code/))![0];
    const opened = (await nora.post<PublicReview>(`/api/review/${link}/verify`, { code })).body;
    expect(opened.review).toMatchObject({ title: 'Sola citrus launch', image: { width: 640, height: 400 } });
    // Her session and the picture are in the database, so any other instance knows them.
    expect((await sharp((await nora.at(over(two)).get(`/api/review/${link}/asset`)).bytes).metadata()).width).toBe(640);
    const decided = await nora.post<PublicReview>(`/api/review/${link}/decision`, { key: randomUUID(), version: opened.review!.version, outcome: 'approved', feedback: '' });
    expect(decided).toMatchObject({ status: 200, body: { state: 'approved' } });
    expect(await letterTo('owner@example.com', /^Approved: /)).toContain(`${ORIGIN}/w/${studio.id}/reviews/${draft.id}`);
    expect((await owner.get<Deliverable>(`${studio.url}/deliverables/${draft.id}`)).body.versions[0]).toMatchObject({ state: 'approved', decision: { email: 'nora@client.example' } });
    // What this conversation was about never went out, and the record outlives the message it came from.
    expect(JSON.stringify(letters)).not.toContain('Only for us');
    expect((await boss.del(`${studio.url}/messages/${messageId}`)).status).toBe(200);
    expect((await sharp((await nora.get(`/api/review/${link}/asset`)).bytes).metadata()).width).toBe(640);
    await stop();
  });

  it('lets itself and its database sleep when nobody is there, and wakes up with the next request', async () => {
    await expect.poll(() => [one.busy(), two.busy()], { timeout: 15_000 }).toEqual([0, 0]);
    expect(await provider.root(`SELECT application_name FROM pg_stat_activity WHERE datname = 'neondb'`)).toEqual([]);
    one.freeze();
    await provider.kill();
    await provider.start();
    one.thaw();
    expect(await history(owner)).toEqual(['Hello from the other instance']);
    expect((await say(owner, 'Good morning')).status).toBe(200);
  });

  it('starts while its database is still asleep, and goes on by itself', async () => {
    await provider.kill();
    const host = await run(settings());
    const person = maya.at(over(host));
    expect((await person.get('/healthz')).status).toBe(200);
    expect((await person.get('/readyz')).body).toEqual({ status: 'not_ready', reason: 'database_unreachable' });
    expect(await person.get('/api/v1/me')).toMatchObject({ status: 503, code: 'unavailable' });
    await provider.start();
    expect(await history(person)).toEqual(['Hello from the other instance', 'Good morning']);
  });
});
