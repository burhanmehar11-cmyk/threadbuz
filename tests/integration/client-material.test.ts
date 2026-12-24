/** What a client's page can hold besides words: documents, pictures in both directions, answers to pick from and a look. */
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { drain } from '@threadbuz/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UPLOAD_ID, UPLOAD_NAME, type ClientBrand, type ClientPage, type Message, type MessagePage, type PublicClientPage } from '@threadbuz/contracts';
import { forgetCounters, mailbox } from './review-support.ts';
import { createWorkspace, startServer, type Answer, type Browser, type TestServer, type Workspace } from './support.ts';

const picture = (background: string, width = 400) => sharp({ create: { width, height: 300, channels: 3, background } }).png().toBuffer();
const code = (answers: Answer<unknown>[]) => answers.map((answer) => answer.code ?? answer.status);
let server: TestServer;
let studio: Workspace;
let maya: Browser;
let leo: Browser;
let room: string;
let orange: Buffer;
let blue: Buffer;
let people = 0;

beforeAll(async () => {
  server = await startServer({ FILE_DRIVER: 'database' });
  studio = await createWorkspace(server);
  leo = await studio.add('Leo');
  [orange, blue] = await Promise.all([picture('#ff7a1a'), picture('#2244aa')]);
});
afterAll(() => server.close());
beforeEach(async () => {
  await forgetCounters(server);
  maya = await studio.add(`Maya ${(people += 1)}`);
  await studio.owner.patch(`${studio.url}/members/${maya.userId}`, { canShare: true });
  room = await studio.createRoom(maya, `sola-${randomUUID().slice(0, 6)}`, 'private', [leo.userId]);
});

const owner = () => server.db.pool('migrator', 1);
const open = async (start = 'empty') => (await maya.post<ClientPage>(`${studio.url}/clients`, { client: `Sola ${randomUUID().slice(0, 6)}`, roomId: room, start })).body;
const put = (page: ClientPage, input: object, item: string = randomUUID(), who = maya) => who.put<ClientPage>(`${studio.url}/clients/${page.id}/items/${item}`, input);
const upload = async (body: Buffer, who = maya) => (await who.upload(`${studio.url}/rooms/${room}/files`, body)).body.id;
const look = (who: Browser, id: string) => who.get(`${studio.url}/client-pictures/${id}`);
/** What counts, and what lies in the store. */
const space = async () => (await owner().query<{ counted: number; rows: number }>(`SELECT storage_bytes::float8 AS counted, ((SELECT coalesce(sum(bytes), 0) FROM files WHERE workspace_id = $1) + (SELECT coalesce(sum(bytes), 0) FROM review_assets WHERE workspace_id = $1) + (SELECT coalesce(sum(bytes), 0) FROM client_assets WHERE workspace_id = $1))::float8 AS rows FROM usage WHERE workspace_id = $1`, [studio.id])).rows[0]!;
const orphans = async () => {
  await server.flush();
  return (await owner().query('SELECT 1 FROM stored_objects WHERE NOT authz.known_object(key)')).rowCount;
};

/** Somebody at the client who has opened the page. */
async function enter(page: ClientPage) {
  const email = mailbox();
  expect((await maya.post(`${studio.url}/clients/${page.id}/people`, { email })).status).toBe(201);
  const { mail } = await server.mailTo(email, /opened a page for you/);
  const url = `/api/client/${/\/client\/([A-Za-z0-9_-]{43})\b/.exec(mail.text)![1]!}`;
  const browser = server.browser();
  await browser.post(`${url}/code`);
  let sent;
  for (const deadline = Date.now() + 5000; !sent && Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 15))) {
    await drain(server.worker);
    sent = server.sent.find((one) => one.to === email && one.subject === 'Your code to open your page');
  }
  expect((await browser.post(`${url}/verify`, { code: /^(\d{3} \d{3})$/m.exec(sent!.text)![1] })).status).toBe(200);
  const send = (body: Buffer, id: string = randomUUID(), headers: Record<string, string> = {}) =>
    browser.request<PublicClientPage>('POST', `${url}/pictures/${id}`, body, { 'content-type': 'image/png', [UPLOAD_ID]: id, [UPLOAD_NAME]: 'shop%20window.png', ...headers });
  return { email, url, browser, send, read: async () => (await browser.get<PublicClientPage>(url)).body.page };
}

describe('what a client’s page can hold', () => {
  it('begins with a ready-made start or with what another client has, without a word of theirs', async () => {
    const first = await open('website');
    expect(first.items.filter(({ kind }) => kind === 'question').length).toBeGreaterThan(2);
    expect(first.items.find(({ choices }) => choices.length)!.choices).toContain('We can');
    await put(first, { kind: 'news', title: 'Only for you' });
    await put(first, { kind: 'doc', title: 'How we work', body: 'Two rounds.' });
    await put(first, { kind: 'message', body: 'Hello Nora' });
    const nora = await enter(first);
    const { id } = first.items.find(({ kind }) => kind === 'question')!;
    await nora.browser.post(`${nora.url}/questions/${id}`, { text: 'Secret plans' });
    await nora.browser.post(`${nora.url}/messages`, { id: randomUUID(), text: 'More secrets' });

    const second = await open(first.id);
    expect(second.items.map(({ kind, title }) => [kind, title])).toEqual([...first.items.map(({ kind, title }) => [kind, title]), ['doc', 'How we work']]);
    expect(JSON.stringify(second.items)).not.toMatch(/ecret|Only for you|Nora/);
    // Somebody who can't see that page can't begin with it either.
    const ida = await studio.add('Ida');
    await studio.owner.patch(`${studio.url}/members/${ida.userId}`, { canShare: true });
    const own = await studio.createRoom(ida, `ida-${randomUUID().slice(0, 6)}`, 'private', []);
    expect(code([await ida.post(`${studio.url}/clients`, { client: 'Copycat', roomId: own, start: first.id })])).toEqual(['not_found']);
  });

  it('takes only an answer that can be picked', async () => {
    const page = await open();
    const question = randomUUID();
    const ask = { kind: 'question', title: 'Which one?', choices: ['Red', 'Green'] };
    expect(code([await put(page, { ...ask, choices: ['Red'] }), await put(page, { ...ask, choices: ['Red', 'Red'] }), await put(page, ask, question)])).toEqual(['validation_failed', 'validation_failed', 200]);
    const nora = await enter(page);
    expect((await nora.read())!.items[0]).toMatchObject({ choices: ['Red', 'Green'], answer: null });
    const answer = (text: string) => nora.browser.post(`${nora.url}/questions/${question}`, { text });
    expect(code([await answer('Blue'), await answer('Green'), await answer('Green'), await answer('Red')])).toEqual(['conflict', 200, 200, 'conflict']);
    expect(code([await put(page, { ...ask, choices: ['Red', 'Blue'] }, question)])).toEqual(['conflict']);
  });

  it('shows a document as it was given, whatever happens to the note later', async () => {
    const page = await open();
    const note = (await maya.post<{ id: string; revision: number }>(`${studio.url}/rooms/${room}/notes`, { title: 'Offer', body: '*Three* videos' })).body;
    expect((await put(page, { kind: 'doc', title: 'Offer', body: '*Three* videos' })).status).toBe(200);
    await maya.put(`${studio.url}/notes/${note.id}`, { title: 'Offer', body: 'Internal: our margin is 40 %', revision: note.revision });
    const nora = await enter(page);
    expect((await nora.read())!.items).toMatchObject([{ kind: 'doc', title: 'Offer', body: '*Three* videos', fromTeam: true }]);
    expect(code([await put(page, { kind: 'doc', title: 'Too long', body: 'x'.repeat(20_001) }), await put(page, { kind: 'doc', title: 'Empty', body: '' })])).toEqual(['validation_failed', 'validation_failed']);
  });

  it('shows the team’s pictures to this client alone, and keeps no byte of one that was taken away', async () => {
    const page = await open();
    const item = randomUUID();
    expect(code([await put(page, { kind: 'picture', title: 'Nothing chosen' })])).toEqual(['conflict']);
    // Somebody else's unsent picture is nobody's business.
    expect(code([await put(page, { kind: 'picture', title: 'Not mine', fileId: await upload(orange, leo) })])).toEqual(['conflict']);
    const { body } = await put(page, { kind: 'picture', title: 'Moodboard', fileId: await upload(orange) }, item);
    const first = body.items[0]!.image!;
    expect(first).toMatchObject({ width: 400, height: 300 });
    const nora = await enter(page);
    const other = await enter(await open());
    const seen = await nora.browser.get(`${nora.url}/pictures/${first.id}`);
    expect([seen.status, seen.headers['cache-control'], seen.headers['content-type']]).toEqual([200, 'no-store', 'image/png']);
    const stranger = await studio.add('Tom');
    expect(code([await other.browser.get(`${other.url}/pictures/${first.id}`), await server.browser().get(`${nora.url}/pictures/${first.id}`), await look(leo, first.id), await look(stranger, first.id)])).toEqual(['not_found', 'unauthenticated', 200, 'not_found']);

    const changed = (await put(page, { kind: 'picture', title: 'Moodboard 2', fileId: await upload(blue) }, item)).body.items[0]!;
    expect(changed.title).toBe('Moodboard 2');
    expect((await put(page, { kind: 'picture', title: 'Moodboard 3' }, item)).body.items[0]!.image!.id).toBe(changed.image!.id);
    expect(code([await look(maya, first.id)])).toEqual(['not_found']);
    await maya.del(`${studio.url}/clients/${page.id}/items/${item}`);
    await owner().query('DELETE FROM files');
    expect((await owner().query('SELECT 1 FROM client_assets WHERE project_id = $1', [page.id])).rowCount).toBe(0);
    const { counted, rows } = await space();
    expect(counted).toBe(rows);
    expect(await orphans()).toBe(0);
  });

  it('takes pictures from the client: cleaned, counted, told in the channel and gone when the team says so', async () => {
    const page = await open();
    const nora = await enter(page);
    const id = randomUUID();
    const sent = await nora.send(orange, id);
    expect(sent.status).toBe(201);
    expect(sent.body.page!.items).toMatchObject([{ id, kind: 'picture', title: 'shop window.png', by: nora.email, fromTeam: false, image: { width: 400 } }]);
    expect((await nora.send(orange, id)).body.page!.items).toHaveLength(1);
    const { messages } = (await leo.get<MessagePage>(`${studio.url}/rooms/${room}/messages`)).body;
    expect(messages.filter(({ kind }: Message) => kind === 'system').map(({ body }) => body)).toContainEqual(expect.stringMatching(/added a picture to their page: “shop window.png”$/));
    expect((await look(leo, (await maya.get<ClientPage>(`${studio.url}/clients/${page.id}`)).body.items[0]!.image!.id)).status).toBe(200);

    expect(code([
      await nora.send(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
      await nora.send(orange, randomUUID(), { 'content-type': 'image/svg+xml' }),
      await nora.send(orange, randomUUID(), { origin: 'https://evil.example' }),
      await server.browser().request('POST', `${nora.url}/pictures/${randomUUID()}`, orange, { 'content-type': 'image/png' }),
    ])).toEqual(['unsupported_media', 'unsupported_media', 'origin_rejected', 'unauthenticated']);
    expect((await nora.read())!.items).toHaveLength(1);
    // Nothing is left of the ones that failed.
    expect((await owner().query('SELECT 1 FROM client_assets WHERE project_id = $1 AND NOT ready', [page.id])).rowCount).toBe(0);

    expect((await maya.del(`${studio.url}/clients/${page.id}/items/${id}`)).status).toBe(200);
    expect((await nora.read())!.items).toEqual([]);
    expect(code([await nora.browser.get(`${nora.url}/pictures/${id}`)])).toEqual(['not_found']);
    await maya.patch(`${studio.url}/clients/${page.id}`, { open: false });
    expect(code([await nora.send(blue)])).toEqual(['not_found']);
    const { counted, rows } = await space();
    expect(counted).toBe(rows);
    expect(await orphans()).toBe(0);
  });

  it('stops at the space of the team', async () => {
    const page = await open();
    const nora = await enter(page);
    const limit = (await owner().query<{ storage_limit: string }>('SELECT storage_limit FROM entitlements WHERE workspace_id = $1', [studio.id])).rows[0]!.storage_limit;
    await owner().query('UPDATE entitlements SET storage_limit = (SELECT storage_bytes + reserved_bytes + 10 FROM usage u WHERE u.workspace_id = entitlements.workspace_id) WHERE workspace_id = $1', [studio.id]);
    expect(code([await nora.send(orange)])).toEqual(['storage_limit']);
    await owner().query('UPDATE entitlements SET storage_limit = $2 WHERE workspace_id = $1', [studio.id, limit]);
    expect((await nora.send(orange)).status).toBe(201);
  });

  it('carries the logo and the colour of the team, chosen by owners and admins', async () => {
    const at = `${studio.url}/client-brand`;
    const page = await open();
    const nora = await enter(page);
    expect((await maya.get(at)).body).toEqual({ tint: null, logo: null });
    expect(await nora.read()).toMatchObject({ tint: null, logo: false });
    expect(code([await maya.put(at, { tint: '#123456' }), await studio.owner.put(at, { tint: '#ffee00' }), await studio.owner.put(at, { tint: 'red' }), await nora.browser.get(`${nora.url}/logo`)])).toEqual(['forbidden', 'validation_failed', 'validation_failed', 'not_found']);
    const file = (await studio.owner.upload(`${studio.url}/rooms/${studio.generalId}/files`, blue)).body.id;
    const { logo } = (await studio.owner.put<ClientBrand>(at, { tint: '#0A5C4A', logo: file })).body;
    expect(await nora.read()).toMatchObject({ tint: '#0a5c4a', logo: true });
    expect(code([await nora.browser.get(`${nora.url}/logo`), await server.browser().get(`${nora.url}/logo`), await look(leo, logo!)])).toEqual([200, 'unauthenticated', 200]);
    const elsewhere = await createWorkspace(server);
    expect(code([await elsewhere.owner.get(`${elsewhere.url}/client-pictures/${logo}`)])).toEqual(['not_found']);
    // The colour changes without the logo, and the logo goes without the colour.
    expect((await studio.owner.put(at, { tint: '#123456' })).body).toEqual({ tint: '#123456', logo });
    expect((await studio.owner.put(at, { tint: '#123456', logo: 'none' })).body).toEqual({ tint: '#123456', logo: null });
    expect(await nora.read()).toMatchObject({ tint: '#123456', logo: false });
    await owner().query('DELETE FROM files');
    expect(await orphans()).toBe(0);
  });

  it('goes with the workspace, down to the last byte', async () => {
    const place = await createWorkspace(server);
    const made = (await place.owner.post<ClientPage>(`${place.url}/clients`, { client: 'Sola Drinks', roomId: place.generalId })).body;
    const file = async () => (await place.owner.upload(`${place.url}/rooms/${place.generalId}/files`, blue)).body.id;
    expect(code([
      await place.owner.put(`${place.url}/clients/${made.id}/items/${randomUUID()}`, { kind: 'picture', title: 'Moodboard', fileId: await file() }),
      await place.owner.put(`${place.url}/client-brand`, { tint: null, logo: await file() }),
    ])).toEqual([200, 200]);
    await owner().query('INSERT INTO deletions (workspace_id, purge_after) VALUES ($1, now())', [place.id]);
    await owner().query('SELECT authz.purge_workspace($1)', [place.id]);
    expect((await owner().query('SELECT 1 FROM client_assets WHERE workspace_id = $1', [place.id])).rowCount).toBe(0);
    expect(await orphans()).toBe(0);
  });

  it('keeps the client’s login away from the tables', async () => {
    const portal = server.db.pool('review_portal', 1);
    for (const table of ['client_assets', 'client_brands']) await expect(portal.query(`SELECT * FROM ${table}`)).rejects.toThrow(/permission denied/);
  });
});
