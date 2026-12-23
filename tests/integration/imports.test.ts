import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Bootstrap, Me, MessagePage, ThreadPage } from '@threadbuz/contracts';
import { createWorkspace, PASSWORD, startServer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.close());
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => server.db.pool('migrator', 2).query<T>(text, values).then(({ rows }) => rows);
const read = async (studio: Workspace, who: Browser, room: string) => (await who.get<MessagePage>(`${studio.url}/rooms/${room}/messages?limit=50`)).body.messages;
const line = (key: string, text: string, more: object = {}) => ({ key, thread: null, author: 'Priya Shah', text, at: new Date(Number(key) * 1000).toISOString(), ...more });
const OLD = [line('1700000001.000100', 'Moodboard is up'), line('1700000002.000100', 'Lovely', { thread: '1700000001.000100', author: 'Noah Reed' }), line('1700000003.000100', 'Lunch?')];

async function bring(studio: Workspace, messages: object[], name = 'design') {
  const { id } = (await studio.owner.post<{ id: string }>(`${studio.url}/imports`)).body;
  const { roomId } = (await studio.owner.post<{ roomId: string }>(`${studio.url}/imports/${id}/rooms`, { source: 'slack:C1', name })).body;
  const sent = await studio.owner.post<{ added: number }>(`${studio.url}/imports/${id}/messages`, { roomId, messages });
  return { id, roomId, added: sent.body.added, finish: () => studio.owner.post(`${studio.url}/imports/${id}/finish`) };
}

describe('conversations from another chat', () => {
  it('arrive with their names, times and threads, once, and notify nobody', async () => {
    const studio = await createWorkspace(server, 'Movers');
    const maya = await studio.add('Maya');
    await studio.createRoom(studio.owner, 'design');
    const first = await bring(studio, OLD);
    expect([first.added, (await first.finish()).status]).toEqual([3, 200]);
    // The name was taken, so what is there is left alone.
    const { rooms } = (await maya.get<Bootstrap>(`${studio.url}/bootstrap`)).body;
    expect(rooms.find((room) => room.id === first.roomId)).toMatchObject({ name: 'design-2', joined: false, unread: 0, mentions: 0 });
    expect((await maya.put(`${studio.url}/rooms/${first.roomId}/members/${maya.userId}`)).status).toBe(200);
    const messages = await read(studio, maya, first.roomId);
    expect(messages.map(({ body, importedFrom, createdAt, replyCount, replierIds }) => [body, importedFrom, createdAt.slice(0, 10), replyCount, replierIds])).toEqual([
      ['Moodboard is up', 'Priya Shah', '2023-11-14', 1, []], ['Lunch?', 'Priya Shah', '2023-11-14', 0, []]]);
    const thread = (await maya.get<ThreadPage>(`${studio.url}/messages/${messages[0]!.id}/thread`)).body;
    expect(thread.replies.map((message) => message.importedFrom)).toEqual(['Noah Reed']);
    expect(await sql('SELECT 1 FROM inbox WHERE workspace_id = $1', [studio.id])).toEqual([]);

    // Once more with one new line: only that one is added, in the same channel.
    const second = await bring(studio, [...OLD, line('1700000004.000100', 'New since')]);
    expect([second.added, second.roomId]).toEqual([1, first.roomId]);

    // Nobody can put other words into somebody's mouth, not even whoever imported them.
    const { id, revision } = messages[0]!;
    expect((await studio.owner.patch(`${studio.url}/messages/${id}`, { body: 'I resign', revision })).status).toBe(403);
    expect((await studio.owner.del(`${studio.url}/messages/${messages[1]!.id}`)).status).toBe(200);
  });

  it('can be taken back, except where somebody has answered since', async () => {
    const studio = await createWorkspace(server, 'Regret');
    const run = await bring(studio, [...OLD, line('1700000005.000100', 'For the client')]);
    const [answered, , lunch] = [...(await read(studio, studio.owner, run.roomId))];
    expect((await studio.send(studio.owner, run.roomId, 'Still true today', { rootId: answered!.id })).status).toBe(200);
    expect(lunch!.body).toBe('For the client');
    const undo = () => studio.owner.post<{ kept: number }>(`${studio.url}/imports/${run.id}/undo`);
    expect((await undo()).body).toEqual({ kept: 1 });
    expect((await read(studio, studio.owner, run.roomId)).map(({ body, replyCount }) => [body, replyCount])).toEqual([['Moodboard is up', 1]]);
    expect((await undo()).status).toBe(404);
    // What was taken back can come again. A channel that nobody used goes with its import.
    const again = await bring(studio, OLD);
    expect([again.added, again.roomId]).toEqual([2, run.roomId]);
    const other = await createWorkspace(server, 'Clean');
    const gone = await bring(other, OLD);
    expect((await other.owner.post(`${other.url}/imports/${gone.id}/undo`)).body).toEqual({ kept: 0 });
    expect(await sql('SELECT 1 FROM rooms WHERE id = $1', [gone.roomId])).toEqual([]);
  });

  it('are only the owner’s to bring, and only into channels made for them', async () => {
    const [studio, other] = [await createWorkspace(server, 'Closed'), await createWorkspace(server, 'Elsewhere')];
    const [admin, member] = [await studio.add('Ada', 'admin'), await studio.add('Max')];
    for (const who of [admin, member, other.owner]) expect([403, 404]).toContain((await who.post(`${studio.url}/imports`)).status);
    const run = await bring(studio, OLD);
    expect((await admin.post(`${studio.url}/imports/${run.id}/messages`, { roomId: run.roomId, messages: OLD })).status).toBe(403);
    expect((await studio.owner.post(`${studio.url}/imports/${run.id}/messages`, { roomId: studio.generalId, messages: OLD })).status).toBe(404);
    expect((await other.owner.post(`${other.url}/imports/${run.id}/undo`)).status).toBe(404);
    expect((await studio.owner.post(`${studio.url}/imports/${run.id}/messages`, { roomId: run.roomId, messages: [line('1700000009.1', 'x'.repeat(4001))] })).status).toBe(422);
    await run.finish();
    expect((await studio.owner.post(`${studio.url}/imports/${run.id}/messages`, { roomId: run.roomId, messages: OLD })).status).toBe(404);
  });
});

describe('closing an account', () => {
  it('removes who it was, keeps the conversations, and never leaves a workspace without an owner', async () => {
    const studio = await createWorkspace(server, 'Stays');
    const maya = await studio.add('Maya');
    await studio.send(maya, studio.generalId, 'I was here');
    const phone = await server.browser().signIn(maya.email);
    expect((await maya.post('/api/v1/auth/close', { password: 'wrong' })).status).toBe(422);
    expect((await studio.owner.post('/api/v1/auth/close', { password: PASSWORD })).code).toBe('last_owner');
    expect((await studio.owner.get<Me>('/api/v1/me')).body.workspaces).toHaveLength(1);

    expect((await maya.post('/api/v1/auth/close', { password: PASSWORD })).status).toBe(200);
    for (const browser of [maya, phone]) expect((await browser.get('/api/v1/me')).status).toBe(401);
    expect((await server.browser().post('/api/v1/auth/sign-in', { email: maya.email, password: PASSWORD })).status).toBe(401);
    const left = JSON.stringify([
      await sql('SELECT * FROM auth."user" WHERE id = $1', [maya.userId]), await sql('SELECT * FROM memberships WHERE user_id = $1', [maya.userId]),
      await sql('SELECT * FROM invites WHERE workspace_id = $1', [studio.id])]);
    expect(left).not.toMatch(/maya/i);
    expect((await read(studio, studio.owner, studio.generalId)).map((message) => message.body)).toContain('I was here');
    // The address is free again, for somebody without any of the old access.
    const again = await server.person('Maya', maya.email);
    expect((await again.get<Me>('/api/v1/me')).body.workspaces).toEqual([]);
  });
});
