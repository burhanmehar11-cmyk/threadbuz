import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AlertList, Bootstrap, Member, RoomList } from '@threadbuz/contracts';
import { createWorkspace, startServer, type Answer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
let studio: Workspace;
let maya: Browser;
let zoe: Browser;
let leo: Browser;
beforeAll(async () => {
  server = await startServer();
  studio = await createWorkspace(server, 'Profiles');
  [maya, zoe, leo] = [await studio.add('Maya'), await studio.add('Zoe'), await studio.add('Leo')];
});
afterAll(() => server.close());

const at = (path: string) => `${studio.url}${path}`;
const must = <T>(answer: Answer<T>): T => {
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
};
const everyone = (name: string) => studio.createRoom(maya, name, 'public', [zoe.userId, leo.userId]);
const say = async (who: Browser, roomId: string, body: string, extra: object = {}) => must(await studio.send(who, roomId, body, extra)).messageId;
const seen = async (who: Browser, whom: Browser): Promise<Member> => must(await who.get<Bootstrap>(at('/bootstrap'))).members.find((member) => member.userId === whom.userId)!;
const alerts = async (who: Browser, after?: string) => must(await who.get<AlertList>(at(`/alerts${after ? `?after=${after}` : ''}`)));
const prefer = async (who: Browser, roomId: string, change: object) => must(await who.patch(at(`/rooms/${roomId}/preferences`), change));

describe('alerts', () => {
  it('begin with nothing and then follow what each person chose', async () => {
    const [chosen, plain, muted] = [await everyone('chosen'), await everyone('plain'), await everyone('muted')];
    await prefer(zoe, chosen, { notify: 'all' });
    await prefer(zoe, plain, { notify: 'mentions' });
    await prefer(zoe, muted, { notify: 'all', muted: true });
    await say(maya, chosen, 'Before anybody asked');
    const start = await alerts(zoe);
    expect(start.messages).toEqual([]);

    const [one, , named] = [await say(maya, chosen, 'For the whole channel'), await say(maya, plain, 'Nobody in particular'), await say(maya, plain, '@Zoe look', { mentionIds: [zoe.userId] })];
    await say(maya, muted, '@Zoe in a muted channel', { mentionIds: [zoe.userId] });
    await say(zoe, chosen, 'My own words');
    const { roomId: dm } = must(await maya.post<{ roomId: string }>(at('/dms'), { userId: zoe.userId }));
    const direct = await say(maya, dm, 'Just us');
    const news = await alerts(zoe, start.cursor);
    expect(news.messages.map((message) => message.id)).toEqual([one, named, direct]);
    expect(await alerts(zoe, news.cursor)).toEqual({ messages: [], reminders: [], cursor: news.cursor });
    // Somebody else in the same channels hears of nothing that isn't theirs.
    expect((await alerts(leo, start.cursor)).messages.map((message) => message.id)).not.toContain(direct);
  });

  it('leave out what was read elsewhere, deleted, or is in a channel somebody left', async () => {
    const id = await everyone('quiet');
    await prefer(zoe, id, { notify: 'all' });
    const { cursor } = await alerts(zoe);
    const gone = await say(maya, id, 'A slip');
    must(await maya.del(at(`/messages/${gone}`)));
    const kept = await say(maya, id, 'Still here');
    expect((await alerts(zoe, cursor)).messages.map((message) => message.id)).toEqual([kept]);
    const { rooms } = must(await zoe.get<RoomList>(at('/rooms')));
    must(await zoe.put(at(`/rooms/${id}/read`), { seq: rooms.find((room) => room.id === id)!.headSeq }));
    expect((await alerts(zoe, cursor)).messages).toEqual([]);
    await say(maya, id, 'After reading');
    must(await zoe.del(at(`/rooms/${id}/members/${zoe.userId}`)));
    expect((await alerts(zoe, cursor)).messages).toEqual([]);
  });
});

describe('a profile', () => {
  it('carries a status until its time is over', async () => {
    const until = new Date(Date.now() + 1500).toISOString();
    must(await maya.patch(at('/me'), { status: { emoji: '🌴', text: 'Away', until }, timeZone: 'Europe/Lisbon' }));
    expect(await seen(zoe, maya)).toMatchObject({ statusEmoji: '🌴', statusText: 'Away', timeZone: 'Europe/Lisbon' });
    await expect.poll(async () => (await seen(zoe, maya)).statusEmoji, { timeout: 5000 }).toBeNull();
    must(await maya.patch(at('/me'), { status: { emoji: '🎧', text: '', until: null } }));
    must(await maya.patch(at('/me'), { title: 'Design' }));
    expect(await seen(zoe, maya)).toMatchObject({ statusEmoji: '🎧', title: 'Design' });
    must(await maya.patch(at('/me'), { status: null }));
    expect(await seen(zoe, maya)).toMatchObject({ statusEmoji: null, statusText: null });
    for (const bad of [{ status: { emoji: 'x', text: '', until: null } }, { status: { emoji: '🎧', text: 'a'.repeat(101), until: null } }, { timeZone: 'Mars/Base' }]) expect((await maya.patch(at('/me'), bad)).status).toBe(422);
  });

  it('has a small picture that only colleagues can load', async () => {
    const photo = await sharp({ create: { width: 256, height: 200, channels: 3, background: '#7c4dff' } }).jpeg().withExif({ IFD0: { Copyright: 'secret-note' } }).toBuffer();
    must(await maya.put(at('/me/avatar'), { image: photo.toString('base64') }));
    const address = (await seen(zoe, maya)).avatar!;
    expect(address).toContain(`/members/${maya.userId}/avatar?v=`);
    const { status, headers, bytes: body } = await zoe.get(address);
    expect([status, headers['content-type']]).toEqual([200, 'image/webp']);
    expect(await sharp(body).metadata()).toMatchObject({ width: 192, height: 192, format: 'webp' });
    expect(body.includes('secret-note')).toBe(false);

    const stranger = await createWorkspace(server, 'Elsewhere');
    expect((await stranger.owner.get(address)).status).toBe(404);
    expect((await server.browser().get(address)).status).toBe(401);
    expect((await maya.put(at('/me/avatar'), { image: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') })).status).toBe(415);
    must(await maya.del(at('/me/avatar')));
    expect((await seen(zoe, maya)).avatar).toBeNull();
    expect((await zoe.get(address)).status).toBe(404);
  });
});
