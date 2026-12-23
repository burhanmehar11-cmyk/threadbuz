import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EventPage, InboxPage, InboxType, Message, MessageList, MessagePage, PinList, Room, RoomList, SavedPage, ThreadList, ThreadPage } from '@threadbuz/contracts';
import { Sql, sql, withTenant } from '@threadbuz/db';
import { drain } from '@threadbuz/server';
import { desk } from './review-support.ts';
import { createWorkspace, startServer, Tab, until, type Answer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
let studio: Workspace;
let maya: Browser;
let zoe: Browser;
let leo: Browser;
beforeAll(async () => {
  server = await startServer();
  studio = await createWorkspace(server, 'Activity');
  [maya, zoe, leo] = [await studio.add('Maya'), await studio.add('Zoe'), await studio.add('Leo')];
});
afterAll(() => server.close());

const at = (path: string) => `${studio.url}${path}`;
const must = <T>(answer: Answer<T>): T => {
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
};
/** Everybody is in it, so whoever is not told was left out on purpose. */
const everyone = (name: string) => studio.createRoom(maya, name, 'public', [zoe.userId, leo.userId]);
const say = async (who: Browser, roomId: string, body: string, extra: object = {}) => must(await studio.send(who, roomId, body, extra)).messageId;
const names = (...people: Browser[]) => ({ mentionIds: people.map((person) => person.userId) });
const read = async (who: Browser, roomId: string, id: string) => must(await who.get<MessagePage>(at(`/rooms/${roomId}/messages`))).messages.find((message) => message.id === id)!;
const list = async (who: Browser) => must(await who.get<RoomList>(at('/rooms')));
const room = async (who: Browser, roomId: string): Promise<Room> => (await list(who)).rooms.find((item) => item.id === roomId)!;
const activity = async (who: Browser) => (await list(who)).activity;
const inbox = async (who: Browser, state: 'unread' | 'read' = 'unread', type?: InboxType) => must(await who.get<InboxPage>(at(`/inbox?state=${state}${type ? `&type=${type}` : ''}`))).items;
const about = async (who: Browser, roomId: string, state: 'unread' | 'read' = 'unread') => (await inbox(who, state)).filter((item) => item.message.roomId === roomId);
const react = (who: Browser, id: string, emoji: string, method: 'PUT' | 'DELETE' = 'PUT') => who.request<Message>(method, at(`/messages/${id}/reactions/${encodeURIComponent(emoji)}`), method === 'PUT' ? {} : undefined);
const thread = async (who: Browser, id: string) => must(await who.get<ThreadPage>(at(`/messages/${id}/thread`)));
const readRoom = async (who: Browser, roomId: string) => must(await who.put(at(`/rooms/${roomId}/read`), { seq: (await room(who, roomId)).headSeq }));
const owner = () => server.db.pool('migrator', 2);

describe('reactions', () => {
  it('count once per person, however often they are asked for', async () => {
    const id = await everyone('once');
    const message = await say(maya, id, 'Which one?');
    const answers = await Promise.all([...Array.from({ length: 8 }, () => react(zoe, message, '👍')), react(leo, message, '👍'), react(maya, message, '👍'), react(leo, message, '🎉')]);
    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 200));
    const reactions = (await read(zoe, id, message)).reactions;
    expect(reactions).toHaveLength(2);
    expect(reactions.find((item) => item.emoji === '👍')).toEqual({ emoji: '👍', count: 3, mine: true, userIds: expect.arrayContaining([zoe.userId, leo.userId, maya.userId]) });
    expect(reactions.find((item) => item.emoji === '🎉')).toMatchObject({ count: 1, mine: false, userIds: [leo.userId] });

    for (let round = 0; round < 2; round++) expect((await react(leo, message, '🎉', 'DELETE')).body.reactions.map((item) => item.emoji)).toEqual(['👍']);
    // Somebody else's can't be taken away.
    expect((await react(zoe, message, '👍', 'DELETE')).body.reactions).toMatchObject([{ emoji: '👍', count: 2, mine: false }]);
  });

  it('reach the others as a change of the message, and make nothing unread', async () => {
    const id = await everyone('changes');
    const message = await say(maya, id, 'Look at this');
    await readRoom(zoe, id);
    const { headSeq } = await room(zoe, id);
    await react(leo, message, '🔥');
    const log = must(await zoe.get<EventPage>(at(`/rooms/${id}/events?after=${headSeq}`)));
    expect(log.events).toMatchObject([{ type: 'message.reaction', objectId: message, actorId: leo.userId }]);
    expect(log.messages).toMatchObject([{ id: message, body: 'Look at this', updatedSeq: log.headSeq, reactions: [{ emoji: '🔥', count: 1, mine: false }] }]);
    expect(await room(zoe, id)).toMatchObject({ unread: 0, mentions: 0 });
  });

  it('take exactly one emoji, and a limited number of different ones', async () => {
    const id = await everyone('emoji');
    const message = await say(maya, id, 'Only emoji');
    for (const wrong of ['a', '+1', '👍👍', '👍 ', '<b>', '\u200b', '❤', `${'👍'.repeat(20)}`]) expect([wrong, (await react(maya, message, wrong)).status]).toEqual([wrong, 404]);
    for (const right of ['❤️', '👍🏽', '🇵🇰', '👩‍💻']) expect([right, (await react(maya, message, right)).status]).toEqual([right, 200]);
    const more = ['😀', '😁', '😂', '🤣', '😃', '😄', '😅', '😆', '😉', '😊', '😋', '😎', '😍', '😘', '🥰', '😗'];
    for (const emoji of more) expect((await react(zoe, message, emoji)).status).toBe(200);
    expect((await react(zoe, message, '🚀')).code).toBe('conflict');
    // Joining one that is there is always possible.
    expect((await react(leo, message, '😀')).body.reactions).toHaveLength(20);
  });

  it('are slowed down when somebody, or their software, does nothing else', async () => {
    const strict = await startServer({ MESSAGE_BURST: '2' });
    try {
      const team = await createWorkspace(strict, 'Flood');
      const calm = await team.add('Calm');
      const id = must(await team.send(team.owner, team.generalId, 'Quick')).messageId;
      const click = async (who: Browser, method: 'PUT' | 'DELETE') => (await who.request(method, `${team.url}/messages/${id}/reactions/${encodeURIComponent('👍')}`, method === 'PUT' ? {} : undefined)).code ?? 'ok';
      const codes = [];
      for (let index = 0; index < 8; index++) codes.push(await click(team.owner, index % 2 ? 'DELETE' : 'PUT'));
      expect(codes).toEqual([...Array.from({ length: 6 }, () => 'ok'), 'rate_limited', 'rate_limited']);
      // Others, and reading and writing, go on.
      expect(await click(calm, 'PUT')).toBe('ok');
      expect((await team.send(team.owner, team.generalId, 'Still here')).status).toBe(200);
    } finally {
      await strict.close();
    }
  });

  it('need a message that is there, in a conversation one takes part in', async () => {
    const [open, closed] = [await studio.createRoom(maya, 'open-reactions'), await studio.createRoom(maya, 'closed-reactions', 'private')];
    const [seen, unseen] = [await say(maya, open, 'public'), await say(maya, closed, 'private')];
    expect((await react(zoe, seen, '👍')).code).toBe('forbidden');
    expect((await react(zoe, unseen, '👍')).code).toBe('not_found');
    expect((await react(zoe, randomUUID(), '👍')).code).toBe('not_found');
    await react(maya, seen, '👍');
    must(await maya.del(at(`/messages/${seen}`)));
    expect((await react(maya, seen, '👍')).code).toBe('message_deleted');
    expect(await read(maya, open, seen)).toMatchObject({ body: '', reactions: [], pinned: false });
    const last = await say(maya, open, 'last');
    must(await maya.patch(at(`/rooms/${open}`), { archived: true }));
    expect((await react(maya, last, '👍')).code).toBe('room_archived');
  });

  it('tell the author once per person, and take that back together with the last one', async () => {
    const id = await everyone('told');
    const message = await say(maya, id, 'Done!');
    await react(maya, message, '🎉');
    expect(await about(maya, id)).toEqual([]);
    await react(zoe, message, '👍');
    await react(zoe, message, '🎉');
    await react(leo, message, '👍');
    const [entry, ...others] = await about(maya, id);
    expect(others).toEqual([]);
    expect(entry).toMatchObject({ type: 'reaction', count: 2, actorIds: [leo.userId, zoe.userId], unread: true, root: null, message: { id: message } });
    expect(await activity(maya)).toMatchObject({ unread: 0, reactions: expect.any(Number) });
    await react(zoe, message, '👍', 'DELETE');
    expect((await about(maya, id))[0]).toMatchObject({ count: 2 });
    await react(zoe, message, '🎉', 'DELETE');
    await react(leo, message, '👍', 'DELETE');
    expect(await about(maya, id)).toEqual([]);
  });
});

describe('pins', () => {
  it('belong to the conversation: anyone in it adds and removes them', async () => {
    const id = await everyone('pins');
    const [first, second] = [await say(maya, id, 'Wifi: guest'), await say(zoe, id, 'Address')];
    expect(must(await zoe.put<Message>(at(`/messages/${first}/pin`)))).toMatchObject({ id: first, pinned: true });
    must(await zoe.put(at(`/messages/${first}/pin`)));
    must(await maya.put(at(`/messages/${second}/pin`)));
    expect(must(await leo.get<PinList>(at(`/rooms/${id}/pins`))).pins).toMatchObject([
      { pinnedBy: maya.userId, message: { id: second, pinned: true } },
      { pinnedBy: zoe.userId, message: { id: first, body: 'Wifi: guest' } },
    ]);
    expect(must(await leo.del<Message>(at(`/messages/${first}/pin`)))).toMatchObject({ pinned: false });
    must(await zoe.del(at(`/messages/${second}`)));
    expect(must(await leo.get<PinList>(at(`/rooms/${id}/pins`))).pins).toEqual([]);
    expect((await leo.put(at(`/messages/${second}/pin`))).code).toBe('message_deleted');
  });

  it('stay unknown to people outside, and stop at a limit', async () => {
    const id = await studio.createRoom(maya, 'pins-private', 'private');
    const message = await say(maya, id, 'Secret');
    must(await maya.put(at(`/messages/${message}/pin`)));
    for (const [method, path] of [['GET', `/rooms/${id}/pins`], ['PUT', `/messages/${message}/pin`], ['DELETE', `/messages/${message}/pin`]] as const) expect([method, (await zoe.request(method, at(path))).code]).toEqual([method, 'not_found']);
    await owner().query(
      `WITH made AS (INSERT INTO messages (id, workspace_id, room_id, sender_id, client_message_id, request_digest, body, created_seq, updated_seq)
         SELECT gen_random_uuid(), $1, $2, $3, gen_random_uuid(), '\\x00', 'x', 1000 + n, 1000 + n FROM generate_series(1, 100) AS n RETURNING id)
       INSERT INTO pins (message_id, workspace_id, room_id, pinned_by) SELECT id, $1, $2, $3 FROM made LIMIT 99`,
      [studio.id, id, maya.userId],
    );
    await owner().query('UPDATE rooms SET head_seq = 2000 WHERE id = $1', [id]);
    expect((await maya.put(at(`/messages/${await say(maya, id, 'one too many')}/pin`))).code).toBe('conflict');
  });
});

describe('saved messages', () => {
  const saved = async (who: Browser, state: 'open' | 'done' = 'open') => must(await who.get<SavedPage>(at(`/saved?state=${state}`))).items;

  it('are a private list with something to do and something done', async () => {
    const id = await everyone('saved');
    const [first, second] = [await say(maya, id, 'Read this'), await say(maya, id, 'And this')];
    expect(must(await zoe.put<Message>(at(`/messages/${first}/saved`)))).toMatchObject({ saved: true });
    must(await zoe.put(at(`/messages/${second}/saved`)));
    must(await zoe.put(at(`/messages/${first}/saved`)));
    expect((await saved(zoe)).map((item) => item.message.id)).toEqual([second, first]);
    // Nobody else learns of it, not even the author.
    expect(await saved(maya)).toEqual([]);
    expect(await read(maya, id, first)).toMatchObject({ saved: false });

    expect(must(await zoe.put<Message>(at(`/messages/${first}/saved`), { state: 'done' }))).toMatchObject({ saved: false });
    expect((await saved(zoe)).map((item) => item.message.id)).toEqual([second]);
    expect(await saved(zoe, 'done')).toMatchObject([{ message: { id: first }, doneAt: expect.any(String) }]);
    // Back on the list it is the newest again.
    must(await zoe.put(at(`/messages/${first}/saved`)));
    expect((await saved(zoe)).map((item) => item.message.id)).toEqual([first, second]);
    must(await zoe.del(at(`/messages/${first}/saved`)));
    must(await zoe.del(at(`/messages/${first}/saved`)));
    must(await maya.del(at(`/messages/${second}`)));
    expect([await saved(zoe), await saved(zoe, 'done')]).toEqual([[], []]);
  });

  it('page through a long list without repeating or skipping', async () => {
    const id = await everyone('many-saved');
    const ids: string[] = [];
    for (let index = 0; index < 7; index++) ids.push(await say(maya, id, `Item ${index}`));
    for (const message of ids) must(await leo.put(at(`/messages/${message}/saved`)));
    const found: string[] = [];
    for (let next: string | null = ''; next !== null; ) {
      const page: SavedPage = must(await leo.get<SavedPage>(at(`/saved?limit=3${next ? `&before=${next}` : ''}`)));
      found.push(...page.items.map((item) => item.message.id));
      next = page.next;
    }
    expect(found).toEqual(ids.toReversed());
  });

  it('disappear with the access to their conversation, and never open a door', async () => {
    const id = await studio.createRoom(maya, 'saved-private', 'private', [zoe.userId]);
    const message = await say(maya, id, 'For us');
    expect((await leo.put(at(`/messages/${message}/saved`))).code).toBe('not_found');
    must(await zoe.put(at(`/messages/${message}/saved`)));
    must(await maya.del(at(`/rooms/${id}/members/${zoe.userId}`)));
    expect(await saved(zoe)).toEqual([]);
    expect((await zoe.del(at(`/messages/${message}/saved`))).code).toBe('not_found');
  });
});

describe('mentions', () => {
  it('reach the people a text really names, and nobody else', async () => {
    const id = await everyone('names');
    // Leo is not in the text, one id belongs to nobody, and naming oneself is no news.
    const message = await say(maya, id, 'Hey @Zoe, see what @Maya wrote', { mentionIds: [zoe.userId, leo.userId, maya.userId, randomUUID()] });
    expect((await read(leo, id, message)).mentions).toEqual([{ userId: maya.userId, label: 'Maya' }, { userId: zoe.userId, label: 'Zoe' }]);
    expect(await about(zoe, id)).toMatchObject([{ type: 'mention', count: 1, actorIds: [maya.userId], message: { id: message } }]);
    expect(await about(leo, id)).toEqual([]);
    expect(await about(maya, id)).toEqual([]);
    expect(await room(zoe, id)).toMatchObject({ unread: 1, mentions: 1 });
    expect(await room(leo, id)).toMatchObject({ unread: 1, mentions: 0 });

    await readRoom(zoe, id);
    expect(await room(zoe, id)).toMatchObject({ unread: 0, mentions: 0 });
    expect(await about(zoe, id)).toEqual([]);
    expect(await about(zoe, id, 'read')).toMatchObject([{ type: 'mention', unread: false }]);
  });

  it('can address a whole channel, but not a direct message', async () => {
    const id = await everyone('everybody');
    const message = await say(maya, id, 'Lunch, @channel?', { mentionEveryone: true });
    expect((await read(leo, id, message)).mentions).toEqual([{ userId: null, label: 'channel' }]);
    for (const who of [zoe, leo]) expect(await about(who, id)).toMatchObject([{ type: 'mention' }]);
    // The word as an example in code: the browser says that nobody is meant.
    await say(maya, id, 'Write `@channel` for that');
    expect((await about(leo, id))[0]).toMatchObject({ message: { id: message } });
    // The other way round, a request that claims it without the word means nobody either.
    await say(maya, id, 'Quiet', { mentionEveryone: true });
    expect(await about(leo, id)).toHaveLength(1);

    const { roomId } = must(await maya.post<{ roomId: string }>(at('/dms'), { userId: zoe.userId }));
    const direct = await say(maya, roomId, '@channel and @Zoe', { mentionEveryone: true, ...names(zoe) });
    expect((await read(zoe, roomId, direct)).mentions).toEqual([{ userId: zoe.userId, label: 'Zoe' }]);
  });

  it('are part of what makes two requests the same', async () => {
    const id = await everyone('same');
    const clientMessageId = randomUUID();
    const send = (extra: object) => maya.post<{ duplicate: boolean }>(at(`/rooms/${id}/messages`), { clientMessageId, body: 'Hi @channel', ...extra });
    expect((await send({ mentionEveryone: true })).body.duplicate).toBe(false);
    expect((await send({ mentionEveryone: true })).body.duplicate).toBe(true);
    expect((await send({})).code).toBe('idempotency_mismatch');
    expect(await about(zoe, id)).toHaveLength(1);
  });

  it('follow an edit in both directions', async () => {
    const id = await everyone('edited');
    const message = await say(maya, id, 'Ask @Zoe', names(zoe));
    await readRoom(leo, id);
    const edited = must(await maya.patch<Message>(at(`/messages/${message}`), { body: 'Ask @Leo', revision: 1, ...names(leo) }));
    expect(edited.mentions).toEqual([{ userId: leo.userId, label: 'Leo' }]);
    expect(await about(zoe, id)).toEqual([]);
    expect(await about(leo, id)).toMatchObject([{ type: 'mention', message: { body: 'Ask @Leo' } }]);
    // Fixing a typo is not news to somebody who has seen it.
    await readRoom(leo, id);
    must(await maya.patch(at(`/messages/${message}`), { body: 'Please ask @Leo', revision: 2, ...names(leo) }));
    expect(await about(leo, id)).toEqual([]);
    must(await maya.del(at(`/messages/${message}`)));
    expect(await about(leo, id, 'read')).toEqual([]);
  });

  it('keep the name as it was written', async () => {
    const id = await everyone('renamed');
    const message = await say(maya, id, 'Welcome @Leo', names(leo));
    must(await leo.patch(at('/me'), { displayName: 'Leonard' }));
    expect((await read(zoe, id, message)).mentions).toEqual([{ userId: leo.userId, label: 'Leo' }]);
    must(await leo.patch(at('/me'), { displayName: 'Leo' }));
  });

  it('wait for somebody who was not in the channel yet', async () => {
    const id = await studio.createRoom(maya, 'arrivals', 'public', [zoe.userId]);
    const first = await say(maya, id, 'Can @Leo help?', names(leo));
    await say(zoe, id, 'Nothing for anybody else');
    const root = await say(zoe, id, 'The other thing');
    const inside = await say(maya, id, '@Leo knows', { rootId: root, ...names(leo) });
    expect(await about(leo, id)).toEqual([]);
    must(await maya.put(at(`/rooms/${id}/members/${leo.userId}`)));
    expect((await about(leo, id)).map((item) => [item.type, item.message.id])).toEqual([['mention', inside], ['mention', first]]);
    expect(await room(leo, id)).toMatchObject({ unread: 0, mentions: 1 });
    // They were named in a thread, so its next reply is for them as well.
    await say(zoe, id, 'Does he?', { rootId: root });
    expect((await about(leo, id))[0]).toMatchObject({ type: 'reply', message: { body: 'Does he?' } });
    // Leaving and coming back tells nothing twice.
    must(await leo.put(at('/inbox/read'), { upTo: (await inbox(leo))[0]!.id }));
    must(await leo.del(at(`/rooms/${id}/members/${leo.userId}`)));
    must(await leo.put(at(`/rooms/${id}/members/${leo.userId}`)));
    expect(await about(leo, id)).toEqual([]);
  });

  it('don’t reach people outside the conversation, or whose access was ended', async () => {
    const id = await studio.createRoom(maya, 'small-circle', 'private', [zoe.userId]);
    const guest = await studio.add('Guest');
    must(await maya.put(at(`/rooms/${id}/members/${guest.userId}`)));
    const message = await say(maya, id, '@Leo, @Guest and @Zoe', names(leo, guest, zoe));
    expect(await about(leo, id)).toEqual([]);
    expect(await about(guest, id)).toHaveLength(1);
    const entry = (await about(guest, id))[0]!.id;
    must(await maya.del(at(`/rooms/${id}/members/${guest.userId}`)));
    expect(await about(guest, id)).toEqual([]);
    expect(await activity(guest)).toMatchObject({ unread: 0 });
    expect((await guest.patch(at(`/inbox/${entry}`), { read: true })).code).toBe('not_found');
    // Nor can somebody else touch the entry of a colleague.
    expect((await zoe.patch(at(`/inbox/${message}`), { cleared: true })).status).toBe(200);
    expect((await leo.patch(at(`/inbox/${message}`), { cleared: true })).code).toBe('not_found');
    must(await studio.owner.del(at(`/members/${guest.userId}`)));
    expect((await guest.get(at('/inbox?state=unread'))).status).toBe(404);
  });
});

describe('threads', () => {
  const following = async (who: Browser, roomId: string) => must(await who.get<ThreadList>(at('/threads'))).threads.filter((item) => item.root.roomId === roomId);
  const reply = (who: Browser, roomId: string, rootId: string, body: string, extra: object = {}) => say(who, roomId, body, { rootId, ...extra });
  const seen = async (who: Browser, rootId: string, seq?: string) => must(await who.put<{ lastReadSeq: string }>(at(`/messages/${rootId}/thread/read`), { seq: seq ?? (await thread(who, rootId)).headSeq }));

  it('tell whoever started one, wrote in it or was named in it', async () => {
    const id = await everyone('followers');
    const { threads } = await activity(leo);
    const root = await say(maya, id, 'Which date suits everyone?');
    expect(await following(maya, id)).toEqual([]);
    await reply(zoe, id, root, 'Friday');
    // Maya wrote the first message, so the answer is for her.
    expect(await about(maya, id)).toMatchObject([{ type: 'reply', count: 1, actorIds: [zoe.userId], message: { body: 'Friday' }, root: { id: root } }]);
    expect(await following(maya, id)).toMatchObject([{ unread: 1, root: { id: root, replyCount: 1 }, replies: [{ body: 'Friday' }] }]);
    expect(await following(zoe, id)).toMatchObject([{ unread: 0 }]);
    // Leo has nothing to do with it until somebody names him.
    expect([await about(leo, id), await following(leo, id)]).toEqual([[], []]);
    await reply(zoe, id, root, 'Or does @Leo know better?', names(leo));
    expect(await about(leo, id)).toMatchObject([{ type: 'mention', count: 1 }]);
    await reply(maya, id, root, 'Friday it is');
    expect((await about(leo, id)).map((item) => item.type).sort()).toEqual(['mention', 'reply']);
    expect(await following(leo, id)).toMatchObject([{ unread: 2 }]);
    expect(await about(zoe, id)).toMatchObject([{ type: 'reply', count: 1, actorIds: [maya.userId] }]);
    // Replies don't make the conversation itself unread.
    expect(await room(leo, id)).toMatchObject({ unread: 1, mentions: 0 });
    expect(await activity(leo)).toMatchObject({ threads: threads + 1 });
  });

  it('remember how far somebody has read, and never go back', async () => {
    const id = await everyone('positions');
    const root = await say(maya, id, 'Start');
    for (const text of ['one', 'two', 'three']) await reply(zoe, id, root, text);
    const page = await thread(maya, root);
    expect(page).toMatchObject({ following: true });
    const [one, two, three] = page.replies.map((message) => message.seq);
    expect(await seen(maya, root, two)).toEqual({ lastReadSeq: two });
    expect(await following(maya, id)).toMatchObject([{ unread: 1, lastReadSeq: two }]);
    expect((await about(maya, id))[0]).toMatchObject({ count: 1, message: { body: 'three' } });
    await seen(maya, root, one);
    expect((await thread(maya, root)).lastReadSeq).toBe(two);
    // Nothing after the newest message can be read yet.
    const { lastReadSeq } = await seen(maya, root, '9000000000000000000');
    expect(BigInt(lastReadSeq)).toBeGreaterThanOrEqual(BigInt(three!));
    expect(BigInt(lastReadSeq)).toBeLessThan(1000n);
    await reply(leo, id, root, 'four');
    expect(await following(maya, id)).toMatchObject([{ unread: 1 }]);
    expect((await thread(leo, root)).following).toBe(true);
    // Reading the conversation is not reading its threads.
    await readRoom(maya, id);
    expect(await about(maya, id)).toMatchObject([{ type: 'reply', count: 1 }]);
  });

  it('are silent for whoever asked for that, until they write again or are named', async () => {
    const id = await everyone('silence');
    const root = await say(maya, id, 'Long discussion');
    await reply(zoe, id, root, 'first');
    must(await maya.put(at(`/messages/${root}/thread/following`), { following: false }));
    expect([await about(maya, id), await following(maya, id)]).toEqual([[], []]);
    await reply(zoe, id, root, 'second');
    expect(await about(maya, id)).toEqual([]);
    await reply(zoe, id, root, 'but @Maya must see this', names(maya));
    expect(await about(maya, id)).toMatchObject([{ type: 'mention' }]);
    expect((await thread(maya, root)).following).toBe(false);
    await reply(maya, id, root, 'I do');
    expect((await thread(maya, root)).following).toBe(true);
    // Anyone in the conversation can listen without writing. They have nothing to catch up on.
    must(await leo.put(at(`/messages/${root}/thread/following`), { following: true }));
    expect(await following(leo, id)).toMatchObject([{ unread: 0 }]);
    await reply(zoe, id, root, 'more');
    expect(await about(leo, id)).toMatchObject([{ type: 'reply', count: 1 }]);
    const inside = (await thread(leo, root)).replies[0]!.id;
    expect((await leo.put(at(`/messages/${inside}/thread/following`), { following: true })).code).toBe('not_found');
  });

  it('an edited reply that names nobody any more is an ordinary reply again', async () => {
    const id = await everyone('reply-edits');
    const root = await say(zoe, id, 'Root');
    const message = await reply(maya, id, root, 'Hi @Zoe and @Leo', names(zoe, leo));
    must(await maya.patch(at(`/messages/${message}`), { body: 'Hi both', revision: 1 }));
    expect(await about(zoe, id)).toMatchObject([{ type: 'reply', message: { body: 'Hi both' } }]);
    must(await maya.patch(at(`/messages/${message}`), { body: 'Hi @Leo', revision: 2, ...names(leo) }));
    expect(await about(leo, id)).toMatchObject([{ type: 'mention', message: { body: 'Hi @Leo' } }]);
  });

  it('come in the order of their latest reply, a page at a time', async () => {
    const id = await everyone('ordered');
    const roots: string[] = [];
    for (let index = 0; index < 5; index++) {
      roots.push(await say(leo, id, `Topic ${index}`));
      await reply(leo, id, roots[index]!, 'Noted');
    }
    await reply(maya, id, roots[1]!, 'Again');
    const found: string[] = [];
    for (let next: string | null = ''; next !== null; ) {
      const page: ThreadList = must(await leo.get<ThreadList>(at(`/threads?limit=2${next ? `&before=${next}` : ''}`)));
      found.push(...page.threads.filter((item) => item.root.roomId === id).map((item) => item.root.id));
      next = page.next;
    }
    expect(found).toEqual([roots[1], roots[4], roots[3], roots[2], roots[0]]);
  });

  it('a deleted reply is nobody’s news', async () => {
    const id = await everyone('withdrawn');
    const root = await say(maya, id, 'Root');
    const message = await reply(zoe, id, root, 'Oops');
    must(await zoe.del(at(`/messages/${message}`)));
    expect([await about(maya, id), await following(maya, id)]).toEqual([[], []]);
    // The answers stay when the first message goes.
    await reply(zoe, id, root, 'Kept');
    must(await maya.del(at(`/messages/${root}`)));
    expect(await following(maya, id)).toMatchObject([{ unread: 1, root: { body: '', deletedAt: expect.any(String) }, replies: [{ body: 'Kept' }] }]);
  });
});

describe('the inbox', () => {
  it('groups what belongs together, and settles, clears and restores it as one', async () => {
    const id = await everyone('groups');
    const root = await say(maya, id, 'Root');
    for (let index = 0; index < 3; index++) await say(index % 2 ? leo : zoe, id, `Reply ${index}`, { rootId: root });
    const [entry] = await about(maya, id);
    expect(entry).toMatchObject({ type: 'reply', count: 3, actorIds: [zoe.userId, leo.userId], message: { body: 'Reply 2' } });
    const change = async (body: object) => must(await maya.patch(at(`/inbox/${entry!.id}`), body));

    await change({ read: true });
    expect([await about(maya, id), (await about(maya, id, 'read')).map((item) => item.count)]).toEqual([[], [3]]);
    await change({ read: false });
    expect(await about(maya, id)).toMatchObject([{ count: 1 }]);
    await change({ cleared: true });
    expect([await about(maya, id), await about(maya, id, 'read')]).toEqual([[], []]);
    await change({ cleared: false });
    expect(await about(maya, id)).toMatchObject([{ count: 1 }]);
    // What comes after clearing is a new reason to look.
    await change({ cleared: true });
    await say(leo, id, 'Reply 3', { rootId: root });
    expect(await about(maya, id)).toMatchObject([{ count: 1, message: { body: 'Reply 3' } }]);
  });

  it('marks everything as read up to what was on the screen', async () => {
    const reader = await studio.add('Reader');
    const id = await studio.createRoom(maya, 'read-all', 'public', [reader.userId]);
    const [one, two] = [await say(maya, id, '1 @Reader', names(reader)), await say(maya, id, '2 @Reader', names(reader))];
    await say(maya, id, '3 @Reader', names(reader));
    expect(await activity(reader)).toEqual({ unread: 3, reactions: 0, threads: 0 });
    must(await reader.put(at('/inbox/read'), { upTo: two }));
    expect((await about(reader, id)).map((item) => item.message.body)).toEqual(['3 @Reader']);
    expect((await about(reader, id, 'read')).map((item) => item.message.id)).toEqual([two, one]);
    // The conversation itself is still unread: nobody has looked at it.
    expect(await room(reader, id)).toMatchObject({ unread: 3, mentions: 1 });
  });

  it('pages, and filters by kind', async () => {
    const reader = await studio.add('Pager');
    const id = await studio.createRoom(maya, 'paged-inbox', 'public', [reader.userId]);
    for (let index = 0; index < 5; index++) await say(maya, id, `${index} @Pager`, names(reader));
    await react(maya, await say(reader, id, 'Mine'), '👍');
    const found: string[] = [];
    for (let next: string | null = ''; next !== null; ) {
      const page: InboxPage = must(await reader.get<InboxPage>(at(`/inbox?state=unread&type=mention&limit=2${next ? `&before=${next}` : ''}`)));
      expect(page.items.length).toBeGreaterThan(0);
      found.push(...page.items.map((item) => item.message.body));
      next = page.next;
    }
    expect(found).toEqual(['4 @Pager', '3 @Pager', '2 @Pager', '1 @Pager', '0 @Pager']);
    expect((await inbox(reader, 'unread', 'reaction')).map((item) => item.message.body)).toEqual(['Mine']);
    expect(await activity(reader)).toEqual({ unread: 5, reactions: 1, threads: 0 });
    expect((await reader.get(at('/inbox?state=everything'))).code).toBe('validation_failed');
  });

  it('asks for nothing in a muted conversation, and shows it again afterwards', async () => {
    const reader = await studio.add('Muted');
    const id = await studio.createRoom(maya, 'too-loud', 'public', [reader.userId]);
    const root = await say(reader, id, 'Root');
    must(await reader.patch(at(`/rooms/${id}/preferences`), { muted: true }));
    await say(maya, id, 'Hey @Muted', { rootId: root, ...names(reader) });
    await say(maya, id, 'And @Muted', names(reader));
    await react(maya, root, '👍');
    expect(await activity(reader)).toEqual({ unread: 0, reactions: 0, threads: 0 });
    expect((await about(reader, id)).map((item) => item.muted)).toEqual([true, true, true]);
    must(await reader.patch(at(`/rooms/${id}/preferences`), { muted: false }));
    expect(await activity(reader)).toEqual({ unread: 2, reactions: 1, threads: 1 });
    // Leaving a channel ends its claims too.
    must(await reader.del(at(`/rooms/${id}/members/${reader.userId}`)));
    expect(await activity(reader)).toEqual({ unread: 0, reactions: 0, threads: 0 });
    expect((await about(reader, id)).map((item) => item.muted)).toEqual([true, true, true]);
  });

  it('brings a client’s decision to whoever asked and to everyone in that thread', async () => {
    const team = desk(server, studio);
    const id = await everyone('with-client');
    const message = await team.message(zoe, id, 'Here is the draft');
    const { client } = await team.ask(studio.owner, studio.generalId, { messageId: await team.message(studio.owner, studio.generalId) });
    await client.decide(await client.open(), 'approved');
    expect(await about(studio.owner, studio.generalId)).toMatchObject([{ type: 'decision', actorIds: [], count: 1, message: { kind: 'system', notice: { outcome: 'approved' } } }]);

    must(await studio.owner.patch(at(`/members/${maya.userId}`), { canShare: true }));
    const { client: other } = await team.ask(maya, id, { messageId: message });
    await say(leo, id, 'Fingers crossed', { rootId: message });
    await other.decide(await other.open(), 'changes_requested', 'Brighter, please');
    // Maya asked, Zoe wrote the message, Leo is in the thread.
    for (const who of [maya, zoe, leo]) expect((await about(who, id)).filter((item) => item.type === 'decision')).toMatchObject([{ message: { rootId: message, notice: { outcome: 'changes_requested' } }, root: { id: message } }]);
    expect(await activity(maya)).toMatchObject({ unread: expect.any(Number) });
    await must(await maya.put(at(`/messages/${message}/thread/read`), { seq: (await room(maya, id)).headSeq }));
    expect((await about(maya, id)).filter((item) => item.type === 'decision')).toEqual([]);
  });

  it('tells a person’s own tabs, and nobody else’s, when they settle something', async () => {
    const url = await server.listen();
    const [hers, his] = [new Tab(url, { cookie: zoe.cookie, origin: server.config.APP_ORIGIN }), new Tab(url, { cookie: leo.cookie, origin: server.config.APP_ORIGIN })];
    await Promise.all([hers.connected(), his.connected()]);
    await Promise.all([hers.watch(studio.id), his.watch(studio.id)]);
    const id = await everyone('signals');
    const message = await say(maya, id, 'Hi @Zoe', names(zoe));
    await until(() => [hers, his].every((tab) => tab.rooms.some((hint) => hint.roomId === id)), 'the message');
    [hers.changes.length, his.changes.length] = [0, 0];
    must(await zoe.put(at(`/messages/${message}/saved`)));
    must(await zoe.patch(at(`/inbox/${message}`), { read: true }));
    await until(() => hers.changes.length >= 2, 'her own changes');
    expect(hers.changes.map((hint) => hint.what)).toEqual([`saved:${message}`, 'activity']);
    expect(his.changes).toEqual([]);
    hers.socket.disconnect();
    his.socket.disconnect();
  });

  it('forgets entries after three months, and keeps the messages', async () => {
    const id = await everyone('long-ago');
    const [old, recent] = [await say(maya, id, 'Old @Zoe', names(zoe)), await say(maya, id, 'New @Zoe', names(zoe))];
    await owner().query(`UPDATE inbox SET created_at = now() - interval '91 days' WHERE message_id = $1`, [old]);
    await owner().query(`INSERT INTO outbox_jobs (id, queue, kind, dedupe_key) VALUES ($1::uuid, 'maintenance', 'maintenance.hourly', $1::text)`, [randomUUID()]);
    await drain(server.worker);
    expect((await about(zoe, id)).map((item) => item.message.id)).toEqual([recent]);
    expect((await read(zoe, id, old)).body).toBe('Old @Zoe');
  });
});

describe('direct messages', () => {
  it('list the last thing said in each, to the two people in it', async () => {
    const [a, b] = [await studio.add('Ada'), await studio.add('Ben')];
    const open = async (who: Browser, other: Browser) => must(await who.post<{ roomId: string }>(at('/dms'), { userId: other.userId })).roomId;
    const [ab, az] = [await open(a, b), await open(a, zoe)];
    await say(a, ab, 'first');
    await say(b, ab, 'second');
    const gone = await say(b, ab, 'third');
    must(await b.del(at(`/messages/${gone}`)));
    await say(a, az, 'hello Zoe');
    const last = async (who: Browser) => must(await who.get<MessageList>(at('/dms'))).messages.map((message) => message.body).sort();
    expect(await last(a)).toEqual(['hello Zoe', 'second']);
    expect(await last(b)).toEqual(['second']);
    expect((await last(maya)).includes('second')).toBe(false);
  });
});

describe('the database itself', () => {
  it('lets nobody write into another person’s lists or act in their name', async () => {
    const id = await everyone('rules');
    const closed = await studio.createRoom(maya, 'rules-private', 'private');
    const [message, hidden] = [await say(maya, id, 'Hi @Leo', names(leo)), await say(maya, closed, 'Hidden')];
    must(await leo.put(at(`/messages/${message}/saved`)));
    must(await maya.put(at(`/messages/${hidden}/pin`)));
    await react(maya, hidden, '👍');
    const as = <T>(who: Browser, work: Parameters<typeof withTenant<T>>[2]) => withTenant(server.db.pool('app'), { workspaceId: studio.id, userId: who.userId }, work);
    const count = (table: string, where: string) => as(zoe, async (db) => (await db.one<{ n: number }>(new Sql([`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`], []))).n);
    expect(await count('inbox', `user_id <> '${zoe.userId}'`)).toBe(0);
    expect(await count('saved_messages', `user_id <> '${zoe.userId}'`)).toBe(0);
    expect(await count('thread_members', `user_id <> '${zoe.userId}'`)).toBe(0);
    for (const table of ['pins', 'reactions', 'mentions', 'inbox']) expect([table, await count(table, `room_id = '${closed}'`)]).toEqual([table, 0]);

    const denied = { code: '42501' };
    await expect(as(zoe, (db) => db.exec(sql`INSERT INTO inbox (id, user_id, workspace_id, room_id, type, message_id, seq) VALUES (${randomUUID()}, ${leo.userId}, ${studio.id}, ${id}, 'mention', ${message}, 1)`))).rejects.toMatchObject(denied);
    await expect(as(zoe, (db) => db.exec(sql`INSERT INTO mentions (workspace_id, room_id, message_id, user_id, label) VALUES (${studio.id}, ${id}, ${message}, ${leo.userId}, 'Leo')`))).rejects.toMatchObject(denied);
    await expect(as(zoe, (db) => db.exec(sql`INSERT INTO reactions (id, workspace_id, room_id, message_id, user_id, emoji) VALUES (${randomUUID()}, ${studio.id}, ${id}, ${message}, ${leo.userId}, '👍')`))).rejects.toMatchObject(denied);
    await expect(as(zoe, (db) => db.exec(sql`INSERT INTO pins (message_id, workspace_id, room_id, pinned_by) VALUES (${hidden}, ${studio.id}, ${closed}, ${zoe.userId})`))).rejects.toMatchObject(denied);
    await expect(as(zoe, (db) => db.exec(sql`INSERT INTO saved_messages (workspace_id, user_id, room_id, message_id) VALUES (${studio.id}, ${zoe.userId}, ${closed}, ${hidden})`))).rejects.toMatchObject(denied);
    await expect(as(zoe, (db) => db.exec(sql`UPDATE inbox SET type = 'reply'`))).rejects.toMatchObject(denied);
    // Only the author of a message can say whom it names.
    await expect(as(zoe, (db) => db.exec(sql`SELECT authz.tell_people(${message}, ${[leo.userId]}::uuid[], ${['Leo']}::text[], true)`))).rejects.toMatchObject({ code: 'TB403' });
    // A reaction can't join a message to another room.
    await expect(as(zoe, (db) => db.exec(sql`INSERT INTO reactions (id, workspace_id, room_id, message_id, user_id, emoji) VALUES (${randomUUID()}, ${studio.id}, ${studio.generalId}, ${message}, ${zoe.userId}, '👍')`))).rejects.toMatchObject({ code: '23503' });
  });

  it('keeps every count right while many people do many things at once', async () => {
    const id = await everyone('busy');
    const people = [maya, zoe, leo];
    const root = await say(maya, id, 'Everyone at once, @Zoe @Leo', names(zoe, leo));
    const target = await say(zoe, id, 'React to me');
    const work = Array.from({ length: 90 }, (_, index) => {
      const who = people[index % 3]!;
      switch (index % 9) {
        case 0:
        case 4:
          return react(who, target, ['👍', '🎉', '🔥'][index % 5 % 3]!);
        case 1:
          return react(who, target, '👍', 'DELETE');
        case 2:
          return studio.send(who, id, `Reply ${index} @Maya`, { rootId: root, ...names(maya) });
        case 3:
          return who.put(at(`/messages/${target}/pin`));
        case 5:
          return who.put(at(`/messages/${target}/saved`));
        case 6:
          return who.put(at(`/messages/${root}/thread/read`), { seq: String(index) });
        case 7:
          return who.put(at(`/rooms/${id}/read`), { seq: String(index) });
        default:
          return who.put(at('/inbox/read'), { upTo: root });
      }
    });
    const answers = await Promise.all(work);
    expect(answers.filter((answer) => answer.status !== 200).map((answer) => [answer.status, answer.code])).toEqual([]);
    const { rows } = await owner().query<{ emoji: string; n: number }>('SELECT emoji, count(*)::int AS n FROM reactions WHERE message_id = $1 GROUP BY emoji', [target]);
    const shown = (await read(maya, id, target)).reactions;
    expect(Object.fromEntries(shown.map((item) => [item.emoji, item.count]))).toEqual(Object.fromEntries(rows.map((row) => [row.emoji, row.n])));
    expect((await thread(maya, root)).replies).toHaveLength(10);
    const later = must(await maya.get<MessagePage>(at(`/rooms/${id}/messages`))).messages.find((message) => message.id === root)!;
    expect(later.replyCount).toBe(10);
  });
});
