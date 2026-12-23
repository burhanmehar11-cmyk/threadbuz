import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AlertList, Bootstrap, DraftList, InboxPage, Message, MessagePage, PersonalLists, Scheduled, ScheduledList, UnreadRooms } from '@threadbuz/contracts';
import { drain } from '@threadbuz/server';
import { createWorkspace, startServer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.close());
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => server.db.pool('migrator', 2).query<T>(text, values).then(({ rows }) => rows);
const read = async (studio: Workspace, who: Browser, room: string) => (await who.get<MessagePage>(`${studio.url}/rooms/${room}/messages?limit=50`)).body.messages;
const inOneHour = () => ({ local: new Date(Date.now() + 3_600_000).toISOString().slice(0, 16), zone: 'UTC' });
const plan = (studio: Workspace, who: Browser, more: object) => who.post<Scheduled>(`${studio.url}/scheduled`, { at: inOneHour(), ...more });
const waiting = async (studio: Workspace, who: Browser) => (await who.get<ScheduledList>(`${studio.url}/scheduled`)).body.items;
/** Its time has come. */
async function due(id: string) {
  await sql(`UPDATE scheduled SET run_at = now() - interval '1 second' WHERE id = $1`, [id]);
  await sql(`UPDATE outbox_jobs SET run_at = now() WHERE kind = 'scheduled.due' AND data->>'id' = $1 AND state = 'queued'`, [id]);
}

describe('messages for later', () => {
  it('go out once, as their author, whatever happens to the workers', async () => {
    const studio = await createWorkspace(server, 'Later');
    const maya = await studio.add('Maya');
    const { body: one } = await plan(studio, studio.owner, { kind: 'message', roomId: studio.generalId, body: 'Good morning @Maya', mentionIds: [maya.userId] });
    expect(await read(studio, maya, studio.generalId)).toEqual([]);
    expect(await waiting(studio, maya)).toEqual([]);
    await due(one.id);
    // Two workers at once, and a third that finds the job of one that died after its work was saved.
    await Promise.all([drain(server.worker), drain(server.worker)]);
    await sql(`UPDATE outbox_jobs SET state = 'running', lease_until = now() - interval '1 second', finished_at = NULL WHERE data->>'id' = $1`, [one.id]);
    await drain(server.worker);
    const messages = await read(studio, maya, studio.generalId);
    expect(messages.map(({ body, senderId, mentions }) => [body, senderId, mentions.map(({ userId }) => userId)])).toEqual([['Good morning @Maya', studio.owner.userId, [maya.userId]]]);
    expect((await maya.get<InboxPage>(`${studio.url}/inbox?state=unread`)).body.items.map(({ type }) => type)).toEqual(['mention']);
    expect(await waiting(studio, studio.owner)).toEqual([]);
    // It is an ordinary message: its author can change it.
    expect((await studio.owner.patch(`${studio.url}/messages/${messages[0]!.id}`, { body: 'Good morning', revision: 1 })).status).toBe(200);
  });

  it('follow the clock on the wall through daylight saving time', async () => {
    const studio = await createWorkspace(server, 'Clocks');
    const moment = async (local: string, zone: string) => {
      const [{ at }] = (await sql<{ at: Date }>(`SELECT $1::timestamp AT TIME ZONE $2 AS at`, [local, zone])) as [{ at: Date }];
      return new Date(at).toISOString();
    };
    const year = new Date().getUTCFullYear() + (new Date().getUTCMonth() > 0 ? 1 : 0);
    const lastSunday = (month: number) => {
      const end = new Date(Date.UTC(year, month + 1, 0));
      return end.getUTCDate() - end.getUTCDay();
    };
    const day = `${year}-03-${lastSunday(2)}`;
    // Nine in the morning is an hour earlier in UTC from the day on which clocks go forward.
    const before = await plan(studio, studio.owner, { kind: 'message', roomId: studio.generalId, body: 'x', at: { local: `${year}-03-01T09:00`, zone: 'Europe/Berlin' } });
    const after = await plan(studio, studio.owner, { kind: 'message', roomId: studio.generalId, body: 'x', at: { local: `${day}T09:00`, zone: 'Europe/Berlin' } });
    expect([before.body.runAt.slice(11, 16), after.body.runAt.slice(11, 16)]).toEqual(['08:00', '07:00']);
    expect(after.body.local).toBe(`${day}T09:00`);
    // Half past two doesn't exist that night. It becomes half past three.
    const gap = await plan(studio, studio.owner, { kind: 'message', roomId: studio.generalId, body: 'x', at: { local: `${day}T02:30`, zone: 'Europe/Berlin' } });
    expect(new Date(gap.body.runAt).toISOString()).toBe(await moment(`${day}T03:30`, 'Europe/Berlin'));
    for (const at of [{ local: '2020-01-01T09:00', zone: 'UTC' }, { local: `${year + 2}-01-01T09:00`, zone: 'UTC' }, { local: `${year}-05-01T09:00`, zone: 'Mars/Olympus' }]) {
      expect((await plan(studio, studio.owner, { kind: 'message', roomId: studio.generalId, body: 'x', at })).status).toBe(422);
    }
  });

  it('stay with their author when they can’t be sent, and can be moved', async () => {
    const studio = await createWorkspace(server, 'Stays');
    const maya = await studio.add('Maya');
    const room = await studio.createRoom(studio.owner, 'secret', 'private', [maya.userId]);
    const { body: one } = await plan(studio, maya, { kind: 'message', roomId: room, body: 'For you only' });
    await studio.owner.del(`${studio.url}/rooms/${room}/members/${maya.userId}`);
    await due(one.id);
    await drain(server.worker);
    expect(await read(studio, studio.owner, room)).toEqual([]);
    expect(await waiting(studio, maya)).toMatchObject([{ body: 'For you only', problem: 'no_access' }]);
    expect((await plan(studio, maya, { kind: 'message', roomId: room, body: 'x' })).status).toBe(404);
    await studio.owner.put(`${studio.url}/rooms/${room}/members/${maya.userId}`);
    const moved = await maya.patch<Scheduled>(`${studio.url}/scheduled/${one.id}`, { at: inOneHour() });
    expect(moved.body.problem).toBeNull();
    await due(one.id);
    await drain(server.worker);
    expect((await read(studio, studio.owner, room)).map(({ body }) => body)).toEqual(['For you only']);
    // Nobody touches what somebody else has planned, and what is taken back never goes out.
    const { body: two } = await plan(studio, maya, { kind: 'message', roomId: room, body: 'No' });
    expect([(await studio.owner.del(`${studio.url}/scheduled/${two.id}`)).status, (await maya.del(`${studio.url}/scheduled/${two.id}`)).status]).toEqual([404, 200]);
    await sql(`UPDATE outbox_jobs SET run_at = now() WHERE data->>'id' = $1`, [two.id]);
    await drain(server.worker);
    expect((await read(studio, studio.owner, room)).length).toBe(1);
  });

  it('remind the person who asked, and nobody who has left', async () => {
    const studio = await createWorkspace(server, 'Reminders');
    const [maya, leo] = [await studio.add('Maya'), await studio.add('Leo')];
    const room = await studio.createRoom(studio.owner, 'plans', 'private', [maya.userId, leo.userId]);
    const { messageId } = (await studio.send(studio.owner, room, 'Invoice is due')).body;
    const start = (await maya.get<AlertList>(`${studio.url}/alerts`)).body.cursor;
    const [mine, his, gone] = [await plan(studio, maya, { kind: 'reminder', messageId }), await plan(studio, leo, { kind: 'reminder', messageId }), await plan(studio, maya, { kind: 'message', roomId: room, body: 'After I left' })];
    await maya.put(`${studio.url}/rooms/${room}/read`, { seq: '99' });
    await studio.owner.del(`${studio.url}/rooms/${room}/members/${leo.userId}`);
    for (const { body } of [mine, his]) await due(body.id);
    await drain(server.worker);
    const inbox = async (who: Browser) => (await who.get<InboxPage>(`${studio.url}/inbox?state=unread`)).body.items.map(({ type, message }) => [type, message.body]);
    expect([await inbox(maya), await inbox(leo), await inbox(studio.owner)]).toEqual([[['reminder', 'Invoice is due']], [], []]);
    expect((await maya.get<AlertList>(`${studio.url}/alerts?after=${start}`)).body).toMatchObject({ reminders: [messageId] });
    // An old link opens nothing for somebody who was taken out.
    expect((await leo.get(`${studio.url}/messages/${messageId}`)).status).toBe(404);
    expect((await maya.get<Message>(`${studio.url}/messages/${messageId}`)).body.body).toBe('Invoice is due');
    // Leaving the workspace takes along everything that was planned or started.
    await maya.put(`${studio.url}/drafts`, { roomId: room, rootId: null, body: 'Unfinished' });
    expect((await studio.owner.del(`${studio.url}/members/${maya.userId}`)).status).toBe(200);
    await sql(`UPDATE outbox_jobs SET run_at = now() WHERE data->>'id' = $1`, [gone.body.id]);
    await drain(server.worker);
    expect((await read(studio, studio.owner, room)).map(({ body }) => body)).toEqual(['Invoice is due']);
    expect(await sql(`SELECT 1 FROM drafts WHERE workspace_id = $1 UNION ALL SELECT 1 FROM scheduled WHERE workspace_id = $1`, [studio.id])).toEqual([]);
  });
});

describe('what a person keeps in order', () => {
  it('has one conversation for each group of people', async () => {
    const studio = await createWorkspace(server, 'Groups');
    const [maya, leo, zoe] = [await studio.add('Maya'), await studio.add('Leo'), await studio.add('Zoe')];
    const open = async (who: Browser, ...people: Browser[]) => (await who.post<{ roomId: string }>(`${studio.url}/dms`, { userIds: people.map(({ userId }) => userId) })).body.roomId;
    const id = await open(maya, leo, studio.owner);
    expect([await open(leo, studio.owner, maya, maya), await open(studio.owner, leo, maya)]).toEqual([id, id]);
    const pair = await open(maya, leo);
    expect(pair).not.toBe(id);
    expect((await studio.send(leo, id, 'All three')).status).toBe(200);
    const room = async (who: Browser, want: string) => (await who.get<Bootstrap>(`${studio.url}/bootstrap`)).body.rooms.find((item) => item.id === want);
    expect(await room(maya, id)).toMatchObject({ kind: 'dm', peerId: null, memberCount: 3, unread: 1, peerIds: [leo.userId, studio.owner.userId].sort() });
    expect(await room(maya, pair)).toMatchObject({ peerId: leo.userId, peerIds: [leo.userId] });
    // Whoever isn't in it doesn't know about it, and nobody can be let in later.
    expect([await room(zoe, id), (await zoe.get(`${studio.url}/rooms/${id}/messages`)).status, (await maya.put(`${studio.url}/rooms/${id}/members/${zoe.userId}`)).status]).toEqual([undefined, 404, 403]);
    // It goes on without somebody who leaves, and ends when only one is left.
    await studio.owner.del(`${studio.url}/members/${leo.userId}`);
    expect((await studio.send(maya, id, 'Two left')).status).toBe(200);
    expect((await maya.post(`${studio.url}/dms`, { userIds: [leo.userId, zoe.userId] })).status).toBe(404);
  });

  it('keeps folders, searches and drafts to oneself, on every device', async () => {
    const studio = await createWorkspace(server, 'Order');
    const maya = await studio.add('Maya');
    const phone = await server.browser().signIn(maya.email);
    const folder = { id: crypto.randomUUID(), name: 'Clients', roomIds: [studio.generalId] };
    const search = { id: crypto.randomUUID(), name: 'invoice', query: 'q=invoice' };
    await maya.put(`${studio.url}/me/lists`, { folders: [folder] });
    await maya.put(`${studio.url}/me/lists`, { searches: [search] });
    expect((await phone.get<PersonalLists>(`${studio.url}/me/lists`)).body).toEqual({ folders: [folder], searches: [search] });
    expect((await studio.owner.get<PersonalLists>(`${studio.url}/me/lists`)).body).toEqual({ folders: [], searches: [] });
    expect((await maya.put(`${studio.url}/me/lists`, { folders: [{ ...folder, name: ' ' }] })).status).toBe(422);

    const draft = (who: Browser, body: string) => who.put(`${studio.url}/drafts`, { roomId: studio.generalId, rootId: null, body });
    const drafts = async (who: Browser) => (await who.get<DraftList>(`${studio.url}/drafts`)).body.drafts.map(({ body }) => body);
    await draft(maya, 'Dear');
    await draft(maya, 'Dear all');
    expect([await drafts(phone), await drafts(studio.owner)]).toEqual([['Dear all'], []]);
    await draft(phone, '');
    expect(await drafts(maya)).toEqual([]);
    const secret = await studio.createRoom(studio.owner, 'secret', 'private', []);
    expect((await maya.put(`${studio.url}/drafts`, { roomId: secret, rootId: null, body: 'x' })).status).toBe(404);
  });

  it('shows what is unread in one place', async () => {
    const studio = await createWorkspace(server, 'Unread');
    const maya = await studio.add('Maya');
    const design = await studio.createRoom(studio.owner, 'design', 'public', [maya.userId]);
    for (let count = 1; count <= 7; count++) await studio.send(studio.owner, design, `Line ${count}`);
    await studio.send(studio.owner, studio.generalId, 'Muted');
    await maya.patch(`${studio.url}/rooms/${studio.generalId}/preferences`, { muted: true });
    const { rooms } = (await maya.get<UnreadRooms>(`${studio.url}/unread`)).body;
    expect(rooms.map(({ roomId, messages }) => [roomId, messages.map(({ body }) => body)])).toEqual([[design, ['Line 3', 'Line 4', 'Line 5', 'Line 6', 'Line 7']]]);
    expect((await studio.owner.get<UnreadRooms>(`${studio.url}/unread`)).body.rooms).toEqual([]);
  });
});
