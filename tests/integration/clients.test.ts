import { randomUUID } from 'node:crypto';
import { drain } from '@threadbuz/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditPage, ClientPage, MessagePage, ProjectList, PublicClientPage, PublicReview, RoomList } from '@threadbuz/contracts';
import { asking, desk, forgetCounters, mailbox } from './review-support.ts';
import { createWorkspace, startServer, type Answer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
let studio: Workspace;
let team: ReturnType<typeof desk>;
let maya: Browser;
let leo: Browser;
let room: string;
let people = 0;
const code = (answers: Answer<unknown>[]) => answers.map((answer) => answer.code ?? answer.status);

beforeAll(async () => {
  server = await startServer();
  studio = await createWorkspace(server);
  team = desk(server, studio);
  leo = await studio.add('Leo');
});
afterAll(() => server.close());
beforeEach(async () => {
  await forgetCounters(server);
  maya = await studio.add(`Maya ${(people += 1)}`);
  await studio.owner.patch(`${studio.url}/members/${maya.userId}`, { canShare: true });
  room = await studio.createRoom(maya, `sola-${randomUUID().slice(0, 6)}`, 'private', [leo.userId]);
});

const open = async (client = `Sola ${randomUUID().slice(0, 6)}`, who = maya) => (await who.post<ClientPage>(`${studio.url}/clients`, { client, roomId: room })).body;
const put = (page: ClientPage, input: object, item: string = randomUUID(), who = maya) => who.put<ClientPage>(`${studio.url}/clients/${page.id}/items/${item}`, input);
const invite = (page: ClientPage, email: string, who = maya) => who.post<ClientPage>(`${studio.url}/clients/${page.id}/people`, { email });

/** Somebody at the client: a mailbox, a link and a browser. */
class Nora {
  readonly email: string;
  readonly url: string;
  readonly locator: string;
  browser: Browser;
  constructor(email: string, locator: string) {
    this.email = email;
    this.locator = locator;
    this.url = `/api/client/${locator}`;
    this.browser = server.browser();
  }
  static async at(page: ClientPage, email = mailbox()): Promise<Nora> {
    expect((await invite(page, email)).status).toBe(201);
    const { mail } = await server.mailTo(email, /opened a page for you/);
    return new Nora(email, /\/client\/([A-Za-z0-9_-]{43})\b/.exec(mail.text)![1]!);
  }
  codes = () => server.sent.filter((mail) => mail.to === this.email && mail.subject === 'Your code to open your page');
  async code(): Promise<string> {
    const before = this.codes().length;
    expect((await this.browser.post(`${this.url}/code`)).status).toBe(200);
    for (const deadline = Date.now() + 5000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 15))) {
      await drain(server.worker);
      if (this.codes().length > before) return /^(\d{3} \d{3})$/m.exec(this.codes().at(-1)!.text)![1]!;
    }
    throw new Error('No code arrived.');
  }
  enter = async () => this.browser.post<PublicClientPage>(`${this.url}/verify`, { code: await this.code() });
  read = () => this.browser.get<PublicClientPage>(this.url);
  say = (text: string, id: string = randomUUID()) => this.browser.post<PublicClientPage>(`${this.url}/messages`, { id, text });
  answer = (id: string, text: string) => this.browser.post<PublicClientPage>(`${this.url}/questions/${id}`, { text });
}

describe('a client’s page', () => {
  it('shows what the team put there, and brings answers and messages to one channel', async () => {
    const page = await open('Sola Drinks');
    expect(page).toMatchObject({ label: 'Sola Drinks', roomId: room, open: true, archived: false, people: [], items: [], welcome: '' });
    await maya.patch(`${studio.url}/clients/${page.id}`, { welcome: 'Good to have you here.' });
    const question = randomUUID();
    const step = randomUUID();
    expect(code([
      await put(page, { kind: 'news', title: 'The shoot is booked', body: 'Tuesday at nine.' }),
      await put(page, { kind: 'step', title: 'Choose the music', dueOn: '2027-01-15' }, step),
      await put(page, { kind: 'link', title: 'Brand folder', url: 'https://files.example/sola' }),
      await put(page, { kind: 'question', title: 'Which colours are off limits?' }, question),
      await put(page, { kind: 'message', body: 'Welcome, Nora!' }),
    ])).toEqual([200, 200, 200, 200, 200]);
    await maya.patch(`${studio.url}/clients/${page.id}/items/${step}`, { done: true });

    const nora = await Nora.at(page);
    const seen = (await nora.enter()).body;
    expect(seen).toMatchObject({ email: nora.email, page: { workspace: 'Studio', client: 'Sola Drinks', welcome: 'Good to have you here.', reviews: [] } });
    expect(seen.page!.items.map(({ kind, title, done, url }) => [kind, title, done, url])).toEqual([
      ['news', 'The shoot is booked', false, null], ['step', 'Choose the music', true, null], ['link', 'Brand folder', false, 'https://files.example/sola'], ['question', 'Which colours are off limits?', false, null], ['message', '', false, null],
    ]);

    const message = randomUUID();
    expect(code([await nora.answer(question, 'Neon green.'), await nora.answer(question, 'Neon green.'), await nora.answer(question, 'None.'), await nora.say('Can we move it to ten?', message), await nora.say('Can we move it to ten?', message)])).toEqual([200, 200, 'conflict', 200, 200]);
    // One line for each, marked as unread for everyone, also for whoever set the page up.
    const { messages } = (await leo.get<MessagePage>(`${studio.url}/rooms/${room}/messages`)).body;
    expect(messages.filter(({ kind }) => kind === 'system').map(({ body }) => body)).toEqual(['Sola Drinks answered “Which colours are off limits?”: Neon green.', 'Sola Drinks wrote on their page: Can we move it to ten?']);
    for (const who of [maya, leo]) expect((await who.get<RoomList>(`${studio.url}/rooms`)).body.rooms.find(({ id }) => id === room)).toMatchObject({ unread: 2 });
    // They can't be changed in the name of the person whose row it is.
    expect((await maya.patch(`${studio.url}/messages/${messages.at(-1)!.id}`, { body: 'Eleven, please.', revision: 1 })).status).toBeGreaterThanOrEqual(400);
    const now = (await maya.get<ClientPage>(`${studio.url}/clients/${page.id}`)).body;
    expect(now.items.find(({ id }) => id === question)).toMatchObject({ answer: 'Neon green.', by: nora.email });
    expect(now.people).toMatchObject([{ email: nora.email, seenAt: expect.any(String) }]);

    // Whoever looks after the page gets one letter, which doesn't say what was written.
    await server.flush();
    const letters = server.sent.filter((mail) => mail.to === maya.email && /Sola Drinks.? wrote to you/.test(mail.subject));
    expect(letters).toHaveLength(1);
    expect(JSON.stringify(letters)).not.toMatch(/Neon|ten\?/);
    const log = JSON.stringify((await studio.owner.get<AuditPage>(`${studio.url}/audit`)).body);
    expect(log).toContain('client.answered');
    expect(log).not.toMatch(/Neon|ten\?|client\.example/);
    expect(JSON.stringify(server.logs)).not.toContain(nora.locator);
  });

  it('opens with the mailbox and never with the link alone', async () => {
    const page = await open();
    const nora = await Nora.at(page);
    const stranger = server.browser();
    const nowhere = `/api/client/${'x'.repeat(43)}`;
    expect(code([await stranger.get(nora.url), await stranger.get(nowhere), await stranger.post(`${nora.url}/messages`, { id: randomUUID(), text: 'Hi' }), await stranger.post(`${nora.url}/verify`, { code: '000000' }), await stranger.post(`${nowhere}/verify`, { code: '000000' })]))
      .toEqual(['unauthenticated', 'unauthenticated', 'unauthenticated', 'code_invalid', 'code_invalid']);
    expect((await stranger.post(`${nowhere}/code`)).body).toEqual((await stranger.post(`${nora.url}/code`)).body);
    // One browser that proved one mailbox gets nowhere else, whatever cookie it sends.
    await forgetCounters(server);
    await nora.enter();
    const other = await Nora.at(await open());
    nora.browser.cookies.set('spare', 'x');
    expect(code([await nora.browser.get(other.url), await nora.browser.get(`/api/review/${nora.locator}`), await nora.browser.get('/api/v1/session')])).toEqual(['unauthenticated', 'unauthenticated', expect.anything()]);
    await nora.browser.post(`${nora.url}/leave`);
    expect((await nora.read()).code).toBe('unauthenticated');
  });

  it('shows the reviews that went to this mailbox, and takes the decision there', async () => {
    const client = `Sola ${randomUUID().slice(0, 6)}`;
    const page = await open(client);
    const nora = await Nora.at(page);
    const paul = await Nora.at(page);
    const { deliverable } = await team.ask(maya, room, { client, reviewerEmail: nora.email, messageId: await team.message(maya, room, 'Internal: the budget is 40k.') });
    await team.ask(maya, room, { client, reviewerEmail: mailbox(), title: 'For somebody else' });
    await team.create(maya, asking(await team.message(maya, room), nora.email, { client, title: 'Only a draft' }));
    await forgetCounters(server);
    const { page: shown } = (await nora.enter()).body;
    expect(shown!.reviews).toMatchObject([{ title: 'Sola citrus launch', state: 'pending', ordinal: 1 }]);
    expect(JSON.stringify(shown)).not.toMatch(/budget|Internal/);
    expect((await paul.enter()).body.page!.reviews).toEqual([]);

    const { version } = shown!.reviews[0]!;
    const review = (await nora.browser.get<PublicReview>(`${nora.url}/reviews/${version}`)).body;
    expect(review).toMatchObject({ state: 'pending', email: nora.email });
    const decision = { key: randomUUID(), version, outcome: 'approved', feedback: '' };
    expect(code([await paul.browser.get(`${paul.url}/reviews/${version}`), await paul.browser.post(`${paul.url}/reviews/${version}/decision`, decision)])).toEqual(['not_found', 'not_found']);
    expect((await nora.browser.post(`${nora.url}/reviews/${version}/decision`, decision)).body).toMatchObject({ state: 'approved' });
    expect((await team.read(maya, deliverable.id)).body.versions[0]).toMatchObject({ state: 'approved', decision: { email: nora.email } });
    expect((await nora.read()).body.page!.reviews).toMatchObject([{ state: 'approved' }]);
  });

  it('closes at once: for one mailbox, for everybody, with the channel’s sharing and with the archive', async () => {
    const page = await open();
    const [nora, paul] = [await Nora.at(page), await Nora.at(page)];
    await nora.enter();
    await paul.enter();
    const shown = async () => [(await nora.read()).body.page !== null, (await paul.read()).body.page !== null];
    expect(await shown()).toEqual([true, true]);
    const { people: listed } = (await maya.get<ClientPage>(`${studio.url}/clients/${page.id}`)).body;
    await maya.del(`${studio.url}/clients/${page.id}/people/${listed.find(({ email }) => email === paul.email)!.id}`);
    expect(await shown()).toEqual([true, false]);
    expect(code([await paul.say('Still here?')])).toEqual(['not_found']);

    await maya.patch(`${studio.url}/clients/${page.id}`, { open: false });
    expect(await shown()).toEqual([false, false]);
    // A closed page sends no code either, and doesn't say so.
    const sent = nora.codes().length;
    await forgetCounters(server);
    expect((await server.browser().post(`${nora.url}/code`)).status).toBe(200);
    await server.flush();
    expect(nora.codes()).toHaveLength(sent);
    await maya.patch(`${studio.url}/clients/${page.id}`, { open: true });
    expect(await shown()).toEqual([true, false]);

    await studio.owner.patch(`${studio.url}/projects/${page.id}`, { archived: true });
    expect(await shown()).toEqual([false, false]);
    await studio.owner.patch(`${studio.url}/projects/${page.id}`, { archived: false });
    expect((await maya.patch(`${studio.url}/rooms/${room}`, { sharingEnabled: false })).status).toBe(200);
    expect(await shown()).toEqual([false, false]);
    // Nothing new goes there, but somebody can still be taken off.
    const left = (await maya.get<ClientPage>(`${studio.url}/clients/${page.id}`)).body.people[0]!;
    expect(code([await put(page, { kind: 'news', title: 'Too late' }), await maya.del(`${studio.url}/clients/${page.id}/people/${left.id}`)])).toEqual(['sharing_disabled', 200]);
  });

  it('is there for whoever reads its channel, and is changed by those who may ask clients', async () => {
    const client = `Sola ${randomUUID().slice(0, 6)}`;
    const page = await open(client);
    const outsider = await studio.add('Ida');
    const elsewhere = await createWorkspace(server);
    const at = `${studio.url}/clients/${page.id}`;
    expect(code([await leo.get(at), await outsider.get(at), await studio.owner.get(at), await elsewhere.owner.get(`${elsewhere.url}/clients/${page.id}`)])).toEqual([200, 'not_found', 'not_found', 'not_found']);
    expect(code([await put(page, { kind: 'news', title: 'Hi' }, randomUUID(), leo), await invite(page, mailbox(), leo), await leo.patch(at, { open: false }), await invite(page, mailbox(), outsider), await studio.owner.post(`${at}/tell`)])).toEqual(['forbidden', 'forbidden', 'forbidden', 'not_found', 'not_found']);
    // One page for each client, and only in a channel that may share.
    const { roomId: direct } = (await maya.post<{ roomId: string }>(`${studio.url}/dms`, { userIds: [leo.userId] })).body;
    expect(direct).toBeTruthy();
    expect(code([await maya.post(`${studio.url}/clients`, { client: client.toUpperCase(), roomId: room }), await leo.post(`${studio.url}/clients`, { client: 'Other', roomId: room }), await maya.post(`${studio.url}/clients`, { client: 'Other', roomId: direct })])).toEqual(['conflict', 'forbidden', 'sharing_disabled']);
    expect((await maya.get<ProjectList>(`${studio.url}/projects`)).body.projects.find(({ id }) => id === page.id)).toMatchObject({ page: true, reviews: 0 });
    expect((await outsider.get<ProjectList>(`${studio.url}/projects`)).body.projects.find(({ id }) => id === page.id)).toMatchObject({ page: false });
  });

  it('keeps what the client wrote, and refuses addresses that aren’t safe', async () => {
    const page = await open();
    const nora = await Nora.at(page);
    await nora.enter();
    const [question, news, words] = [randomUUID(), randomUUID(), randomUUID()];
    await put(page, { kind: 'question', title: 'Who signs off?' }, question);
    await put(page, { kind: 'news', title: 'First' }, news);
    expect(code([await put(page, { kind: 'news', title: 'Second' }, news), await put(page, { kind: 'step', title: 'Second' }, news)])).toEqual([200, 'not_found']);
    await nora.answer(question, 'I do.');
    await nora.say('Thanks!', words);
    const at = `${studio.url}/clients/${page.id}/items`;
    expect(code([await maya.del(`${at}/${question}`), await maya.del(`${at}/${words}`), await put(page, { kind: 'question', title: 'Who pays?' }, question), await maya.del(`${at}/${news}`)])).toEqual(['conflict', 'conflict', 'conflict', 200]);
    for (const url of ['http://files.example', 'javascript:alert(1)', 'https:/', 'ftp://files.example']) expect((await put(page, { kind: 'link', title: 'Folder', url })).status).toBe(422);
    expect(code([await nora.answer(news, 'Gone'), await nora.say('  '), await nora.say('x'.repeat(2001))])).toEqual(['not_found', 'validation_failed', 'validation_failed']);
  });

  it('tells the client only when asked to, and not too often', async () => {
    const page = await open();
    expect((await maya.post(`${studio.url}/clients/${page.id}/tell`)).code).toBe('conflict');
    const nora = await Nora.at(page);
    await put(page, { kind: 'news', title: 'Look at this secret title' });
    await server.flush();
    const news = () => server.sent.filter((mail) => mail.to === nora.email && /something new/.test(mail.subject));
    expect(news()).toEqual([]);
    expect(code([await maya.post(`${studio.url}/clients/${page.id}/tell`), await maya.post(`${studio.url}/clients/${page.id}/tell`)])).toEqual([200, 'rate_limited']);
    await server.flush();
    expect(news()).toHaveLength(1);
    // The same link as before, and nothing of what is on the page.
    expect(news()[0]!.text).toContain(`/client/${nora.locator}`);
    expect(JSON.stringify(news())).not.toContain('secret title');
    expect((await invite(page, nora.email)).code).toBe('conflict');
  });

  it('goes with the workspace', async () => {
    const place = await createWorkspace(server);
    const roomId = place.generalId;
    const made = (await place.owner.post<ClientPage>(`${place.url}/clients`, { client: 'Sola Drinks', roomId })).body;
    const email = mailbox();
    await place.owner.post(`${place.url}/clients/${made.id}/people`, { email });
    const { mail } = await server.mailTo(email, /opened a page/);
    const nora = new Nora(email, /\/client\/([A-Za-z0-9_-]{43})\b/.exec(mail.text)![1]!);
    await nora.enter();
    expect((await nora.say('Do you keep this?')).status).toBe(200);
    const owner = server.db.pool('migrator', 2);
    await owner.query('INSERT INTO deletions (workspace_id, purge_after) VALUES ($1, now())', [place.id]);
    await owner.query('SELECT authz.purge_workspace($1)', [place.id]);
    expect((await owner.query('SELECT 1 FROM client_people WHERE workspace_id = $1', [place.id])).rows).toEqual([]);
    expect((await nora.read()).code).toBe('unauthenticated');
  });

  it('keeps the client’s login away from every table', async () => {
    const portal = server.db.pool('review_portal', 1);
    for (const table of ['client_pages', 'client_people', 'client_items']) await expect(portal.query(`SELECT * FROM ${table}`)).rejects.toThrow(/permission denied/);
    await expect(server.db.pool('app', 1).query('SELECT sealed FROM client_people')).rejects.toThrow(/permission denied/);
  });
});
