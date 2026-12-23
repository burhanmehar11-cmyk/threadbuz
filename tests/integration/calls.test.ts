import { createHmac } from 'node:crypto';
import type { CallList, JoinedCall, KeptCall, Signal, SignalList } from '@threadbuz/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkspace, startServer, Tab, until, type Browser, type TestServer } from './support.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer({ ENABLE_MEDIA_CALLS: 'true', CALL_PEOPLE: '3', CALL_STUN_URLS: 'stun:stun.example:3478', CALL_TURN_URLS: 'turn:relay.example:3478', CALL_TURN_SECRET: 'a-secret-of-the-relay', CALL_RELAY_BYTES: '1000' });
});
afterAll(() => server.close());
const sql = async (text: string, values: unknown[] = []) => (await server.db.pool('migrator').query(text, values)).rows;

type Place = Awaited<ReturnType<typeof createWorkspace>>;
const quiet = { audio: true, video: false };
const calls = async (place: Place, who: Browser) => (await who.get<CallList>(`${place.url}/calls`)).body.calls;
const join = (place: Place, who: Browser, room: string) => who.post<JoinedCall>(`${place.url}/rooms/${room}/call`, quiet);
const keep = async (place: Place, who: Browser, peer: string, relayed = 0) => (await who.put<KeptCall>(`${place.url}/calls/people/${peer}`, { ...quiet, screen: false, relayed })).body.here;
const offer: Signal = { type: 'offer', sdp: 'v=0', round: 1 };
async function calling(name: string) {
  const place = await createWorkspace(server, name);
  await place.owner.patch(place.url, { callsEnabled: true });
  return place;
}

describe('calls', () => {
  it('are off until the workspace turns them on, and end when it turns them off', async () => {
    const place = await createWorkspace(server, 'Quiet');
    const maya = await place.add('Maya');
    expect((await join(place, place.owner, place.generalId)).status).toBe(403);
    expect((await maya.patch(place.url, { callsEnabled: true })).status).toBe(403);
    expect((await place.owner.patch(place.url, { callsEnabled: true })).status).toBe(200);
    const { body: mine } = await join(place, maya, place.generalId);
    expect(await keep(place, maya, mine.peerId)).toBe(true);
    await place.owner.patch(place.url, { callsEnabled: false });
    expect(await keep(place, maya, mine.peerId)).toBe(false);
    expect((await join(place, maya, place.generalId)).status).toBe(403);
  });

  it('connect people of one conversation, and nobody else', async () => {
    const place = await calling('Talks');
    const [maya, leo, zoe] = [await place.add('Maya'), await place.add('Leo'), await place.add('Zoe')];
    const room = await place.createRoom(place.owner, 'inner', 'private', [maya.userId, leo.userId]);
    const { body: first } = await join(place, maya, room);
    const { body: second } = await join(place, leo, room);
    expect(second.callId).toBe(first.callId);
    expect((await calls(place, place.owner))[0]).toMatchObject({ roomId: room, startedBy: maya.userId, people: [{ id: first.peerId, userId: maya.userId, audio: true }, { id: second.peerId, userId: leo.userId }] });
    // Somebody outside learns nothing, not even that there is a call.
    expect(await calls(place, zoe)).toEqual([]);
    expect((await join(place, zoe, room)).status).toBe(404);
    const signals = (who: Browser, peer: string, after = '0') => who.get<SignalList>(`${place.url}/calls/people/${peer}/signals?after=${after}`);
    const send = (who: Browser, from: string, to: string) => who.post(`${place.url}/calls/people/${from}/signals`, { to, signal: offer });
    expect((await send(leo, second.peerId, first.peerId)).status).toBe(200);
    expect((await send(zoe, second.peerId, first.peerId)).status).toBe(404);
    expect((await send(leo, first.peerId, second.peerId)).status).toBe(404);
    const heard = (await signals(maya, first.peerId)).body.signals;
    expect(heard).toMatchObject([{ from: second.peerId, signal: offer }]);
    expect((await signals(maya, first.peerId, heard[0]!.id)).body.signals).toEqual([]);
    expect((await signals(leo, first.peerId)).body.signals).toEqual([]);
    // Two workspaces know nothing of each other.
    const other = await calling('Others');
    const { body: there } = await join(other, other.owner, other.generalId);
    expect((await send(leo, second.peerId, there.peerId)).status).toBe(404);
  });

  it('stop at once for somebody who is taken out', async () => {
    const place = await calling('Out');
    const [maya, leo] = [await place.add('Maya'), await place.add('Leo')];
    const room = await place.createRoom(place.owner, 'inner', 'private', [maya.userId, leo.userId]);
    const [one, two] = [(await join(place, maya, room)).body, (await join(place, leo, room)).body];
    await place.owner.del(`${place.url}/rooms/${room}/members/${leo.userId}`);
    expect(await keep(place, leo, two.peerId)).toBe(false);
    expect((await calls(place, maya))[0]!.people.map(({ userId }) => userId)).toEqual([maya.userId]);
    expect((await leo.post(`${place.url}/calls/people/${two.peerId}/signals`, { to: one.peerId, signal: offer })).status).toBe(404);
    // Leaving the workspace ends it too, and the last one ends the call.
    await place.owner.del(`${place.url}/members/${maya.userId}`);
    expect(await calls(place, place.owner)).toEqual([]);
    expect(await sql('SELECT 1 FROM calls WHERE id = $1 AND ended_at IS NOT NULL', [one.callId])).toHaveLength(1);
  });

  it('hold a few people, count a vanished browser out, and move with somebody who joins again', async () => {
    const place = await calling('Full');
    const people = [await place.add('A'), await place.add('B'), await place.add('C'), await place.add('D')];
    const joined = [];
    for (const who of people.slice(0, 3)) joined.push((await join(place, who, place.generalId)).body);
    const full = await join(place, people[3]!, place.generalId);
    expect([full.status, (full.body as unknown as { error: { message: string } }).error.message]).toEqual([409, 'This call is full. Up to 3 people can take part.']);
    const again = (await join(place, people[0]!, place.generalId)).body;
    expect(await keep(place, people[0]!, joined[0]!.peerId)).toBe(false);
    expect(await keep(place, people[0]!, again.peerId)).toBe(true);
    await sql(`UPDATE call_people SET seen_at = now() - interval '1 minute' WHERE id = $1`, [joined[1]!.peerId]);
    expect((await calls(place, place.owner))[0]!.people).toHaveLength(2);
    expect((await join(place, people[3]!, place.generalId)).status).toBe(200);
    // Many at the same moment never exceed the limit.
    const crowd = await calling('Crowd');
    const many = await Promise.all(['A', 'B', 'C', 'D', 'E', 'F'].map((name) => crowd.add(name)));
    const answers = await Promise.all(many.map((who) => join(crowd, who, crowd.generalId)));
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(3);
    expect(new Set(answers.flatMap(({ status, body }) => (status === 200 ? [body.callId] : [])))).toHaveProperty('size', 1);
  });

  it('tell the others at once', async () => {
    const place = await calling('Told');
    const leo = await place.add('Leo');
    const address = await server.listen();
    const tab = new Tab(address, { cookie: leo.cookie, origin: 'http://localhost:3000' });
    await tab.connected();
    await tab.watch(place.id);
    await join(place, place.owner, place.generalId);
    await until(() => tab.changes.some(({ what }) => what === 'calls'), 'news of the call');
    tab.socket.close();
  });

  it('offer a relay with a login that ends, until its month is used up', async () => {
    const place = await calling('Relay');
    const { body } = await join(place, place.owner, place.generalId);
    expect(body.relay).toBe(true);
    const [, relay] = body.iceServers;
    expect(relay!.credential).toBe(createHmac('sha1', 'a-secret-of-the-relay').update(relay!.username!).digest('base64'));
    expect(Number(relay!.username!.split(':')[0])).toBeGreaterThan(Date.now() / 1000);
    expect(await keep(place, place.owner, body.peerId, 1500)).toBe(true);
    const { body: later } = await join(place, place.owner, place.generalId);
    expect([later.relay, later.iceServers]).toEqual([false, [{ urls: ['stun:stun.example:3478'] }]]);
  });
});

describe('voice messages', () => {
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('....webm....A_OPUS....sound')]);
  it('are kept like pictures, and only if they are sound', async () => {
    const place = await createWorkspace(server, 'Voices');
    const [maya, zoe] = [await place.add('Maya'), await place.add('Zoe')];
    const room = await place.createRoom(place.owner, 'inner', 'private', [maya.userId]);
    const sent = await maya.upload(`${place.url}/rooms/${room}/files`, webm, { name: 'Voice message 0-07.webm', type: 'audio/webm' });
    expect(sent.body).toMatchObject({ name: 'Voice message 0-07.webm', mime: 'audio/webm', width: null, height: null });
    await place.send(maya, room, '', { fileIds: [sent.body.id] });
    const heard = await place.owner.get(`${place.url}/files/${sent.body.id}`);
    expect([heard.status, heard.headers['content-type'], heard.bytes.equals(webm)]).toEqual([200, 'audio/webm', true]);
    expect((await zoe.get(`${place.url}/files/${sent.body.id}`)).status).toBe(404);
    for (const fake of [Buffer.from('<html>webm A_OPUS'), Buffer.concat([webm, Buffer.from('V_VP9')]).subarray(0, 80)]) {
      expect((await maya.upload(`${place.url}/rooms/${room}/files`, fake, { name: 'x.webm', type: 'audio/webm' })).status).toBe(415);
    }
  });
});
