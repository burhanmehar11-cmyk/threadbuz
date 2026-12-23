import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { searchTerms, type FilePage, type ReviewPage, type SearchPage } from '@threadbuz/contracts';
import { desk } from './review-support.ts';
import { createWorkspace, startServer, type Answer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
let studio: Workspace;
let maya: Browser;
let zoe: Browser;
beforeAll(async () => {
  server = await startServer();
  studio = await createWorkspace(server, 'Search');
  [maya, zoe] = [await studio.add('Maya'), await studio.add('Zoe')];
});
afterAll(() => server.close());

const must = <T>(answer: Answer<T>): T => {
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
};
const say = async (who: Browser, roomId: string, body: string, extra: object = {}) => must(await studio.send(who, roomId, body, extra)).messageId;
const search = (who: Browser, q: string, more: Record<string, string> = {}) => who.get<SearchPage>(`${studio.url}/search?${new URLSearchParams({ q, ...more })}`);
const texts = async (who: Browser, q: string, more: Record<string, string> = {}) => must(await search(who, q, more)).messages.map((message) => message.body);

it('takes a question apart into words and quoted phrases', () => {
  expect(searchTerms('Friday, the "final cut" v2.1?')).toEqual(['Friday', 'the', 'final cut', 'v2.1']);
  expect(searchTerms(' ?! ... ')).toEqual([]);
  expect(searchTerms('“open end')).toEqual(['open end']);
});

describe('words', () => {
  const lines = ['Zoë’s café poster is at https://files.example/v2.1/poster.png', 'Order 4711-B ships Friday', 'v2 1 is not the same', 'لانچ جُمعہ کو ہے، ready ۲۰۲۶', 'C++ or C#?', 'Launch day 🎉 at last', '100% juice, 50 % off', '5e3abc is a commit'];
  let room: string;
  beforeAll(async () => {
    room = await studio.createRoom(maya, 'words', 'public', [zoe.userId]);
    for (const line of lines) await say(maya, room, line);
  });
  it.each([
    ['cafe', 0], ['CAFÉ zoe', 0], ['v2.1', 0], ['poster.png', 0], ['files.example', 0],
    ['4711-B', 1], ['4711', 1], ['fri', 1], ['"ships friday"', 1],
    ['جمعہ', 3], ['لانچ', 3], ['2026', 3], ['جمعه ready', 3],
    ['c++', 4], ['c#', 4], ['🎉', 5], ['100%', 6], ['5e3', 7], ['5e3abc', 7],
  ])('finds %s', async (q, line) => expect(await texts(maya, q, { room })).toEqual([lines[line]]));
  it.each(['4711-C', '"friday ships"', 'iday', 'friday sunday', '%', "';--", '\\', '&|!:*', '""'])('finds nothing for %s', async (q) => {
    const answer = await search(maya, q, { room });
    expect([answer.status, answer.body.messages]).toEqual([200, []]);
  });
  it('is not confused by quotes or very long words', async () => {
    const long = 'ab'.repeat(900);
    await say(maya, room, `it's ${long} \\ 'quoted'`);
    expect(await texts(maya, long.slice(0, 200), { room })).toHaveLength(1);
    expect(await texts(maya, "it's 'quoted'", { room })).toHaveLength(1);
    expect((await search(maya, 'x'.repeat(201))).status).toBe(422);
  });
});

it('follows edits and forgets what was deleted', async () => {
  const room = await studio.createRoom(maya, 'edits', 'public', [zoe.userId]);
  const id = await say(maya, room, 'marmalade label');
  must(await maya.patch(`${studio.url}/messages/${id}`, { body: 'honey label', mentionIds: [], revision: 1 }));
  expect([await texts(zoe, 'marmalade'), await texts(zoe, 'honey')]).toEqual([[], ['honey label']]);
  must(await maya.del(`${studio.url}/messages/${id}`));
  expect(await texts(zoe, 'honey')).toEqual([]);
});

it('narrows by conversation, person and time, newest first, page by page', async () => {
  const [one, two] = [await studio.createRoom(maya, 'one', 'public', [zoe.userId]), await studio.createRoom(maya, 'two', 'public', [zoe.userId])];
  for (let n = 1; n <= 5; n++) await say(n % 2 ? maya : zoe, n < 4 ? one : two, `pagination ${n}`);
  expect(await texts(maya, 'pagination')).toEqual([5, 4, 3, 2, 1].map((n) => `pagination ${n}`));
  expect(await texts(maya, 'pagination', { room: one })).toEqual([3, 2, 1].map((n) => `pagination ${n}`));
  expect(await texts(maya, 'pagination', { from: zoe.userId })).toEqual(['pagination 4', 'pagination 2']);
  expect(await texts(maya, 'pagination', { room: two, from: maya.userId })).toEqual(['pagination 5']);
  const third = must(await search(maya, 'pagination')).messages[2]!;
  expect(await texts(maya, 'pagination', { since: third.createdAt })).toHaveLength(3);
  expect(await texts(maya, 'pagination', { until: third.createdAt })).toEqual(['pagination 2', 'pagination 1']);
  const first = must(await search(maya, 'pagination', { limit: '3' }));
  await say(zoe, one, 'pagination 6');
  const rest = must(await search(maya, 'pagination', { limit: '3', before: first.next! }));
  expect([...first.messages, ...rest.messages].map((message) => message.body)).toEqual([5, 4, 3, 2, 1].map((n) => `pagination ${n}`));
  expect(rest.next).toBeNull();
});

describe('permission', () => {
  it('hides private channels and direct messages from everyone who is not in them, the owner included', async () => {
    const secret = await studio.createRoom(maya, 'secret', 'private', []);
    await say(maya, secret, 'periwinkle budget');
    const { roomId } = must(await maya.post<{ roomId: string }>(`${studio.url}/dms`, { userId: zoe.userId }));
    await say(maya, roomId, 'periwinkle for you');
    expect(await texts(maya, 'periwinkle')).toHaveLength(2);
    expect(await texts(zoe, 'periwinkle')).toEqual(['periwinkle for you']);
    expect(must(await search(studio.owner, 'periwinkle'))).toEqual({ messages: [], next: null });
    // Naming the conversation doesn't help, and doesn't tell that it exists.
    expect(must(await search(zoe, 'periwinkle', { room: secret }))).toEqual({ messages: [], next: null });
    // A public channel may be read by all colleagues, joined or not.
    const open = await studio.createRoom(maya, 'open', 'public', []);
    await say(maya, open, 'periwinkle for all');
    expect(await texts(studio.owner, 'periwinkle')).toEqual(['periwinkle for all']);
  });

  it('ends with the membership, in the channel and in the workspace, and never crosses to another one', async () => {
    const leo = await studio.add('Leo');
    const room = await studio.createRoom(maya, 'crew', 'private', [leo.userId]);
    await say(maya, room, 'tangerine draft');
    expect(await texts(leo, 'tangerine')).toHaveLength(1);
    must(await maya.del(`${studio.url}/rooms/${room}/members/${leo.userId}`));
    expect(await texts(leo, 'tangerine')).toEqual([]);
    const other = await createWorkspace(server, 'Elsewhere');
    await studio.send(maya, await studio.createRoom(maya, 'public-crew', 'public', []), 'tangerine public');
    expect(must(await other.owner.get<SearchPage>(`${other.url}/search?q=tangerine`)).messages).toEqual([]);
    expect((await search(other.owner, 'tangerine')).status).toBe(404);
    expect(await texts(leo, 'tangerine')).toEqual(['tangerine public']);
    must(await studio.owner.del(`${studio.url}/members/${leo.userId}`));
    expect((await search(leo, 'tangerine')).status).toBe(404);
  });
});

it('finds pictures by name and reviews by title, client, caption and answer, with the same rules', async () => {
  must(await studio.owner.patch(`${studio.url}/members/${maya.userId}`, { canShare: true }));
  const reviews = desk(server, studio);
  const room = await studio.createRoom(maya, 'sola', 'private', []);
  const { messageId, file } = await reviews.pictureMessage(maya, room);
  const { client } = await reviews.ask(maya, room, { messageId });
  await client.open();
  await client.decide((await client.read()).body, 'changes_requested', 'Please mention the harvest festival.');
  const files = async (who: Browser, q: string) => must(await who.get<FilePage>(`${studio.url}/files?${new URLSearchParams({ q })}`)).files.map((item) => item.id);
  const found = async (who: Browser, q: string) => must(await who.get<ReviewPage>(`${studio.url}/reviews?${new URLSearchParams({ q })}`)).reviews.map((review) => review.messageId);
  expect([await files(maya, 'hero v7'), await files(maya, 'poster'), await files(zoe, 'hero v7')]).toEqual([[file.id], [], []]);
  for (const q of ['citrus launch', 'sunshine', 'sola drinks', 'harvest']) expect([q, await found(maya, q), await found(zoe, q)]).toEqual([q, [messageId], []]);
  expect(await found(maya, 'pear')).toEqual([]);
  // What the client answered is also a line of the conversation.
  expect(await texts(maya, 'harvest festival')).toHaveLength(1);
});

it('refuses characters no text can hold', async () => {
  const room = await studio.createRoom(maya, 'nothing', 'public', []);
  expect((await studio.send(maya, room, 'a\u0000b')).status).toBe(422);
  expect((await search(maya, 'a\u0000b')).status).toBe(422);
});
