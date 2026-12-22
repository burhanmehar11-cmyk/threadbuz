import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EventPage, Message, MessagePage, Room, ThreadPage } from '@threadbuz/contracts';
import { createWorkspace, startServer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
let studio: Workspace;
let maya: Browser;
let zoe: Browser;
beforeAll(async () => {
  server = await startServer();
  studio = await createWorkspace(server, 'Messages');
  [maya, zoe] = [await studio.add('Maya'), await studio.add('Zoe')];
});
afterAll(() => server.close());

const page = async (who: Browser, roomId: string, query = '') => (await who.get<MessagePage>(`${studio.url}/rooms/${roomId}/messages${query}`)).body;
const events = async (who: Browser, roomId: string, after: string) => (await who.get<EventPage>(`${studio.url}/rooms/${roomId}/events?after=${after}`)).body;
const room = async (who: Browser, roomId: string) => (await who.get<{ rooms: Room[] }>(`${studio.url}/rooms`)).body.rooms.find((item) => item.id === roomId);

describe('rooms', () => {
  it('shows public channels to the team and private ones only to the people in them', async () => {
    const open = await studio.createRoom(maya, 'Open House');
    const closed = await studio.createRoom(maya, 'accounts', 'private', [studio.owner.userId]);
    expect(await room(zoe, open)).toMatchObject({ name: 'open-house', joined: false, unread: 0, memberCount: 1 });
    expect(await room(zoe, closed)).toBeUndefined();
    expect(await room(studio.owner, closed)).toMatchObject({ joined: true, kind: 'private', memberCount: 2 });
    for (const path of ['messages', 'events?after=0', 'members']) expect((await zoe.get(`${studio.url}/rooms/${closed}/${path}`)).status).toBe(404);
    // Being an admin or owner opens no doors: a private room of others stays unknown.
    const personal = await studio.createRoom(maya, 'maya-only', 'private');
    expect(await room(studio.owner, personal)).toBeUndefined();
    expect((await studio.owner.put(`${studio.url}/rooms/${personal}/members/${studio.owner.userId}`)).status).toBe(404);
    expect((await studio.owner.patch(`${studio.url}/rooms/${personal}`, { archived: true })).status).toBe(404);
  });

  it('refuses a public name twice, but never reveals that a private channel has it', async () => {
    await studio.createRoom(maya, 'launch-plan', 'private');
    expect((await zoe.post(`${studio.url}/rooms`, { kind: 'public', name: 'Launch Plan' })).status).toBe(201);
    expect((await zoe.post(`${studio.url}/rooms`, { kind: 'public', name: 'launch-plan' })).code).toBe('name_taken');
    expect((await zoe.post(`${studio.url}/rooms`, { kind: 'public', name: '!!!' })).code).toBe('validation_failed');
  });

  it('lets people read a public channel before joining, but not write in it', async () => {
    const id = await studio.createRoom(maya, 'readable');
    await studio.send(maya, id, 'hello');
    expect((await page(zoe, id)).messages.map((message) => message.body)).toEqual(['hello']);
    expect((await studio.send(zoe, id, 'me too')).code).toBe('forbidden');
    expect((await zoe.put(`${studio.url}/rooms/${id}/read`, { seq: '1' })).code).toBe('forbidden');
    expect((await zoe.put(`${studio.url}/rooms/${id}/members/${zoe.userId}`)).status).toBe(200);
    // Joining starts with nothing unread.
    expect(await room(zoe, id)).toMatchObject({ joined: true, unread: 0, memberCount: 2 });
    expect((await studio.send(zoe, id, 'me too')).status).toBe(200);
    expect((await zoe.del(`${studio.url}/rooms/${id}/members/${zoe.userId}`)).status).toBe(200);
    expect((await studio.send(zoe, id, 'gone')).code).toBe('forbidden');
  });

  it('controls who adds, removes, renames and archives', async () => {
    const id = await studio.createRoom(maya, 'project-x', 'private');
    expect((await zoe.put(`${studio.url}/rooms/${id}/members/${zoe.userId}`)).status).toBe(404);
    expect((await maya.put(`${studio.url}/rooms/${id}/members/${zoe.userId}`)).status).toBe(200);
    expect((await maya.put(`${studio.url}/rooms/${id}/members/${randomUUID()}`)).status).toBe(404);
    expect((await zoe.patch(`${studio.url}/rooms/${id}`, { name: 'mine' })).code).toBe('forbidden');
    expect((await zoe.patch(`${studio.url}/rooms/${id}`, { topic: 'Anyone here can set this' })).status).toBe(200);
    expect((await zoe.del(`${studio.url}/rooms/${id}/members/${maya.userId}`)).code).toBe('forbidden');
    expect((await maya.del(`${studio.url}/rooms/${id}/members/${zoe.userId}`)).status).toBe(200);
    expect(await room(zoe, id)).toBeUndefined();
    expect((await maya.del(`${studio.url}/rooms/${id}/members/${maya.userId}`)).code).toBe('conflict');
    expect((await maya.patch(`${studio.url}/rooms/${id}`, { name: 'Project Y', archived: true })).status).toBe(200);
    expect(await room(maya, id)).toMatchObject({ name: 'project-y', topic: 'Anyone here can set this', archivedAt: expect.any(String) });
    expect((await studio.send(maya, id, 'too late')).code).toBe('room_archived');
    expect((await maya.patch(`${studio.url}/rooms/${id}`, { archived: false })).status).toBe(200);
    expect((await studio.send(maya, id, 'back again')).status).toBe(200);
    expect((await studio.owner.patch(`${studio.url}/rooms/${studio.generalId}`, { archived: true })).code).toBe('conflict');
    expect((await maya.del(`${studio.url}/rooms/${studio.generalId}/members/${maya.userId}`)).code).toBe('conflict');
  });

  it('opens one direct conversation per pair, however many tabs ask at once', async () => {
    const answers = await Promise.all(Array.from({ length: 12 }, (_, index) => (index % 2 ? maya : zoe).post<{ roomId: string }>(`${studio.url}/dms`, { userId: index % 2 ? zoe.userId : maya.userId })));
    expect(new Set(answers.map((answer) => answer.body.roomId)).size).toBe(1);
    const id = answers[0]!.body.roomId;
    expect(await room(maya, id)).toMatchObject({ kind: 'dm', name: null, peerId: zoe.userId, memberCount: 2, sharingEnabled: false });
    expect(await room(zoe, id)).toMatchObject({ peerId: maya.userId });
    expect(await room(studio.owner, id)).toBeUndefined();
    expect((await studio.owner.get(`${studio.url}/rooms/${id}/messages`)).status).toBe(404);
    expect((await maya.put(`${studio.url}/rooms/${id}/members/${studio.owner.userId}`)).code).toBe('forbidden');
    expect((await maya.patch(`${studio.url}/rooms/${id}`, { topic: 'x' })).code).toBe('forbidden');
    expect((await maya.post(`${studio.url}/dms`, { userId: maya.userId })).code).toBe('bad_request');
    expect((await maya.post(`${studio.url}/dms`, { userId: randomUUID() })).code).toBe('not_found');
  });

  it('keeps a conversation with someone who left, but closes it for new messages', async () => {
    const leaver = await studio.add('Short Stay');
    const { roomId } = (await maya.post<{ roomId: string }>(`${studio.url}/dms`, { userId: leaver.userId })).body;
    await studio.send(leaver, roomId, 'bye');
    await studio.owner.del(`${studio.url}/members/${leaver.userId}`);
    expect((await page(maya, roomId)).messages.map((message) => message.body)).toEqual(['bye']);
    expect((await studio.send(maya, roomId, 'hello?')).code).toBe('forbidden');
  });
});

describe('sending', () => {
  it('stores a message once, however often the same request arrives', async () => {
    const id = await studio.createRoom(maya, 'retries');
    const clientMessageId = randomUUID();
    const attempts = await Promise.all(Array.from({ length: 10 }, () => maya.post<{ messageId: string; seq: string; duplicate: boolean; message: Message }>(`${studio.url}/rooms/${id}/messages`, { clientMessageId, body: 'only once' })));
    expect(new Set(attempts.map((answer) => `${answer.body.messageId}/${answer.body.seq}`)).size).toBe(1);
    expect(attempts.filter((answer) => !answer.body.duplicate)).toHaveLength(1);
    expect(attempts[0]!.body.message).toMatchObject({ body: 'only once', clientMessageId, senderId: maya.userId, revision: 1, rootId: null });
    expect((await page(maya, id)).messages).toHaveLength(1);
    expect((await maya.post(`${studio.url}/rooms/${id}/messages`, { clientMessageId, body: 'something else' })).code).toBe('idempotency_mismatch');
    // Another person may happen to use the same id.
    await zoe.put(`${studio.url}/rooms/${id}/members/${zoe.userId}`);
    expect((await zoe.post(`${studio.url}/rooms/${id}/messages`, { clientMessageId, body: 'mine' })).status).toBe(200);
    // A late retry still gets its answer after the channel was archived.
    await maya.patch(`${studio.url}/rooms/${id}`, { archived: true });
    expect((await maya.post<{ duplicate: boolean }>(`${studio.url}/rooms/${id}/messages`, { clientMessageId, body: 'only once' })).body.duplicate).toBe(true);
  });

  it('numbers simultaneous messages without gaps or repeats', async () => {
    const id = await studio.createRoom(maya, 'parallel', 'public', [zoe.userId, studio.owner.userId]);
    const start = BigInt((await page(maya, id)).headSeq);
    const people = [maya, zoe, studio.owner];
    const sent = await Promise.all(Array.from({ length: 30 }, (_, index) => studio.send(people[index % 3]!, id, `message ${index}`)));
    expect(sent.every((answer) => answer.status === 200)).toBe(true);
    const seqs = sent.map((answer) => BigInt(answer.body.seq)).sort((x, y) => (x < y ? -1 : 1));
    expect(seqs).toEqual(Array.from({ length: 30 }, (_, index) => start + BigInt(index + 1)));
    const log = await events(zoe, id, String(start));
    expect(log.events.map((event) => event.seq)).toEqual(seqs.map(String));
    expect(log.messages).toHaveLength(30);
  });

  it('rejects empty and oversized text, and keeps awkward text exactly', async () => {
    expect((await studio.send(maya, studio.generalId, '   \n ')).code).toBe('validation_failed');
    expect((await studio.send(maya, studio.generalId, 'x'.repeat(4001))).code).toBe('validation_failed');
    const text = '<img src=x onerror=alert(1)> \u202Eevil\u202C\nسلام دنیا 👩‍👩‍👧 "quotes" \\ %s $1 ${x}';
    const sent = await studio.send(maya, studio.generalId, text);
    expect((await page(zoe, studio.generalId)).messages.find((message) => message.id === sent.body.messageId)!.body).toBe(text);
    expect((await maya.post(`${studio.url}/rooms/${studio.generalId}/messages`, { clientMessageId: randomUUID(), body: 'x', fileIds: [randomUUID()] })).status).toBeGreaterThanOrEqual(400);
  });

  it('threads replies one level deep, inside one room', async () => {
    const id = await studio.createRoom(maya, 'threads', 'public', [zoe.userId]);
    const other = await studio.createRoom(maya, 'threads-two');
    const root = (await studio.send(maya, id, 'question')).body;
    const reply = (await studio.send(zoe, id, 'answer', { rootId: root.messageId })).body;
    await studio.send(maya, id, 'thanks', { rootId: root.messageId });
    expect((await studio.send(maya, id, 'deeper', { rootId: reply.messageId })).code).toBe('bad_request');
    expect((await studio.send(maya, other, 'crossed', { rootId: root.messageId })).code).toBe('not_found');
    const main = await page(maya, id);
    expect(main.messages.map((message) => message.body)).toEqual(['question']);
    expect(main.messages[0]).toMatchObject({ replyCount: 2, replierIds: [maya.userId, zoe.userId], lastReplyAt: expect.any(String) });
    const thread = (await zoe.get<ThreadPage>(`${studio.url}/messages/${root.messageId}/thread`)).body;
    expect([thread.root.body, thread.replies.map((message) => message.body)]).toEqual(['question', ['answer', 'thanks']]);
    expect((await zoe.get(`${studio.url}/messages/${reply.messageId}/thread`)).status).toBe(404);
    // A reply also brings the changed root, so its reply count updates everywhere.
    const log = await events(maya, id, reply.seq);
    expect(log.messages.map((message) => message.body)).toEqual(['question', 'thanks']);
  });

  it('slows one person down without slowing the others', async () => {
    const strict = await startServer({ MESSAGE_BURST: '3' });
    try {
      const team = await createWorkspace(strict, 'Flood');
      const calm = await team.add('Calm');
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await team.send(team.owner, team.generalId, `${i}`)).code ?? 'ok');
      expect(codes).toEqual(['ok', 'ok', 'ok', 'rate_limited', 'rate_limited']);
      expect((await team.send(calm, team.generalId, 'hi')).status).toBe(200);
    } finally {
      await strict.close();
    }
  });

  it('is refused while the workspace is read-only', async () => {
    const paused = await createWorkspace(server, 'Paused');
    await paused.send(paused.owner, paused.generalId, 'before');
    await server.db.pool('migrator', 1).query(`UPDATE workspaces SET status = 'read_only' WHERE id = $1`, [paused.id]);
    expect((await paused.send(paused.owner, paused.generalId, 'after')).code).toBe('workspace_read_only');
    expect((await paused.owner.get<MessagePage>(`${paused.url}/rooms/${paused.generalId}/messages`)).body.messages.map((message) => message.body)).toEqual(['before']);
    expect((await paused.owner.post(`${paused.url}/rooms`, { kind: 'public', name: 'no' })).code).toBe('forbidden');
  });
});

describe('history', () => {
  it('pages backwards without gaps, opens around a message, and reads nothing twice', async () => {
    const id = await studio.createRoom(maya, 'history');
    const sent: { messageId: string; seq: string }[] = [];
    for (let i = 0; i < 23; i++) sent.push((await studio.send(maya, id, `m${i}`)).body);
    const newest = await page(maya, id, '?limit=10');
    expect([newest.messages.map((message) => message.body), newest.hasOlder]).toEqual([Array.from({ length: 10 }, (_, i) => `m${i + 13}`), true]);
    const middle = await page(maya, id, `?limit=10&before=${newest.messages[0]!.seq}`);
    const oldest = await page(maya, id, `?limit=10&before=${middle.messages[0]!.seq}`);
    expect([...oldest.messages, ...middle.messages].map((message) => message.body)).toEqual(Array.from({ length: 13 }, (_, i) => `m${i}`));
    expect(oldest.hasOlder).toBe(false);
    const around = await page(maya, id, `?limit=6&around=${sent[11]!.messageId}`);
    expect([around.messages.map((message) => message.body), around.hasOlder, around.hasNewer]).toEqual([['m9', 'm10', 'm11', 'm12', 'm13', 'm14'], true, true]);
    expect((await maya.get(`${studio.url}/rooms/${id}/messages?around=${randomUUID()}`)).status).toBe(404);
    for (const bad of ['limit=0', 'limit=101', 'before=abc', 'before=-1', 'around=1']) expect((await maya.get(`${studio.url}/rooms/${id}/messages?${bad}`)).code).toBe('validation_failed');
  });

  it('replays what was missed, and asks for a fresh page when the log is too short', async () => {
    const id = await studio.createRoom(maya, 'replay');
    const first = (await studio.send(maya, id, 'one')).body;
    await studio.send(maya, id, 'two');
    await studio.send(maya, id, 'three');
    const missed = await events(maya, id, first.seq);
    expect([missed.messages.map((message) => message.body), missed.resyncRequired]).toEqual([['two', 'three'], false]);
    expect(await events(maya, id, missed.headSeq)).toEqual({ events: [], messages: [], headSeq: missed.headSeq, resyncRequired: false });
    await server.db.pool('migrator', 1).query('DELETE FROM room_events WHERE room_id = $1 AND seq <= $2', [id, String(BigInt(first.seq) + 1n)]);
    expect((await events(maya, id, first.seq)).resyncRequired).toBe(true);
    expect((await events(maya, id, '999999')).resyncRequired).toBe(true);
  });
});

describe('editing and deleting', () => {
  it('lets only the author change a message, and notices an older draft', async () => {
    const id = await studio.createRoom(maya, 'edits', 'public', [zoe.userId]);
    const { messageId, seq } = (await studio.send(maya, id, 'teh plan')).body;
    const url = `${studio.url}/messages/${messageId}`;
    expect((await zoe.patch(url, { body: 'mine', revision: 1 })).code).toBe('forbidden');
    expect((await zoe.del(url)).code).toBe('forbidden');
    const edited = await maya.patch<Message>(url, { body: 'the plan', revision: 1 });
    expect(edited.body).toMatchObject({ body: 'the plan', revision: 2, editedAt: expect.any(String), seq });
    expect((await maya.patch(url, { body: 'another tab', revision: 1 })).code).toBe('stale_version');
    // Repeating an edit that already landed is not a conflict.
    expect((await maya.patch<Message>(url, { body: 'the plan', revision: 1 })).body.revision).toBe(2);
    expect((await events(zoe, id, seq)).events.map((event) => event.type)).toEqual(['message.edited']);
  });

  it('removes deleted words everywhere, including from the log and earlier versions', async () => {
    const id = await studio.createRoom(maya, 'deletes', 'public', [zoe.userId]);
    const start = (await page(maya, id)).headSeq;
    const root = (await studio.send(maya, id, 'draft SECRET-ONE')).body;
    await maya.patch(`${studio.url}/messages/${root.messageId}`, { body: 'draft SECRET-TWO', revision: 1 });
    const reply = (await studio.send(zoe, id, 'reply SECRET-THREE', { rootId: root.messageId })).body;
    expect((await zoe.del(`${studio.url}/messages/${reply.messageId}`)).status).toBe(200);
    expect((await maya.del<Message>(`${studio.url}/messages/${root.messageId}`)).body).toMatchObject({ body: '', deletedAt: expect.any(String), replyCount: 0 });
    expect((await maya.del(`${studio.url}/messages/${root.messageId}`)).status).toBe(200);
    expect((await maya.patch(`${studio.url}/messages/${root.messageId}`, { body: 'undo', revision: 2 })).code).toBe('message_deleted');
    // A device that was offline for all of it learns the end state, never the words.
    const replay = JSON.stringify(await events(zoe, id, start));
    expect(replay).not.toContain('SECRET');
    const { rows } = await server.db.pool('migrator', 1).query(`SELECT (SELECT string_agg(m::text, ' ') FROM messages m WHERE room_id = $1) || coalesce((SELECT string_agg(r::text, ' ') FROM message_revisions r WHERE room_id = $1), '') AS text`, [id]);
    expect(rows[0].text).not.toContain('SECRET');
  });
});

describe('read positions', () => {
  it('count what others wrote, only move forward, and stop at the newest message', async () => {
    const id = await studio.createRoom(maya, 'unread', 'public', [zoe.userId]);
    const first = (await studio.send(maya, id, 'one')).body;
    await studio.send(maya, id, 'two');
    const last = (await studio.send(maya, id, 'three')).body;
    await studio.send(maya, id, 'in a thread', { rootId: first.messageId });
    expect((await room(zoe, id))!.unread).toBe(3);
    // Your own messages are never unread to you.
    expect((await room(maya, id))!.unread).toBe(0);
    const read = (seq: string) => zoe.put<{ lastReadSeq: string }>(`${studio.url}/rooms/${id}/read`, { seq });
    expect((await read(first.seq)).body.lastReadSeq).toBe(first.seq);
    expect((await room(zoe, id))!.unread).toBe(2);
    await read(last.seq);
    // Another device that was behind cannot make it unread again.
    expect((await read(first.seq)).body.lastReadSeq).toBe(last.seq);
    expect((await room(zoe, id))!.unread).toBe(0);
    const head = (await page(zoe, id)).headSeq;
    expect((await read('9223372036854775807')).body.lastReadSeq).toBe(head);
    expect((await read('99999999999999999999')).code).toBe('validation_failed');
  });

  it('keep each person’s star, mute and notification choice to themselves', async () => {
    const id = await studio.createRoom(maya, 'prefs', 'public', [zoe.userId]);
    expect((await maya.patch(`${studio.url}/rooms/${id}/preferences`, { starred: true, muted: true, notify: 'mentions' })).status).toBe(200);
    expect(await room(maya, id)).toMatchObject({ starred: true, muted: true, notify: 'mentions' });
    expect(await room(zoe, id)).toMatchObject({ starred: false, muted: false, notify: 'all' });
  });
});
