import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { MessagePage, PublicReview, Receipt, ThreadPage } from '@threadbuz/contracts';
import { createPool } from '@threadbuz/db';
import { getMigrations } from 'better-auth/db/migration';
import { asking, Client, desk, forgetCounters, linkIn, mailbox, orange, runOut } from './review-support.ts';
import { createWorkspace, startServer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
let studio: Workspace;
let team: ReturnType<typeof desk>;
let boss: Browser;
let room: string;
const owner = () => server.db.pool('migrator', 2);
const portal = () => server.db.pool('review_portal', 1);
const outcome = (answers: { status: number; code: string | undefined }[]) => answers.map(({ status, code }) => code ?? status);
const elsewhere = () => Buffer.from(randomUUID() + randomUUID()).toString('base64url').slice(0, 43);
/** Everything in the database a request could have changed. */
const picture = async () =>
  JSON.stringify((await owner().query(`SELECT (SELECT count(*) FROM decisions) AS decisions, (SELECT array_agg(state || revision ORDER BY id) FROM review_versions) AS states, (SELECT count(*) FROM outbox_jobs) AS jobs,
    (SELECT count(*) FROM room_events) AS events, (SELECT count(*) FROM review_auth."session") AS sessions, (SELECT count(*) FROM review_auth."verification") AS codes, (SELECT count(*) FROM audit_events) AS audits`)).rows[0]);

beforeAll(async () => {
  server = await startServer({ LOG_LEVEL: 'debug' });
});
afterAll(() => server.close());
// A workspace for each test, so one person's limit is never in the way of the next.
beforeEach(async () => {
  await forgetCounters(server);
  studio = await createWorkspace(server, 'Northstar Studio');
  team = desk(server, studio);
  boss = studio.owner;
  room = await studio.createRoom(boss, 'launch', 'private');
});

describe('the whole way', () => {
  it('leads through a change request to an approval of exactly the second version', async () => {
    const { messageId, file } = await team.pictureMessage(boss, room);
    const { deliverable, client } = await team.ask(boss, room, { messageId, image: { fileId: file.id } });
    const first = await client.open();
    expect(first).toEqual({
      state: 'pending', email: client.email, newer: false,
      review: {
        version: deliverable.versions[0]!.id, ordinal: 1, workspace: 'Northstar Studio', title: 'Sola citrus launch', caption: 'A little sunshine in every sip. Sola is almost here.',
        image: { mime: 'image/png', bytes: file.bytes, width: 600, height: 400 }, sentAt: expect.any(String), expiresAt: expect.any(String), sha256: expect.stringMatching(/^[0-9a-f]{64}$/), decision: null,
      },
    });
    const shown = await client.picture();
    expect(shown.bytes.equals((await boss.get(`${studio.url}/versions/${deliverable.versions[0]!.id}/asset`)).bytes)).toBe(true);
    expect(shown.headers).toMatchObject({ 'content-type': 'image/png', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff', 'content-disposition': expect.stringMatching(/^inline; filename="Sola citrus launch v1\.png"/) });

    // Nothing is decided by looking, and a change request needs a reason.
    expect((await client.decide(first, 'changes_requested', '  ')).code).toBe('validation_failed');
    const sentBack = await client.decide(first, 'changes_requested', 'Please mention Friday in the caption.');
    expect(sentBack.body).toMatchObject({ state: 'changes_requested', review: { decision: { feedback: 'Please mention Friday in the caption.', decidedAt: expect.any(String) } } });
    // The team hears about it by mail, and reads the words in the app.
    const { mail } = await server.mailTo(boss.email, /^Changes requested/);
    expect(mail.text).toContain(`/w/${studio.id}/reviews/${deliverable.id}`);
    expect(mail.text + mail.html).not.toMatch(/Friday/);

    const second = (await team.save(boss, (await team.next(boss, deliverable.id)).body, { caption: 'A little sunshine in every sip. Sola arrives Friday.' })).body;
    // Preparing it changes nothing for the client. Sending it does.
    expect((await client.read()).body).toMatchObject({ state: 'changes_requested', newer: false });
    const { client: again } = await team.deliver(boss, second);
    expect((await client.read()).body).toMatchObject({ state: 'changes_requested', newer: true });
    const view = await again.open();
    expect(view).toMatchObject({ state: 'pending', review: { ordinal: 2, caption: 'A little sunshine in every sip. Sola arrives Friday.' } });
    expect(view.review!.sha256).not.toBe(first.review!.sha256);
    expect((await again.decide(view, 'approved')).body).toMatchObject({ state: 'approved', review: { decision: { feedback: '' } } });
    // It can be read again through the same link, and with a new code from another browser.
    expect((await again.read()).body.state).toBe('approved');
    const receipt = (await boss.get<Receipt>(`${studio.url}/versions/${second.versions[0]!.id}/receipt`)).body;
    expect(receipt).toMatchObject({ ordinal: 2, outcome: 'approved', reviewer: again.email, sha256: view.review!.sha256, image: { bytes: file.bytes, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } });
    const thread = (await boss.get<ThreadPage>(`${studio.url}/messages/${messageId}/thread`)).body;
    expect(thread.replies.map((reply) => reply.notice)).toMatchObject([{ ordinal: 1, outcome: 'changes_requested' }, { ordinal: 2, outcome: 'approved' }]);
    expect((await owner().query(`SELECT actor_kind, detail FROM audit_events WHERE workspace_id = $1 AND action = 'review.decided' ORDER BY created_at`, [studio.id])).rows).toEqual([
      { actor_kind: 'reviewer', detail: { version: 1, outcome: 'changes_requested' } }, { actor_kind: 'reviewer', detail: { version: 2, outcome: 'approved' } },
    ]);
  });

  it('shows the client nothing of the conversation, wherever one looks', async () => {
    const secret = 'budget-is-41250';
    // In the text, the name of the picture, what the camera wrote into it, the topic, the name of the client and another message.
    const photo = await sharp(await orange()).withExif({ IFD0: { ImageDescription: secret, Artist: secret } }).png({ palette: false }).toBuffer();
    const file = (await boss.upload(`${studio.url}/rooms/${room}/files`, photo, { name: `${secret}.png` })).body;
    await boss.patch(`${studio.url}/rooms/${room}`, { topic: secret });
    await boss.patch(`${studio.url}/me`, { displayName: secret, title: secret });
    const messageId = await team.message(boss, room, `Margin: ${secret}`, { fileIds: [file.id] });
    await team.message(boss, room, secret, { rootId: messageId });
    const { deliverable, client } = await team.ask(boss, room, { messageId, image: { fileId: file.id }, client: secret });
    const seen: string[] = [];
    const look = async (what: Promise<{ body: unknown; bytes: Buffer; headers: object }>) => {
      const answer = await what;
      seen.push(JSON.stringify(answer.headers), answer.bytes.toString('latin1'));
      return answer;
    };
    await look(client.ask());
    await look(client.read());
    const { mail } = await server.mailTo(client.email, /^Your code/);
    const review = (await look(client.enter(/^\d{3} \d{3}$/m.exec(mail.text)![0]))).body as PublicReview;
    await look(client.picture());
    await look(client.decide(review, 'approved', 'Good.'));
    await look(client.read());
    await look(boss.get(`${studio.url}/versions/${deliverable.versions[0]!.id}/receipt`));
    await team.next(boss, deliverable.id);
    await look(client.read());
    const { mail: result } = await server.mailTo(boss.email, /^Approved/);
    const letters = server.sent.filter((letter) => letter.to === client.email);
    expect([seen.length, letters.map((letter) => letter.subject)]).toEqual([16, ['Northstar Studio asks for your decision: Sola citrus launch', 'Your code to open the review']]);
    for (const letter of letters) seen.push(letter.subject, letter.text, letter.html);
    // The room, the message, the request and the people are internal as well.
    for (const hidden of [secret, room, messageId, boss.userId, file.id, deliverable.id, deliverable.project.id]) expect(seen.filter((text) => text.includes(hidden)), hidden).toEqual([]);
    expect(result.subject + result.text + result.html).not.toContain(secret);
  });

  it('leaves no link, code, address or word of it in a log', async () => {
    const from = server.logs.length;
    const { deliverable, client } = await team.ask(boss, room, { title: 'Quiet title', caption: 'Quiet caption' });
    const code = await client.code();
    await client.enter('000000');
    const review = (await client.enter(code)).body;
    await client.picture();
    await client.decide(review, 'changes_requested', 'Quiet feedback');
    await client.browser.get(`/review/${client.locator}`);
    await client.browser.get(`/api/review/${client.locator}/unknown`);
    await team.withdraw(boss, deliverable.versions[0]!.id);
    await server.flush();
    const lines = server.logs.slice(from);
    expect(lines.length).toBeGreaterThan(10);
    for (const hidden of [client.locator, code, code.replace(' ', ''), client.email, boss.email, 'Quiet']) expect(lines.filter((line) => line.includes(hidden)), hidden).toEqual([]);
    expect(lines.some((line) => line.includes('/api/review/:locator/decision'))).toBe(true);
    // One line says that a real client decided for the first time. The next decision is not the first.
    const { client: next } = await team.ask(boss, room);
    await next.decide(await next.open(), 'approved');
    expect(server.logs.slice(from).filter((line) => line.includes('first_client_decision'))).toHaveLength(1);
  });
});

describe('a link', () => {
  it('tells nobody anything before its mailbox has proved itself', async () => {
    const { client } = await team.ask(boss, room);
    const nowhere = new Client(server, elsewhere(), 'nobody@client.example');
    for (const step of [(c: Client) => c.read(), (c: Client) => c.picture(), (c: Client) => c.ask(), (c: Client) => c.enter('123456'), (c: Client) => c.browser.post(`${c.url}/decision`, { key: randomUUID(), version: randomUUID(), outcome: 'approved' }), (c: Client) => c.ask()]) {
      const [real, none] = [await step(client), await step(nowhere)];
      const comparable = ({ status, body, headers }: typeof real) => [status, JSON.stringify(body).replace(/"requestId":"[^"]+"/, ''), Object.keys(headers).sort()];
      expect(comparable(real)).toEqual(comparable(none));
    }
    await server.flush();
    expect(server.sent.filter((mail) => mail.to === 'nobody@client.example')).toEqual([]);
    // What isn't shaped like a link is no address at all.
    expect((await server.browser().get('/api/review/short')).code).toBe('not_found');
  });

  it('changes nothing when a mail scanner or a preview opens it', async () => {
    const { client } = await team.ask(boss, room);
    await server.flush();
    const before = await picture();
    for (const path of [`/review/${client.locator}`, client.url, `${client.url}/asset`, `${client.url}/code`, `${client.url}/verify`, `${client.url}/decision`, `${client.url}/leave`]) await server.browser().get(path);
    await server.flush();
    expect(await picture()).toBe(before);
  });

  it('can’t be used from another site', async () => {
    const { client } = await team.ask(boss, room);
    const review = await client.open();
    const from = (origin: string | undefined, path: string, body: object) => client.browser.request('POST', `${client.url}${path}`, body, { origin });
    const decision = { key: randomUUID(), version: review.review!.version, outcome: 'approved' };
    expect(outcome([await from('https://evil.example', '/decision', decision), await from(undefined, '/decision', decision), await from('https://evil.example', '/code', {})])).toEqual(['origin_rejected', 'origin_rejected', 'origin_rejected']);
    expect((await client.read()).body.state).toBe('pending');
  });

  it('is worth nothing to somebody it was forwarded to', async () => {
    const { client } = await team.ask(boss, room);
    const stranger = new Client(server, client.locator, client.email);
    // They can ask for a code, which goes to the mailbox the request was sent to, and to no other.
    const asked = await stranger.browser.post(`${stranger.url}/code`, { email: 'stranger@evil.example' });
    expect(asked.body).toEqual({ ok: true });
    await server.mailTo(client.email, /^Your code/);
    expect(server.sent.filter((mail) => mail.to === 'stranger@evil.example')).toEqual([]);
    expect(outcome([await stranger.enter('000000'), await stranger.read(), await stranger.picture()])).toEqual(['code_invalid', 'unauthenticated', 'unauthenticated']);
  });

  it('that is no longer good says so to its own mailbox only, without the work', async () => {
    const cases: [string, RegExp, (id: string, version: string) => Promise<unknown>][] = [
      ['withdrawn', /withdrew it/, (_id, version) => team.withdraw(boss, version)],
      ['expired', /time to answer has run out/, (_id, version) => runOut(server, version)],
      ['superseded', /replaced by a newer version/, async (id) => team.deliver(boss, (await team.next(boss, id)).body)],
      ['renewed', /newer link/, async (_id, version) => (await forgetCounters(server), team.resend(boss, version))],
      ['unavailable', /isn’t available right now/, () => boss.patch(`${studio.url}/rooms/${room}`, { sharingEnabled: false })],
    ];
    for (const [state, words, end] of cases) {
      const { deliverable, client } = await team.ask(boss, room, { title: `Title ${state}` });
      const review = await client.open();
      const key = randomUUID();
      await end(deliverable.id, deliverable.versions[0]!.id);
      // Whoever was looking at it at that moment sees it end, and can't answer any more.
      const seen = await client.read();
      expect([state, seen.body.state, seen.body.review]).toEqual([state, state, null]);
      expect(outcome([await client.decide(review, 'approved', '', key), await client.picture()])).toEqual(['review_closed', 'not_found']);
      // Whoever comes later gets no code any more, but a letter that explains it.
      await forgetCounters(server);
      const later = new Client(server, client.locator, client.email);
      const codes = server.sent.filter((mail) => mail.to === client.email && mail.subject.startsWith('Your code')).length;
      expect(await later.letter(/closed/)).toMatch(words);
      expect(server.sent.filter((mail) => mail.to === client.email && mail.subject.startsWith('Your code'))).toHaveLength(codes);
      expect((await owner().query('SELECT FROM decisions WHERE deliverable_id = $1', [deliverable.id])).rowCount).toBe(0);
    }
  });

  it('works for its own request and no other', async () => {
    const email = mailbox();
    const one = await team.ask(boss, room, { reviewerEmail: email, title: 'One' });
    const two = await team.ask(boss, room, { reviewerEmail: email, title: 'Two' });
    const other = new Client(server, two.client.locator === one.client.locator ? await linkIn(server, email) : two.client.locator, email);
    const code = await one.client.code();
    // Same mailbox, same moment: a code still opens only the link it was asked for.
    expect((await other.enter(code)).code).toBe('code_invalid');
    const review = (await one.client.enter(code)).body;
    // Neither does the session, should a browser ever send it along.
    other.browser = one.client.browser;
    expect(outcome([await other.read(), await other.picture(), await other.decide(review, 'approved')])).toEqual(['unauthenticated', 'not_found', 'not_found']);
    // Nor can a decision name another version.
    expect((await one.client.decide({ ...review, review: { ...review.review!, version: two.deliverable.versions[0]!.id } }, 'approved')).code).toBe('review_closed');
    expect((await one.client.decide(review, 'approved')).body.review!.title).toBe('One');
    expect((await team.read(boss, two.deliverable.id)).body.versions[0]!.state).toBe('pending');
  });
});

describe('a code', () => {
  it('works once, for the browser that enters it', async () => {
    const { client } = await team.ask(boss, room);
    const code = await client.code();
    const [a, b] = [new Client(server, client.locator, client.email), new Client(server, client.locator, client.email)];
    const tries = await Promise.all([a.enter(code), b.enter(code), client.enter(code)]);
    expect(outcome(tries).sort()).toEqual([200, 'code_invalid', 'code_invalid']);
    const cookies = [tries.find((answer) => answer.status === 200)!.headers['set-cookie'] ?? []].flat().map(String);
    expect(cookies).toHaveLength(1);
    // A name of its own, out of reach for scripts and other sites, and only ever sent to this one link.
    expect(cookies[0]).toMatch(new RegExp(`^tbr\\.session_token=[^;]+; .*Path=/api/review/${client.locator}(;|$)`));
    for (const part of [/; HttpOnly(;|$)/i, /; SameSite=Strict(;|$)/i, /; Max-Age=1800(;|$)/i]) expect(cookies[0]).toMatch(part);
  });

  it('is gone after five wrong tries, and the next one works', async () => {
    const { client } = await team.ask(boss, room);
    const code = await client.code();
    const wrong = code === '000 000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt++) expect((await client.enter(wrong)).code).toBe('code_invalid');
    expect((await client.enter(code)).code).toBe('code_invalid');
    await forgetCounters(server);
    expect((await client.open()).state).toBe('pending');
  });

  it('can’t be found by asking for one after the other', async () => {
    const { client } = await team.ask(boss, room);
    await client.code();
    const answers = [];
    for (let attempt = 0; attempt < 21; attempt++) answers.push(await client.enter('000000'));
    expect(outcome(answers.slice(-2))).toEqual(['code_invalid', 'rate_limited']);
  });

  it('is replaced by the next one, a minute later at the earliest', async () => {
    const { client } = await team.ask(boss, room);
    const first = await client.code();
    const soon = await client.ask();
    expect([soon.code, Number(soon.headers['retry-after'])]).toEqual(['rate_limited', expect.any(Number)]);
    expect(Number(soon.headers['retry-after'])).toBeGreaterThan(50);
    await forgetCounters(server);
    const second = await client.code();
    if (first !== second) expect((await client.enter(first)).code).toBe('code_invalid');
    expect((await client.enter(second)).status).toBe(200);
  });

  it('runs out after ten minutes, and a session after half an hour', async () => {
    const { client } = await team.ask(boss, room);
    const code = await client.code();
    const { rows } = await owner().query<{ seconds: number; value: string }>(`SELECT extract(epoch FROM "expiresAt" - now())::int AS seconds, value FROM review_auth."verification" ORDER BY "createdAt" DESC LIMIT 1`);
    expect(rows[0]!.seconds).toBeGreaterThan(590);
    expect(rows[0]!.seconds).toBeLessThanOrEqual(600);
    // What is stored doesn't tell the code.
    expect(rows[0]!.value).not.toContain(code.replace(' ', ''));
    await owner().query(`UPDATE review_auth."verification" SET "expiresAt" = now() - interval '1 second'`);
    expect((await client.enter(code)).code).toBe('code_invalid');

    await forgetCounters(server);
    const review = await client.open();
    await owner().query(`UPDATE review_auth."session" SET "expiresAt" = now() - interval '1 second'`);
    expect(outcome([await client.read(), await client.picture(), await client.decide(review, 'approved')])).toEqual(['unauthenticated', 'unauthenticated', 'unauthenticated']);
  });

  it('isn’t mailed any more once it would arrive too late', async () => {
    const { client } = await team.ask(boss, room);
    await client.ask();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await owner().query(`UPDATE outbox_jobs SET created_at = now() - interval '10 minutes' WHERE kind = 'review.code'`);
    const before = server.sent.length;
    await server.flush();
    expect(server.sent).toHaveLength(before);
  });

  it('never fills a mailbox, whichever and however many links lead to it', async () => {
    const email = mailbox();
    const clients = [];
    for (let number = 0; number < 7; number++) clients.push((await team.ask(boss, room, { reviewerEmail: email, title: `Request ${number}` })).client);
    const locators = new Set(server.sent.filter((mail) => mail.to === email).map((mail) => /\/review\/([\w-]{43})/.exec(mail.text)![1]!));
    expect(locators.size).toBe(7);
    // The answer is the same each time, whether a letter goes out or not.
    for (const locator of locators) expect((await new Client(server, locator, email).ask()).body).toEqual({ ok: true });
    await server.flush();
    expect(server.sent.filter((mail) => mail.to === email && mail.subject.startsWith('Your code'))).toHaveLength(5);
  });

  it('reaches everybody in an office that shares one address', async () => {
    const people = [];
    for (let number = 0; number < 25; number++) people.push((await team.ask(boss, room)).client);
    for (const person of people) person.browser.ip = '198.51.100.7';
    const answers = await Promise.all(people.map((person) => person.open()));
    expect(answers.map((answer) => answer.state)).toEqual(Array(25).fill('pending'));
  });
});

describe('a decision', () => {
  it('is made once, whoever clicks how often', async () => {
    const { deliverable, client } = await team.ask(boss, room);
    const review = await client.open();
    const key = randomUUID();
    const same = await Promise.all([1, 2, 3, 4].map(() => client.decide(review, 'approved', 'Lovely.', key)));
    expect(same.map((answer) => [answer.status, answer.body.state, answer.body.review!.decision!.decidedAt])).toEqual(Array(4).fill([200, 'approved', same[0]!.body.review!.decision!.decidedAt]));
    // Another click is another decision, and there is only one.
    expect(outcome([await client.decide(review, 'approved', 'Lovely.'), await client.decide(review, 'changes_requested', 'Wait!'), await client.decide(review, 'changes_requested', 'Wait!', key)])).toEqual(['review_closed', 'review_closed', 'review_closed']);
    await server.flush();
    expect(server.sent.filter((mail) => mail.to === boss.email && mail.subject.startsWith('Approved'))).toHaveLength(1);
    expect((await boss.get<MessagePage>(`${studio.url}/rooms/${room}/messages`)).body.messages.at(-1)).toMatchObject({ replyCount: 1, reviews: [{ deliverableId: deliverable.id, state: 'approved' }] });
  });

  it('has one winner when two contradict each other at the same moment', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, async () => {
      const { deliverable, client } = await team.ask(boss, room);
      const review = await client.open();
      const answers = await Promise.all([client.decide(review, 'approved'), client.decide(review, 'changes_requested', 'Not yet.')]);
      return { answers, deliverable: (await team.read(boss, deliverable.id)).body, seen: (await client.read()).body };
    }));
    for (const { answers, deliverable, seen } of results) {
      expect(outcome(answers).sort()).toEqual([200, 'review_closed']);
      const winner = answers.find((answer) => answer.status === 200)!.body.state;
      expect([deliverable.versions[0]!.state, deliverable.versions[0]!.decision!.outcome, seen.state]).toEqual([winner, winner, winner]);
    }
  });

  it('and withdrawing or replacing the version at the same moment don’t both happen', async () => {
    for (const rival of ['withdraw', 'send', 'withdraw', 'send']) {
      const { deliverable, client } = await team.ask(boss, room);
      const review = await client.open();
      const next = rival === 'send' ? (await team.next(boss, deliverable.id)).body : null;
      const [decided, other] = await Promise.all([client.decide(review, 'approved'), next ? team.send(boss, next) : team.withdraw(boss, deliverable.versions[0]!.id)]);
      const versions = (await team.read(boss, deliverable.id)).body.versions;
      const first = versions.at(-1)!;
      if (decided.status === 200) {
        expect([first.state, first.decision?.outcome]).toEqual(['approved', 'approved']);
        // A newer version can follow an approval. Something that was decided can't be withdrawn any more.
        expect(other.code ?? other.status).toBe(rival === 'send' ? 200 : 'review_closed');
      } else {
        expect([decided.code, first.state, first.decision]).toEqual(['review_closed', rival === 'send' ? 'superseded' : 'withdrawn', null]);
        expect(other.status).toBe(200);
      }
    }
  });

  it('counts for the version on screen, not for the one that came after', async () => {
    const { deliverable, client } = await team.ask(boss, room);
    const old = await client.open();
    const { client: newer } = await team.deliver(boss, (await team.next(boss, deliverable.id)).body);
    // Still open in a tab, about to approve what was replaced a moment ago.
    expect((await client.decide(old, 'approved')).code).toBe('review_closed');
    expect((await client.read()).body).toMatchObject({ state: 'superseded', review: null, newer: true });
    expect((await team.read(boss, deliverable.id)).body.versions.map(({ state }) => state)).toEqual(['pending', 'superseded']);
    expect((await newer.decide(await newer.open(), 'approved')).body.review!.ordinal).toBe(2);
  });

  it('can’t be made with a stray answer: no version, no outcome, too much text', async () => {
    const { client } = await team.ask(boss, room);
    const review = await client.open();
    const post = (body: object) => client.browser.post(`${client.url}/decision`, body);
    const right = { key: randomUUID(), version: review.review!.version, outcome: 'approved' };
    expect(outcome([await post({}), await post({ ...right, version: undefined }), await post({ ...right, outcome: 'pending' }), await post({ ...right, key: 'x' }), await post({ ...right, feedback: 'x'.repeat(2001) })])).toEqual(Array(5).fill('validation_failed'));
    expect((await client.read()).body.state).toBe('pending');
  });
});

describe('a reminder', () => {
  const makeDue = () => owner().query(`UPDATE outbox_jobs SET run_at = now() WHERE kind = 'review.reminder' AND state = 'queued'`);
  const reminders = (email: string) => server.sent.filter((mail) => mail.to === email && /^Still waiting/.test(mail.subject));

  it('goes out once, two days later, to a client who hasn’t answered', async () => {
    const { deliverable, client } = await team.ask(boss, room);
    const { rows } = await owner().query<{ hours: number }>(`SELECT round(extract(epoch FROM run_at - now()) / 3600)::int AS hours FROM outbox_jobs WHERE kind = 'review.reminder' AND workspace_id = $1`, [studio.id]);
    expect(rows).toEqual([{ hours: 48 }]);
    await makeDue();
    await server.flush();
    expect(reminders(client.email)).toHaveLength(1);
    expect(await linkIn(server, client.email, /^Still waiting/)).toBe(client.locator);
    expect((await team.read(boss, deliverable.id)).body.versions[0]!.remindedAt).toEqual(expect.any(String));
    // A new link for the same version doesn't bring another one.
    await forgetCounters(server);
    await team.resend(boss, deliverable.versions[0]!.id);
    await makeDue();
    await server.flush();
    expect(reminders(client.email)).toHaveLength(1);
  });

  it('is dropped when there is nothing left to decide', async () => {
    const decided = await team.ask(boss, room);
    await decided.client.decide(await decided.client.open(), 'approved');
    const withdrawn = await team.ask(boss, room);
    await team.withdraw(boss, withdrawn.deliverable.versions[0]!.id);
    const expired = await team.ask(boss, room);
    await runOut(server, expired.deliverable.versions[0]!.id);
    const replaced = await team.ask(boss, room);
    await team.deliver(boss, (await team.next(boss, replaced.deliverable.id)).body);
    // Everything but the reminder of the version that replaced another one.
    await owner().query(`UPDATE outbox_jobs SET run_at = now() WHERE kind = 'review.reminder' AND state = 'queued' AND data->>'grantId' NOT IN (SELECT g.id::text FROM review_grants g JOIN review_versions v ON v.id = g.version_id WHERE v.ordinal = 2)`);
    await server.flush();
    for (const { client } of [decided, withdrawn, expired, replaced]) expect(reminders(client.email)).toEqual([]);
  });

  it('can be turned off', async () => {
    const own = await startServer({ REVIEW_REMINDER_HOURS: '0', REVIEW_DAYS: '3' });
    try {
      const other = await createWorkspace(own, 'Calm');
      const theirs = desk(own, other);
      const { deliverable } = await theirs.ask(other.owner, other.generalId);
      expect(Date.parse(deliverable.versions[0]!.expiresAt!) - Date.parse(deliverable.versions[0]!.sentAt!)).toBe(3 * 86_400_000);
      expect((await own.db.pool('migrator', 1).query(`SELECT FROM outbox_jobs WHERE kind = 'review.reminder'`)).rowCount).toBe(0);
    } finally {
      await own.close();
    }
  });
});

describe('the two sides', () => {
  it('don’t accept each other’s sessions', async () => {
    const { deliverable, client } = await team.ask(boss, room);
    await client.open();
    const guest = client.browser;
    const version = deliverable.versions[0]!.id;
    for (const path of ['/api/v1/me', '/api/v1/sessions', `${studio.url}/bootstrap`, `${studio.url}/rooms`, `${studio.url}/rooms/${room}/messages`, `${studio.url}/reviews`, `${studio.url}/deliverables/${deliverable.id}`, `${studio.url}/versions/${version}/asset`, `${studio.url}/versions/${version}/receipt`]) {
      expect([path, (await guest.get(path)).status]).toEqual([path, path.includes('sessions') ? expect.any(Number) : 401]);
    }
    expect((await guest.get<{ signedIn: boolean }>('/api/v1/session')).body.signedIn).toBe(false);
    expect((await guest.post(`${studio.url}/versions/${version}/withdraw`)).code).toBe('unauthenticated');
    // Renaming one cookie to the other doesn't help either, in both directions.
    const value = [...guest.cookies.values()][0]!;
    guest.cookies.set('tb.session_token', value);
    expect((await guest.get('/api/v1/me')).code).toBe('unauthenticated');
    boss.cookies.set('tbr.session_token', boss.cookies.get('tb.session_token')!);
    expect((await boss.get(client.url)).code).toBe('unauthenticated');
  });

  it('keep the library’s own addresses shut', async () => {
    const { client } = await team.ask(boss, room);
    for (const base of ['/api/review', '/api/auth', `/api/review/${client.locator}`]) {
      for (const path of ['/email-otp/send-verification-otp', '/sign-in/email-otp', '/sign-up/email', '/sign-in/email', '/get-session', '/list-sessions', '/email-otp/create-verification-otp', '/ok']) {
        const answers = [await server.browser().get(base + path), await server.browser().post(base + path, { email: client.email, otp: '000000', type: 'sign-in' })];
        expect([base + path, ...outcome(answers)]).toEqual([base + path, 'not_found', 'not_found']);
      }
    }
  });

  it('are apart in the database: the client’s login reaches a handful of functions and nothing else', async () => {
    // Everybody may read which migrations were applied: the server compares them before it says that it is ready.
    const { rows: tables } = await owner().query<{ name: string }>(`SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname IN ('public', 'auth') AND tablename <> 'schema_migrations'`);
    expect(tables.length).toBeGreaterThan(25);
    for (const { name } of tables) {
      for (const statement of [`SELECT FROM ${name}`, `DELETE FROM ${name}`]) await expect(portal().query(statement), statement).rejects.toMatchObject({ code: '42501' });
    }
    const { rows: functions } = await owner().query<{ name: string }>(`
      SELECT p.oid::regprocedure::text AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('authz', 'public', 'auth', 'portal') AND has_schema_privilege('review_portal', n.oid, 'USAGE') AND has_function_privilege('review_portal', p.oid, 'EXECUTE') AND n.nspname <> 'public' ORDER BY 1`);
    expect(functions.map(({ name }) => name.replace(/\(.*/, ''))).toEqual(['portal.admit', 'portal.client_page', 'portal.client_picture', 'portal.client_review', 'portal.client_upload', 'portal.client_upload_failed', 'portal.client_uploaded', 'portal.client_write', 'portal.decide', 'portal.find', 'portal.picture', 'portal.queue_letter', 'portal.take', 'portal.view']);
    // And the staff login reaches none of the client's sessions, codes or links.
    const app = server.db.pool('app', 1);
    for (const statement of ['SELECT FROM review_auth."session"', 'SELECT FROM review_auth."verification"', 'SELECT portal.find(\'\\x00\')', 'SELECT locator_digest FROM review_grants']) await expect(app.query(statement), statement).rejects.toMatchObject({ code: '42501' });
    const worker = server.db.pool('worker', 1);
    for (const statement of ['SELECT FROM review_auth."session"', 'SELECT FROM review_versions', 'SELECT FROM decisions']) await expect(worker.query(statement), statement).rejects.toMatchObject({ code: '42501' });
  });

  it('are built on the tables the installed library expects', async () => {
    const pool = createPool(server.db.urls.review_portal, { searchPath: 'review_auth', max: 1, dates: true });
    const { emailOTP } = await import('better-auth/plugins/email-otp');
    const plan = await getMigrations({ database: pool, advanced: { database: { generateId: 'uuid' } }, rateLimit: { enabled: false }, plugins: [emailOTP({ sendVerificationOTP: () => Promise.resolve() })] });
    expect([plan.toBeCreated.map((table) => table.table), plan.toBeAdded.map((table) => table.table)]).toEqual([[], []]);
    await pool.end();
  });

  it('forget a client’s sign-in when it is over', async () => {
    const { client } = await team.ask(boss, room);
    await client.open();
    const copy = new Map(client.browser.cookies);
    expect((await client.browser.post(`${client.url}/leave`)).body).toEqual({ ok: true });
    expect([client.browser.cookies.size, (await client.read()).code]).toEqual([0, 'unauthenticated']);
    // Whoever kept a copy of the cookie holds nothing: the session itself is gone.
    for (const [name, value] of copy) client.browser.cookies.set(name, value);
    expect([copy.size, (await client.read()).code]).toEqual([1, 'unauthenticated']);
    const { client: other } = await team.ask(boss, room);
    await other.open();
    await owner().query(`UPDATE review_auth."session" SET "expiresAt" = now() - interval '1 minute'; UPDATE review_auth."user" SET "createdAt" = now() - interval '2 days'`);
    await server.worker.pool.query(`SELECT authz.expire_reviews()`);
    expect((await owner().query('SELECT FROM review_auth."user" u WHERE u."createdAt" < now() - interval \'1 day\'')).rowCount).toBe(0);
    expect((await owner().query('SELECT FROM review_auth."session" WHERE "expiresAt" < now()')).rowCount).toBe(0);
  });

  it('go together when a workspace is removed', async () => {
    const { deliverable, client } = await team.ask(boss, room);
    await client.decide(await client.open(), 'approved');
    await team.next(boss, deliverable.id);
    await owner().query(`UPDATE workspaces SET status = 'deleting' WHERE id = $1`, [studio.id]);
    // Rooms first: what was said names its author, who can't go before it.
    for (const table of ['rooms', 'projects']) await owner().query(`DELETE FROM ${table} WHERE workspace_id = $1`, [studio.id]);
    expect((await owner().query('DELETE FROM workspaces WHERE id = $1', [studio.id])).rowCount).toBe(1);
    for (const table of ['deliverables', 'review_versions', 'review_grants', 'review_assets', 'decisions']) expect((await owner().query(`SELECT FROM ${table} WHERE workspace_id = $1`, [studio.id])).rowCount).toBe(0);
    // The link is like one that never existed, for a browser that was signed in too.
    expect((await client.read()).code).toBe('unauthenticated');
    await forgetCounters(server);
    const letters = () => server.sent.filter((mail) => mail.to === client.email).length;
    const before = letters();
    expect((await client.ask()).body).toEqual({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await server.flush();
    expect(letters()).toBe(before);
  });
});

it('takes a request only with the fields it knows', async () => {
  const messageId = await team.message(boss, room);
  const made = await team.create(boss, { ...asking(messageId, mailbox()), state: 'approved', expiresAt: '2099-01-01T00:00:00Z' });
  expect(made.body.versions[0]).toMatchObject({ state: 'draft', expiresAt: null });
});
