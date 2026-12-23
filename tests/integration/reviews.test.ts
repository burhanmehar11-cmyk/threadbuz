import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Deliverable, EventPage, FileRef, Message, MessagePage, ProjectList, Receipt, ReviewPage, RoomList, ThreadPage } from '@threadbuz/contracts';
import { asking, clientOf, desk, forgetCounters, mailbox, orange, runOut } from './review-support.ts';
import { createWorkspace, startServer, Tab, until, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
let studio: Workspace;
let team: ReturnType<typeof desk>;
let maya: Browser;
let leo: Browser;
let room: string;
const owner = () => server.db.pool('migrator', 2);
const statuses = (answers: { status: number; code: string | undefined }[]) => answers.map(({ status, code }) => code ?? status);
const message = async (who: Browser, id: string, roomId = room) => (await who.get<MessagePage>(`${studio.url}/rooms/${roomId}/messages?around=${id}`)).body.messages.find((item) => item.id === id)!;
const usage = async (workspace = studio) => (await owner().query<{ stored: number }>('SELECT storage_bytes::float8 AS stored FROM usage WHERE workspace_id = $1', [workspace.id])).rows[0]!.stored;

beforeAll(async () => {
  server = await startServer();
  studio = await createWorkspace(server);
  team = desk(server, studio);
  leo = await studio.add('Leo');
});
afterAll(() => server.close());
/** Somebody else for each group, because one person can only do so much in a minute. */
let people = 0;
const freshMaya = async () => {
  maya = await studio.add(`Maya ${(people += 1)}`);
  expect((await studio.owner.patch(`${studio.url}/members/${maya.userId}`, { canShare: true })).status).toBe(200);
};
beforeEach(async () => {
  await forgetCounters(server);
  room = await studio.createRoom(maya, `sola-${randomUUID().slice(0, 6)}`, 'private', [leo.userId]);
});

describe('asking a client', () => {
  beforeAll(freshMaya);
  it('goes from a message through a draft to one mailbox, and shows where it stands on the message', async () => {
    const { messageId, file } = await team.pictureMessage(maya, room);
    const email = mailbox();
    const made = await team.create(maya, asking(messageId, email.toUpperCase(), { image: { fileId: file.id }, dueOn: '2027-01-15' }));
    expect(made.status).toBe(201);
    const draft = made.body;
    expect(draft).toMatchObject({
      roomId: room, messageId, rootId: null, project: { label: 'Sola Drinks', archived: false }, ownerId: maya.userId, createdBy: maya.userId, dueOn: '2027-01-15', overdue: false, closedAt: null,
      versions: [{ ordinal: 1, state: 'draft', revision: 1, title: 'Sola citrus launch', reviewerEmail: email, image: { mime: 'image/png', width: 600, height: 400, bytes: file.bytes }, sentAt: null, letter: null, decision: null }],
    });
    const version = draft.versions[0]!;
    // Colleagues see that something is prepared. The client was told nothing.
    expect((await message(leo, messageId)).reviews).toEqual([{ deliverableId: draft.id, versionId: version.id, ordinal: 1, title: 'Sola citrus launch', state: 'draft' }]);
    await server.flush();
    expect(server.sent.filter((mail) => mail.to === email)).toEqual([]);

    // The preview is made of exactly what will be sent.
    const shown = await leo.get(`${studio.url}/versions/${version.id}/asset`);
    expect(shown.bytes.equals((await leo.get(`${studio.url}/files/${file.id}`)).bytes)).toBe(true);
    expect(shown.headers).toMatchObject({ 'content-type': 'image/png', 'cache-control': 'private, no-cache', 'content-disposition': expect.stringContaining('Sola citrus launch v1.png') });

    const saved = (await team.save(maya, draft, { caption: 'A little sunshine in every sip.' })).body;
    expect(saved.versions[0]).toMatchObject({ id: version.id, revision: 2, caption: 'A little sunshine in every sip.', image: { bytes: file.bytes } });

    const sent = await team.send(maya, saved);
    expect(sent.status).toBe(200);
    expect(sent.body.versions[0]).toMatchObject({ state: 'pending', sentBy: maya.userId, letter: 'queued' });
    const { sentAt, expiresAt } = sent.body.versions[0]!;
    expect(Date.parse(expiresAt!) - Date.parse(sentAt!)).toBe(7 * 86_400_000);
    await clientOf(server, email);
    expect((await team.read(leo, draft.id)).body.versions[0]!.letter).toBe('sent');
    expect((await message(leo, messageId)).reviews[0]!.state).toBe('pending');
  });

  it('sends only what the person saw, to the mailbox they saw', async () => {
    const draft = (await team.create(maya, asking(await team.message(maya, room), mailbox()))).body;
    const saved = (await team.save(maya, draft, { title: 'Another title' })).body;
    expect(statuses([await team.save(maya, draft, { title: 'Too late' }), await team.send(maya, draft), await team.send(maya, saved, { reviewerEmail: mailbox('someone-else') })])).toEqual(['stale_version', 'stale_version', 'stale_version']);
    expect((await team.read(maya, draft.id)).body.versions[0]).toMatchObject({ state: 'draft', title: 'Another title', revision: 2 });
  });

  it('happens once, however often the same request arrives', async () => {
    const input = asking(await team.message(maya, room), mailbox());
    const made = await Promise.all([1, 2, 3, 4].map(() => team.create(maya, input)));
    expect(new Set(made.map((answer) => answer.body.id)).size).toBe(1);
    expect((await team.create(maya, { ...input, title: 'Something else' })).code).toBe('idempotency_mismatch');

    const key = randomUUID();
    const sent = await Promise.all([1, 2, 3].map(() => team.send(maya, made[0]!.body, { key })));
    expect(sent.map((answer) => answer.body.versions?.[0]?.state)).toEqual(['pending', 'pending', 'pending']);
    await server.mailTo(input.reviewerEmail);
    await server.flush();
    expect(server.sent.filter((mail) => mail.to === input.reviewerEmail)).toHaveLength(1);
    // Another key means another click. What was sent can't be sent again as something new.
    expect((await team.send(maya, made[0]!.body)).code).toBe('stale_version');
  });

  it('cleans up what was typed, and refuses what nobody could decide on', async () => {
    const messageId = await team.message(maya, room);
    const made = await team.create(maya, asking(messageId, ` ${mailbox('Nora')} `, { client: '  Sola\u0000   Drinks ', title: ' Launch\n\tposter ', caption: 'One\r\nTwo\u0007 ' }));
    expect(made.body).toMatchObject({ project: { label: 'Sola Drinks' }, versions: [{ title: 'Launch poster', caption: 'One\nTwo' }] });
    for (const wrong of [{ caption: ' ' }, { title: '' }, { client: ' ' }, { reviewerEmail: 'nora' }, { title: 'x'.repeat(121) }, { caption: 'x'.repeat(4001) }, { dueOn: '2027-02-30' }]) {
      expect([Object.keys(wrong)[0], (await team.create(maya, asking(messageId, mailbox(), wrong))).code]).toEqual([Object.keys(wrong)[0], 'validation_failed']);
    }
    // A picture alone is enough, and the last thing left can't be taken away.
    const { messageId: withPicture, file } = await team.pictureMessage(maya, room);
    const plain = (await team.create(maya, asking(withPicture, mailbox(), { caption: '', image: { fileId: file.id } }))).body;
    expect((await team.save(maya, plain, { image: null })).code).toBe('validation_failed');
  });

  it('is open to those who may, from conversations where it is allowed', async () => {
    const own = await team.message(leo, room);
    // Members need to be given the right. Owners and admins have it, however they became one.
    expect((await team.create(leo, asking(own, mailbox()))).code).toBe('forbidden');
    const ada = await studio.add('Ada', 'admin');
    const general = await team.message(ada, studio.generalId);
    expect((await team.create(ada, asking(general, mailbox()))).status).toBe(201);
    expect((await studio.bootstrap(ada)).me.canShare).toBe(true);
    expect((await studio.bootstrap(leo)).me.canShare).toBe(false);

    // What somebody can't see doesn't exist for them, admin or not.
    expect((await team.create(ada, asking(own, mailbox()))).code).toBe('not_found');
    // Reading a public channel isn't being part of it.
    const open = await studio.createRoom(ada, `open-${randomUUID().slice(0, 6)}`);
    const there = await team.message(ada, open);
    expect((await team.create(maya, asking(there, mailbox()))).code).toBe('forbidden');

    const { roomId: dm } = (await maya.post<{ roomId: string }>(`${studio.url}/dms`, { userId: leo.userId })).body;
    expect((await team.create(maya, asking(await team.message(maya, dm), mailbox()))).code).toBe('sharing_disabled');
    const closed = await studio.createRoom(studio.owner, `closed-${randomUUID().slice(0, 6)}`, 'private', [maya.userId]);
    const inside = await team.message(maya, closed);
    await studio.owner.patch(`${studio.url}/rooms/${closed}`, { sharingEnabled: false });
    expect((await team.create(maya, asking(inside, mailbox()))).code).toBe('sharing_disabled');

    const gone = await team.message(maya, room);
    await maya.del(`${studio.url}/messages/${gone}`);
    expect((await team.create(maya, asking(gone, mailbox()))).code).toBe('message_deleted');
    // A picture has to come from the same conversation, and somebody else's upload that was never sent is theirs.
    const { file: elsewhere } = await team.pictureMessage(ada, open);
    const unsent = (await leo.upload(`${studio.url}/rooms/${room}/files`, await orange())).body;
    const here = await team.message(maya, room);
    expect(statuses([await team.create(maya, asking(here, mailbox(), { image: { fileId: elsewhere.id } })), await team.create(maya, asking(here, mailbox(), { image: { fileId: unsent.id } }))])).toEqual(['conflict', 'conflict']);
  });

  it('can be stopped for a whole workspace at once, and the next click too', async () => {
    const other = await createWorkspace(server, 'Other');
    const theirs = desk(server, other);
    const { deliverable, client } = await theirs.ask(other.owner, other.generalId);
    const draft = (await theirs.create(other.owner, asking(await theirs.message(other.owner, other.generalId), mailbox()))).body;
    await other.owner.patch(other.url, { sharingEnabled: false });
    expect(statuses([await theirs.create(other.owner, asking(draft.messageId, mailbox())), await theirs.send(other.owner, draft), await theirs.resend(other.owner, deliverable.versions[0]!.id)])).toEqual(['sharing_disabled', 'sharing_disabled', 'sharing_disabled']);
    // Links that are out there open nothing meanwhile. The mailbox is told so.
    expect(await client.letter(/closed/)).toMatch(/isn’t available right now/);
    // Taking something back always works.
    expect((await theirs.withdraw(other.owner, deliverable.versions[0]!.id)).status).toBe(200);
  });

  it('stays out of reach for another workspace', async () => {
    const { deliverable } = await team.ask(maya, room);
    const version = deliverable.versions[0]!.id;
    const other = await createWorkspace(server, 'Elsewhere');
    const theirs = desk(server, other);
    const intruder = other.owner;
    expect(statuses([
      await theirs.read(intruder, deliverable.id), await theirs.next(intruder, deliverable.id), await theirs.withdraw(intruder, version), await theirs.resend(intruder, version),
      await intruder.get(`${other.url}/versions/${version}/asset`), await intruder.get(`${other.url}/versions/${version}/receipt`), await intruder.del(`${other.url}/versions/${version}`),
      await intruder.patch(`${other.url}/projects/${deliverable.project.id}`, { archived: true }), await team.read(intruder, deliverable.id), await intruder.get(`${studio.url}/reviews`),
    ])).toEqual(Array(10).fill('not_found'));
    // The same goes for colleagues who aren't in the private channel, down to the counts.
    const zoe = await studio.add('Zoe', 'admin');
    expect((await team.read(zoe, deliverable.id)).code).toBe('not_found');
    expect((await zoe.get<ReviewPage>(`${studio.url}/reviews?room=${room}`)).body).toMatchObject({ reviews: [], counts: { all: 0 } });
    expect((await team.withdraw(zoe, version)).code).toBe('not_found');
    // Somebody in the channel without the right can read, and not take back.
    expect(statuses([await team.read(leo, deliverable.id), await team.withdraw(leo, version), await team.next(leo, deliverable.id)])).toEqual([200, 'forbidden', 'forbidden']);
  });
});

describe('versions', () => {
  beforeAll(freshMaya);
  it('leave the one with the client alone until the next one is sent', async () => {
    const { deliverable } = await team.ask(maya, room);
    const [first] = deliverable.versions;
    const drafted = (await team.next(maya, deliverable.id)).body;
    expect(drafted.versions.map(({ ordinal, state }) => [ordinal, state])).toEqual([[2, 'draft'], [1, 'pending']]);
    expect(drafted.versions[0]).toMatchObject({ title: first!.title, caption: first!.caption, reviewerEmail: first!.reviewerEmail, revision: 1 });
    // Whoever begins at the same time gets the same draft.
    expect((await team.next(studio.owner, deliverable.id)).code).toBe('not_found');
    expect((await team.next(maya, deliverable.id)).body.versions[0]!.id).toBe(drafted.versions[0]!.id);
    // The message goes on showing what the client has.
    expect((await message(leo, deliverable.messageId)).reviews).toEqual([expect.objectContaining({ versionId: first!.id, ordinal: 1, state: 'pending' })]);

    const saved = (await team.save(maya, drafted, { caption: 'Sola arrives Friday.' })).body;
    const sent = (await team.send(maya, saved)).body;
    expect(sent.versions.map(({ ordinal, state }) => [ordinal, state])).toEqual([[2, 'pending'], [1, 'superseded']]);
    // What was sent stays as it was.
    expect(sent.versions[1]).toMatchObject({ caption: first!.caption, sentAt: first!.sentAt, endedAt: expect.any(String) });
    expect(statuses([await team.save(maya, { ...sent, versions: [sent.versions[1]!] }), await team.withdraw(maya, first!.id), await team.resend(maya, first!.id)])).toEqual(['stale_version', 'review_closed', 'review_closed']);
  });

  it('can be withdrawn, once, and prepared again', async () => {
    const { deliverable } = await team.ask(maya, room);
    const version = deliverable.versions[0]!.id;
    const answers = await Promise.all([team.withdraw(maya, version), team.withdraw(maya, version)]);
    expect(answers.map((answer) => answer.body.versions[0]!.state)).toEqual(['withdrawn', 'withdrawn']);
    expect((await owner().query(`SELECT FROM audit_events WHERE action = 'review.withdrawn' AND resource_id = $1`, [version])).rowCount).toBe(1);
    expect((await team.resend(maya, version)).code).toBe('review_closed');
    expect((await team.next(maya, deliverable.id)).body.versions.map(({ state }) => state)).toEqual(['draft', 'withdrawn']);
  });

  it('expire at their moment, before any clean-up has run', async () => {
    const { deliverable } = await team.ask(maya, room);
    const version = deliverable.versions[0]!;
    await runOut(server, version.id);
    const seen = (await team.read(leo, deliverable.id)).body.versions[0]!;
    expect([seen.state, seen.endedAt, seen.letter]).toEqual(['expired', seen.expiresAt, null]);
    expect((await message(leo, deliverable.messageId)).reviews[0]!.state).toBe('expired');
    expect(statuses([await team.withdraw(maya, version.id), await team.resend(maya, version.id)])).toEqual(['review_closed', 'review_closed']);
    // The clean-up writes the same down.
    await server.worker.pool.query(`INSERT INTO outbox_jobs (id, queue, kind, dedupe_key) VALUES ($1, 'maintenance', 'maintenance.hourly', $2)`, [randomUUID(), `test:${randomUUID()}`]);
    await server.flush();
    expect((await owner().query<{ state: string; same: boolean }>('SELECT state, ended_at = expires_at AS same FROM review_versions WHERE id = $1', [version.id])).rows).toEqual([{ state: 'expired', same: true }]);
    expect((await team.read(leo, deliverable.id)).body.versions[0]).toMatchObject({ state: 'expired', endedAt: seen.endedAt });
    // From there the next version, not an extension.
    const again = await team.deliver(maya, (await team.next(maya, deliverable.id)).body);
    expect(again.deliverable.versions.map(({ state }) => state)).toEqual(['pending', 'expired']);
  });

  it('get a new link when a letter was lost, not too often', async () => {
    const { deliverable, client } = await team.ask(maya, room);
    const version = deliverable.versions[0]!.id;
    const early = await team.resend(maya, version);
    expect([early.code, Number(early.headers['retry-after'])]).toEqual(['rate_limited', expect.any(Number)]);
    for (let time = 0; time < 5; time++) {
      await owner().query(`DELETE FROM rate_counters WHERE key = 'review-again:' || $1`, [version]);
      expect((await team.resend(maya, version)).status).toBe(200);
    }
    await owner().query(`DELETE FROM rate_counters WHERE key = 'review-again:' || $1`, [version]);
    expect((await team.resend(maya, version)).code).toBe('rate_limited');
    const newest = await clientOf(server, client.email);
    expect(newest.locator).not.toBe(client.locator);
    expect((await newest.open()).state).toBe('pending');
    // The version is the same one, and still the only one.
    expect((await team.read(maya, deliverable.id)).body.versions).toEqual([expect.objectContaining({ id: version, state: 'pending' })]);
  });

  it('leave nothing behind when a draft is discarded', async () => {
    const before = await usage();
    const { messageId, file } = await team.pictureMessage(maya, room);
    const made = (await team.create(maya, asking(messageId, mailbox(), { client: 'Typo Drnks', image: { fileId: file.id } }))).body;
    const twice = (await usage()) - before;
    const projects = async () => (await maya.get<ProjectList>(`${studio.url}/projects`)).body.projects.map((project) => project.label);
    expect(await projects()).toContain('Typo Drnks');
    expect((await maya.del<{ deliverable: Deliverable | null }>(`${studio.url}/versions/${made.versions[0]!.id}`)).body).toEqual({ deliverable: null });
    expect(await projects()).not.toContain('Typo Drnks');
    expect((await message(maya, messageId)).reviews).toEqual([]);
    expect((await team.read(maya, made.id)).code).toBe('not_found');
    // The message keeps its picture, and only that still counts.
    expect((await usage()) - before).toBe(twice / 2);

    // Of a request that was sent only the draft goes.
    const { deliverable } = await team.ask(maya, room);
    const next = (await team.next(maya, deliverable.id)).body;
    const kept = (await maya.del<{ deliverable: Deliverable | null }>(`${studio.url}/versions/${next.versions[0]!.id}`)).body.deliverable;
    expect(kept!.versions.map(({ ordinal, state }) => [ordinal, state])).toEqual([[1, 'pending']]);
    expect((await maya.del(`${studio.url}/versions/${deliverable.versions[0]!.id}`)).code).toBe('stale_version');
  });

  it('can’t be changed, moved back or removed in the database either', async () => {
    const { deliverable, client } = await team.ask(maya, room);
    const version = deliverable.versions[0]!.id;
    await client.decide(await client.open(), 'approved');
    const change = (sql: string) => owner().query(sql, [version]).then(() => 'done', (error: Error) => error.message);
    expect(await change(`UPDATE review_versions SET caption = 'Free drinks for everyone' WHERE id = $1`)).toBe('conflict');
    expect(await change(`UPDATE review_versions SET state = 'pending', ended_at = NULL WHERE id = $1`)).toBe('conflict');
    expect(await change(`UPDATE decisions SET outcome = 'changes_requested', feedback = 'x' WHERE version_id = $1`)).toBe('conflict');
    expect(await change(`DELETE FROM decisions WHERE version_id = $1`)).toBe('conflict');
    expect(await change(`DELETE FROM review_versions WHERE id = $1`)).toBe('conflict');
    // The application's own login has no way to write here at all.
    const app = server.db.pool('app', 1);
    for (const table of ['projects', 'deliverables', 'review_assets', 'review_versions', 'review_grants', 'decisions']) {
      for (const statement of [`INSERT INTO ${table} DEFAULT VALUES`, `UPDATE ${table} SET workspace_id = workspace_id`, `DELETE FROM ${table}`]) {
        await expect(app.query(statement), statement).rejects.toMatchObject({ code: '42501' });
      }
    }
    await expect(app.query('SELECT FROM review_grants')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('clients of the workspace', () => {
  beforeAll(freshMaya);
  const projects = async (who: Browser, workspace: Workspace) => (await who.get<ProjectList>(`${workspace.url}/projects`)).body;

  it('count towards the plan while they are active, also when several are opened at once', async () => {
    const trial = await createWorkspace(server, 'Trial', 'trial');
    const theirs = desk(server, trial);
    const messageId = await theirs.message(trial.owner, trial.generalId);
    const race = await Promise.all(['Sola', 'Harbor', 'Fern'].map((client) => theirs.create(trial.owner, asking(messageId, mailbox(), { client }))));
    expect(statuses(race).sort()).toEqual([201, 'project_limit', 'project_limit']);
    const made = race.find((answer) => answer.status === 201)!.body;
    // The same client in other letters is the same client.
    expect((await theirs.create(trial.owner, asking(messageId, mailbox(), { client: made.project.label.toUpperCase() }))).body.project.id).toBe(made.project.id);
    expect(await projects(trial.owner, trial)).toMatchObject({ projects: [{ id: made.project.id, reviews: 2 }], active: 1, limit: 1 });

    const project = `${trial.url}/projects/${made.project.id}`;
    expect((await trial.owner.patch<ProjectList>(project, { archived: true })).body).toMatchObject({ active: 0, projects: [{ archivedAt: expect.any(String) }] });
    // What is prepared for an archived client stays, and can't be sent.
    expect(statuses([await theirs.send(trial.owner, made), await theirs.create(trial.owner, asking(messageId, mailbox(), { client: made.project.label }))])).toEqual(['project_archived', 'project_archived']);
    expect((await theirs.create(trial.owner, asking(messageId, mailbox(), { client: 'Fern & Co' }))).status).toBe(201);
    expect((await trial.owner.patch(project, { archived: false })).code).toBe('project_limit');
  });

  it('can be renamed, and a request can move to another one', async () => {
    const other = await createWorkspace(server, 'Moves');
    const theirs = desk(server, other);
    const messageId = await theirs.message(other.owner, other.generalId);
    const made = (await theirs.create(other.owner, asking(messageId, mailbox(), { client: 'Sola' }))).body;
    await theirs.create(other.owner, asking(messageId, mailbox(), { client: 'Harbor' }));
    const project = `${other.url}/projects/${made.project.id}`;
    expect((await other.owner.patch(project, { label: 'HARBOR' })).code).toBe('name_taken');
    expect((await other.owner.patch<ProjectList>(project, { label: 'Sola Drinks' })).body.projects.map(({ label }) => label)).toEqual(['Harbor', 'Sola Drinks']);
    const moved = await other.owner.patch<Deliverable>(`${other.url}/deliverables/${made.id}`, { client: 'harbor' });
    expect(moved.body.project.label).toBe('Harbor');
    // Nothing was left there, so its place is free again.
    expect((await projects(other.owner, other)).projects).toEqual([expect.objectContaining({ label: 'Harbor', reviews: 2 })]);
    const ben = await other.add('Ben');
    expect((await ben.patch(`${other.url}/projects/${moved.body.project.id}`, { label: 'Mine' })).code).toBe('forbidden');
    // Names are for everybody in the workspace, the numbers only cover what somebody can see.
    expect((await projects(ben, other)).projects).toEqual([expect.objectContaining({ label: 'Harbor', reviews: 2 })]);
  });

  it('are asked as often as the plan allows, also when two send at the same moment', async () => {
    const trial = await createWorkspace(server, 'Ten', 'trial');
    const theirs = desk(server, trial);
    const messageId = await theirs.message(trial.owner, trial.generalId);
    const drafts = await Promise.all(Array.from({ length: 12 }, () => theirs.create(trial.owner, asking(messageId, mailbox()))));
    for (const draft of drafts.slice(0, 9)) expect((await theirs.send(trial.owner, draft.body)).status).toBe(200);
    expect(statuses(await Promise.all(drafts.slice(9).map((draft) => theirs.send(trial.owner, draft.body)))).sort()).toEqual([200, 'review_limit', 'review_limit']);
    // A month later there is room again on a plan that is paid by the month.
    await owner().query(`SELECT authz.apply_tier($1, 'studio', 'manual')`, [trial.id]);
    expect((await theirs.send(trial.owner, drafts[0]!.body)).code).toBe('stale_version');
    const open = (await trial.owner.get<ReviewPage>(`${trial.url}/reviews?view=action`)).body.reviews;
    expect(open).toHaveLength(2);
    expect((await theirs.send(trial.owner, (await theirs.read(trial.owner, open[0]!.deliverableId)).body)).status).toBe(200);
  });

  it('are never asked by a workspace that is read-only', async () => {
    const other = await createWorkspace(server, 'Lapsed');
    const theirs = desk(server, other);
    const draft = (await theirs.create(other.owner, asking(await theirs.message(other.owner, other.generalId), mailbox()))).body;
    await owner().query(`UPDATE workspaces SET status = 'read_only' WHERE id = $1`, [other.id]);
    expect(statuses([await theirs.send(other.owner, draft), await other.owner.patch(`${other.url}/projects/${draft.project.id}`, { label: 'X' }), await other.owner.patch(`${other.url}/deliverables/${draft.id}`, { dueOn: null })])).toEqual(['workspace_read_only', 'workspace_read_only', 'workspace_read_only']);
    expect((await theirs.read(other.owner, draft.id)).status).toBe(200);
  });
});

describe('the pictures of a request', () => {
  beforeAll(freshMaya);
  it.each(['local', 'database'] as const)('outlive the message in the %s store, count towards the plan, and go with the last use', async (driver) => {
    const own = driver === 'local' ? server : await startServer({ FILE_DRIVER: driver });
    try {
      const other = await createWorkspace(own, 'Pictures');
      const theirs = desk(own, other);
      const stored = async () => (await own.db.pool('migrator', 1).query<{ n: number }>('SELECT storage_bytes::float8 AS n FROM usage WHERE workspace_id = $1', [other.id])).rows[0]!.n;
      const objects = async () =>
        driver === 'local'
          ? (await readdir(own.config.FILE_ROOT, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).length
          : Number((await own.db.pool('migrator', 1).query<{ n: string }>('SELECT count(*) AS n FROM stored_objects')).rows[0]!.n);
      await own.flush();
      const before = await objects();
      const noisy = await sharp({ create: { width: 1400, height: 900, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).jpeg({ quality: 80 }).toBuffer();
      const { messageId, file } = await theirs.pictureMessage(other.owner, other.generalId, noisy);
      const once = await stored();
      expect(once).toBeGreaterThan(file.bytes);
      const { deliverable, client } = await theirs.ask(other.owner, other.generalId, { messageId, image: { fileId: file.id } });
      const version = deliverable.versions[0]!.id;
      const next = (await theirs.next(other.owner, deliverable.id)).body;
      // The bytes are kept once. Each request that holds on to them counts, each of its versions doesn't.
      expect([await objects(), await stored()]).toEqual([before + 2, 2 * once]);

      const sent = await client.open();
      const original = (await client.picture()).bytes;
      expect(original).toHaveLength(file.bytes);
      await other.owner.del(`${other.url}/messages/${messageId}`);
      await own.flush();
      expect([await objects(), await stored()]).toEqual([before + 2, once]);
      expect((await client.picture()).bytes.equals(original)).toBe(true);
      expect((await other.owner.get(`${other.url}/versions/${version}/asset?size=preview`)).headers['content-type']).toBe('image/webp');
      expect((await client.decide(sent, 'approved')).body.state).toBe('approved');

      // Another picture for the next version. The first one belongs to the version that was sent.
      const replacement = (await other.owner.upload(`${other.url}/rooms/${other.generalId}/files`, await orange())).body as FileRef;
      const changed = (await theirs.save(other.owner, next, { image: { fileId: replacement.id } })).body;
      expect(changed.versions.map((item) => item.image?.width)).toEqual([600, 1400]);
      await other.owner.del(`${other.url}/versions/${changed.versions[0]!.id}`);
      await other.owner.del(`${other.url}/files/${replacement.id}`);
      await own.flush();
      expect([await objects(), await stored()]).toEqual([before + 2, once]);
      expect((await client.picture()).bytes.equals(original)).toBe(true);
    } finally {
      if (own !== server) await own.close();
    }
  });

  it('keep the bytes when a message and a draft are removed at the same moment, and drop them once', async () => {
    for (let round = 0; round < 6; round++) {
      const { messageId, file } = await team.pictureMessage(maya, room);
      const draft = (await team.create(maya, asking(messageId, mailbox(), { image: { fileId: file.id } }))).body;
      const { rows: [keys] } = await owner().query<{ object_key: string }>('SELECT object_key FROM files WHERE id = $1', [file.id]);
      const [a, b] = await Promise.all([maya.del(`${studio.url}/messages/${messageId}`), maya.del(`${studio.url}/versions/${draft.versions[0]!.id}`)]);
      expect([a.status, b.status]).toEqual([200, 200]);
      await server.flush();
      expect((await owner().query('SELECT FROM discarded_objects WHERE key = $1', [keys!.object_key])).rowCount).toBe(0);
      expect(await server.worker.files.read(keys!.object_key)).toBeNull();
    }
  });

  it('respect the storage of the plan', async () => {
    const other = await createWorkspace(server, 'Full');
    const theirs = desk(server, other);
    const { messageId, file } = await theirs.pictureMessage(other.owner, other.generalId);
    await owner().query('UPDATE entitlements SET storage_limit = (SELECT storage_bytes + 10 FROM usage WHERE workspace_id = $1) WHERE workspace_id = $1', [other.id]);
    expect((await theirs.create(other.owner, asking(messageId, mailbox(), { image: { fileId: file.id } }))).code).toBe('storage_limit');
    expect((await theirs.create(other.owner, asking(messageId, mailbox()))).status).toBe(201);
  });
});

describe('following up', () => {
  beforeAll(freshMaya);
  const list = async (who: Browser, query = '', workspace = studio) => (await who.get<ReviewPage>(`${workspace.url}/reviews${query}`)).body;

  it('sorts requests by what has to happen next', async () => {
    const other = await createWorkspace(server, 'Queue');
    const theirs = desk(server, other);
    const ben = await other.add('Ben');
    const { owner: boss, generalId } = other;
    const make = (title: string, extra: object = {}) => theirs.ask(boss, generalId, { title, ...extra });
    const waiting = await make('Waiting', { dueOn: '2020-01-01' });
    const approved = await make('Approved', { client: 'Harbor', dueOn: '2020-01-01' });
    await approved.client.decide(await approved.client.open(), 'approved');
    const changes = await make('Changes');
    await changes.client.decide(await changes.client.open(), 'changes_requested', 'Please mention Friday.');
    const withdrawn = await make('Withdrawn');
    await theirs.withdraw(boss, withdrawn.deliverable.versions[0]!.id);
    const expired = await make('Expired');
    await runOut(server, expired.deliverable.versions[0]!.id);
    await theirs.create(boss, asking(await theirs.message(boss, generalId), mailbox(), { title: 'Draft' }));

    const all = await list(boss, '', other);
    expect(all.counts).toEqual({ all: 6, action: 3, waiting: 1, overdue: 1, approved: 1, withdrawn: 1 });
    expect(all.reviews.map(({ title, state, overdue }) => [title, state, overdue])).toEqual([['Draft', 'draft', false], ['Expired', 'expired', false], ['Withdrawn', 'withdrawn', false], ['Changes', 'changes_requested', false], ['Approved', 'approved', false], ['Waiting', 'pending', true]]);
    const titles = async (view: string, who = boss) => (await list(who, `?view=${view}`, other)).reviews.map(({ title }) => title);
    expect([await titles('action'), await titles('waiting'), await titles('overdue'), await titles('approved'), await titles('withdrawn')]).toEqual([['Draft', 'Expired', 'Changes'], ['Waiting'], ['Waiting'], ['Approved'], ['Withdrawn']]);
    expect((await list(boss, `?project=${approved.deliverable.project.id}`, other)).counts).toMatchObject({ all: 1, approved: 1 });
    expect((await list(boss, `?room=${generalId}`, other)).counts.all).toBe(6);

    // It is a list for whoever has to act, so it is empty for others until something is handed to them.
    const action = async (who: Browser) => (await who.get<RoomList>(`${other.url}/rooms`)).body.reviews;
    expect([await action(boss), await action(ben)]).toEqual([{ ready: true, action: 3 }, { ready: true, action: 0 }]);
    expect((await boss.patch<Deliverable>(`${other.url}/deliverables/${changes.deliverable.id}`, { ownerId: ben.userId })).body.ownerId).toBe(ben.userId);
    expect([await action(boss), await action(ben), (await other.bootstrap(ben)).reviews]).toEqual([{ ready: true, action: 2 }, { ready: true, action: 1 }, { ready: true, action: 1 }]);
    // Whoever follows something up may close it, and preparing a new version opens it again.
    const closed = await ben.patch<Deliverable>(`${other.url}/deliverables/${changes.deliverable.id}`, { closed: true });
    expect([closed.body.closedAt, (await action(ben)).action]).toEqual([expect.any(String), 0]);
    expect((await theirs.next(boss, changes.deliverable.id)).body.closedAt).toBeNull();
    expect((await action(ben)).action).toBe(1);
    expect((await boss.patch(`${other.url}/deliverables/${waiting.deliverable.id}`, { closed: true })).code).toBe('conflict');
    // Only people in the conversation can take something over, and only those with the right can move it.
    const ghost = await server.person('Ghost');
    expect(statuses([await boss.patch(`${other.url}/deliverables/${waiting.deliverable.id}`, { ownerId: ghost.userId }), await ben.patch(`${other.url}/deliverables/${waiting.deliverable.id}`, { ownerId: ben.userId }), await ben.patch(`${other.url}/deliverables/${changes.deliverable.id}`, { client: 'Mine' })])).toEqual(['not_found', 'forbidden', 'forbidden']);
  });

  it('counts the due day in full, where the workspace is', async () => {
    const other = await createWorkspace(server, 'Clock');
    const theirs = desk(server, other);
    const day = (zone: string, shift = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(Date.now() + shift * 86_400_000);
    const { deliverable } = await theirs.ask(other.owner, other.generalId);
    const overdueOn = async (dueOn: string | null) => (await other.owner.patch<Deliverable>(`${other.url}/deliverables/${deliverable.id}`, { dueOn })).body.overdue;
    // Between these two it is a different day for all but one hour of the day.
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      await other.owner.patch(other.url, { timezone: zone });
      expect([zone, await overdueOn(day(zone)), await overdueOn(day(zone, -1)), await overdueOn(null)]).toEqual([zone, false, true, false]);
    }
  });

  it('continues a long list without gaps or repetitions', async () => {
    const other = await createWorkspace(server, 'Long');
    const theirs = desk(server, other);
    const messageId = await theirs.message(other.owner, other.generalId);
    const made: string[] = [];
    for (let number = 0; number < 7; number++) made.unshift((await theirs.create(other.owner, asking(messageId, mailbox(), { title: `Request ${number}` }))).body.id);
    const seen: string[] = [];
    let next: string | null = null;
    do {
      const page: ReviewPage = await list(other.owner, `?limit=3${next ? `&before=${next}` : ''}`, other);
      seen.push(...page.reviews.map((item) => item.deliverableId));
      next = page.next;
    } while (next);
    expect(seen).toEqual(made);
  });

  it('tells everybody in the conversation at once, and nobody else what it was', async () => {
    const zoe = await studio.add('Zoe Outside');
    const url = await server.listen();
    const tabs = await Promise.all([leo, zoe].map(async (who) => {
      const tab = new Tab(url, { cookie: who.cookie, origin: server.config.APP_ORIGIN });
      await tab.connected();
      await tab.watch(studio.id);
      return tab;
    }));
    const [inside, outside] = tabs as [Tab, Tab];
    const { deliverable, client } = await team.ask(maya, room);
    await client.decide(await client.open(), 'changes_requested', 'Please mention Friday in the caption.');
    await until(() => inside.changes.some((hint) => hint.what === 'reviews') && inside.rooms.length > 0, 'the hint about a decision');
    expect(outside.rooms.filter((hint) => hint.roomId === room)).toEqual([]);
    for (const tab of tabs) tab.socket.disconnect();

    // Whoever was away catches up with the same steps.
    const { events, messages } = (await leo.get<EventPage>(`${studio.url}/rooms/${room}/events?after=0`)).body;
    expect(events.filter((event) => event.type === 'message.review' && event.objectId === deliverable.messageId)).toHaveLength(3);
    expect(messages.find((item) => item.id === deliverable.messageId)).toMatchObject({ reviews: [{ state: 'changes_requested' }], replyCount: 1, replierIds: [] });
    const notice = messages.find((item) => item.kind === 'system')!;
    expect(notice).toMatchObject({ rootId: deliverable.messageId, clientMessageId: null, reviews: [], notice: { deliverableId: deliverable.id, ordinal: 1, title: 'Sola citrus launch', outcome: 'changes_requested', feedback: 'Please mention Friday in the caption.' } });
    expect(notice.body).toBe('The client asked for changes to version 1 of “Sola citrus launch”.\nPlease mention Friday in the caption.');
    // Nobody can put words into a client's mouth, not even the person the line is filed under.
    expect(statuses([await maya.patch(`${studio.url}/messages/${notice.id}`, { body: 'Approved!', revision: 1 }), await maya.del(`${studio.url}/messages/${notice.id}`), await team.create(maya, asking(notice.id, mailbox()))])).toEqual(['forbidden', 'forbidden', 'forbidden']);
    // The channel itself doesn't turn unread for a line in a thread.
    expect((await leo.get<RoomList>(`${studio.url}/rooms`)).body.rooms.find((item) => item.id === room)!.unread).toBe(1);
  });

  it('keeps the record when the message is deleted', async () => {
    const { deliverable, client } = await team.ask(maya, room);
    await client.decide(await client.open(), 'approved', 'Lovely.');
    await maya.del(`${studio.url}/messages/${deliverable.messageId}`);
    const seen = await message(leo, deliverable.messageId);
    expect([seen.body, seen.deletedAt, seen.reviews[0]!.state]).toEqual(['', expect.any(String), 'approved']);
    const thread = (await leo.get<ThreadPage>(`${studio.url}/messages/${deliverable.messageId}/thread`)).body;
    expect(thread.replies.map((item: Message) => item.notice?.feedback)).toEqual(['Lovely.']);
    const receipt = (await leo.get<Receipt>(`${studio.url}/versions/${deliverable.versions[0]!.id}/receipt`)).body;
    expect(receipt).toMatchObject({ workspace: 'Studio', title: 'Sola citrus launch', ordinal: 1, reviewer: client.email, outcome: 'approved', feedback: 'Lovely.', image: null, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    // The client's name in the team's lists is the team's own business.
    expect(JSON.stringify(receipt)).not.toContain('Sola Drinks');
  });

  it('has a record only of what was decided', async () => {
    const { deliverable } = await team.ask(maya, room);
    expect((await maya.get(`${studio.url}/versions/${deliverable.versions[0]!.id}/receipt`)).code).toBe('not_found');
  });
});

describe('a server that can’t send mail', () => {
  beforeAll(freshMaya);
  it('says so instead of pretending', async () => {
    const own = await startServer({ MAIL_DRIVER: 'none', GOOGLE_CLIENT_ID: 'x.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'not-a-real-one' }, server.db);
    try {
      const boss = studio.owner.at(own.carry);
      expect((await studio.bootstrap(boss)).reviews.ready).toBe(false);
      const messageId = (await boss.post<{ messageId: string }>(`${studio.url}/rooms/${studio.generalId}/messages`, { clientMessageId: randomUUID(), body: 'For the client' })).body.messageId;
      const refused = await boss.post<{ error: { message: string } }>(`${studio.url}/deliverables`, asking(messageId, mailbox()));
      expect([refused.code, refused.body.error.message]).toEqual(['sharing_disabled', expect.stringMatching(/can’t send email/)]);
      expect((await own.browser().post(`/api/review/${'A'.repeat(43)}/code`)).code).toBe('unavailable');
      // What exists can still be read and taken back.
      expect((await boss.get(`${studio.url}/reviews`)).status).toBe(200);
    } finally {
      await own.close();
    }
  });
});
