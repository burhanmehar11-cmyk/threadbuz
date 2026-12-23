import type { Bootstrap, FoundContent, InvitePeek, InviteResult, ManagedMember, MessagePage, Room } from '@threadbuz/contracts';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openToGuests } from '../../apps/server/src/http/route.ts';
import { createWorkspace, PASSWORD, startServer, Tab, until, type Browser, type TestServer } from './support.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.close());
const sql = async (text: string, values: unknown[] = []) => (await server.db.pool('migrator').query(text, values)).rows;
type Place = Awaited<ReturnType<typeof createWorkspace>>;
let count = 0;

async function guest(place: Place, name: string, company: string, roomIds: string[], end: string | null = null): Promise<Browser> {
  const email = `${name.toLowerCase()}.${++count}@${company.toLowerCase()}.example`;
  const person = await server.person(name, email);
  const answer = await place.owner.post<InviteResult>(`${place.url}/invites`, { emails: [email], guest: { company, roomIds, until: end } });
  expect(answer.status).toBe(200);
  const { token } = await server.mailTo(email, /invited you/);
  expect((await person.post('/api/v1/invites/accept', { token, displayName: name })).status).toBe(200);
  return person;
}
/** Two companies, each in a channel of its own, one channel that both share, and things that are none of their business. */
async function host() {
  const place = await createWorkspace(server, 'Host');
  const maya = await place.add('Maya');
  const [acme, bolt, shared, inner] = [await place.createRoom(place.owner, 'acme', 'private', [maya.userId]), await place.createRoom(place.owner, 'bolt', 'public', [maya.userId]), await place.createRoom(place.owner, 'shared', 'private'), await place.createRoom(place.owner, 'inner', 'private', [maya.userId])];
  const [ann, bob] = [await guest(place, 'Ann', 'Acme', [acme, shared]), await guest(place, 'Bob', 'Bolt', [bolt, shared])];
  return { place, maya, acme, bolt, shared, inner, ann, bob };
}
const open = (url: string, who: Browser) => new Tab(url, { cookie: who.cookie, origin: server.config.APP_ORIGIN });
const names = (boot: Bootstrap) => boot.members.map((member) => member.displayName).sort();

describe('guests of two companies', () => {
  it('know the chosen conversations and the people in them, and nothing else', async () => {
    const { place, maya, acme, bolt, shared, inner, ann, bob } = await host();
    for (const [room, body] of [[acme, 'citrus for Acme'], [bolt, 'citrus for Bolt'], [shared, 'citrus for all'], [inner, 'citrus margin'], [place.generalId, 'citrus everywhere']] as const) await place.send(place.owner, room, body);
    const [a, b] = [await place.bootstrap(ann), await place.bootstrap(bob)];
    expect(a.rooms.map((room) => room.name)).toEqual(['acme', 'shared']);
    expect(b.rooms.map((room) => room.name)).toEqual(['bolt', 'shared']);
    expect(names(a)).toEqual(['Ann', 'Bob', 'Maya', 'Owner']);
    expect(a.me).toMatchObject({ role: 'member', company: 'Acme' });
    expect(a.members.find((member) => member.displayName === 'Bob')!.company).toBe('Bolt');
    expect(a.rooms.find((room) => room.name === 'shared')!.companies).toEqual(['Acme', 'Bolt']);
    // Search, notes and tasks.
    await maya.post(`${place.url}/rooms/${inner}/notes`, { title: 'citrus prices' });
    await maya.post(`${place.url}/rooms/${acme}/notes`, { title: 'citrus plan' });
    const found = (await ann.get<MessagePage>(`${place.url}/search?q=citrus`)).body.messages.map((message) => message.body).sort();
    expect(found).toEqual(['citrus for Acme', 'citrus for all']);
    expect((await ann.get<FoundContent>(`${place.url}/found?q=citrus`)).body.notes.map((note) => note.title)).toEqual(['citrus plan']);
    // Reading and joining by address.
    for (const room of [bolt, inner, place.generalId]) {
      expect((await ann.get(`${place.url}/rooms/${room}/messages`)).status).toBe(404);
      expect((await ann.put(`${place.url}/rooms/${room}/members/${ann.userId}`)).status).toBe(403);
    }
    // Somebody they do not share a conversation with does not exist.
    const zoe = await place.add('Zoe');
    expect((await ann.post(`${place.url}/dms`, { userId: zoe.userId })).status).toBe(404);
    expect((await ann.post(`${place.url}/dms`, { userIds: [zoe.userId, maya.userId] })).status).toBe(404);
    expect((await ann.post(`${place.url}/dms`, { userId: maya.userId })).status).toBe(200);
    expect((await ann.get(`${place.url}/members/${zoe.userId}/avatar`)).status).toBe(404);
  });

  it('cannot run the workspace, not even with a request made by hand', async () => {
    const { place, maya, acme, ann } = await host();
    const other = await place.add('Leo');
    const tries: [string, () => Promise<{ status: number }>][] = [
      ['channel', () => ann.post(`${place.url}/rooms`, { kind: 'public', name: 'mine' })],
      ['rename', () => ann.patch(`${place.url}/rooms/${acme}`, { topic: 'x' })],
      ['bring in', () => ann.put(`${place.url}/rooms/${acme}/members/${other.userId}`)],
      ['throw out', () => ann.del(`${place.url}/rooms/${acme}/members/${maya.userId}`)],
      ['invite', () => ann.post(`${place.url}/invites`, { emails: ['x@example.com'] })],
      ['people', () => ann.get(`${place.url}/members`)],
      ['usage', () => ann.get(`${place.url}/usage`)],
      ['plan', () => ann.get(`${place.url}/plan`)],
      ['history', () => ann.get(`${place.url}/audit`)],
      ['clients', () => ann.get(`${place.url}/projects`)],
      ['reviews', () => ann.get(`${place.url}/reviews`)],
      ['export', () => ann.post(`${place.url}/exports`, { password: PASSWORD })],
      ['disconnect', () => ann.post(`${place.url}/companies/disconnect`, { company: 'Bolt' })],
      ['remove', () => ann.del(`${place.url}/members/${maya.userId}`)],
      // Members of the workspace do not decide about guests either.
      ['member opens a door', () => maya.put(`${place.url}/rooms/${place.generalId}/members/${ann.userId}`)],
      ['member makes a channel', () => maya.post(`${place.url}/rooms`, { kind: 'private', name: 'side', memberIds: [ann.userId] })],
      ['promote', () => place.owner.patch(`${place.url}/members/${ann.userId}`, { role: 'admin' })],
      ['share', () => place.owner.patch(`${place.url}/members/${ann.userId}`, { canShare: true })],
    ];
    for (const [what, attempt] of tries) expect((await attempt()).status, what).toBe(403);
    // The same rules once more in the database, for the login the server uses.
    const client = await server.db.pool('app').connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)`, [place.id, ann.userId]);
      for (const table of ['usage', 'entitlements', 'projects', 'audit_events', 'invites']) expect((await client.query(`SELECT 1 FROM ${table}`)).rowCount, table).toBe(0);
      expect((await client.query('SELECT DISTINCT room_id FROM messages')).rowCount).toBeLessThanOrEqual(2);
      await expect(client.query('INSERT INTO room_members (workspace_id, room_id, user_id) VALUES ($1, $2, $3)', [place.id, acme, other.userId])).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect([openToGuests('GET', '/something/new'), openToGuests('GET', '/bootstrap')]).toEqual([false, true]);
  });

  it('lose everything the moment their company is disconnected, and the other company loses nothing', async () => {
    const { place, maya, acme, shared, bolt, ann, bob } = await host();
    const url = await server.listen();
    const [annTab, bobTab] = [open(url, ann), open(url, bob)];
    await Promise.all([annTab.connected(), bobTab.connected()]);
    const first = await annTab.watch(place.id);
    expect(first).toMatchObject({ ok: true });
    await bobTab.watch(place.id);
    const file = await place.owner.upload(`${place.url}/rooms/${shared}/files`, await sharp({ create: { width: 40, height: 30, channels: 3, background: '#6c4bd1' } }).png().toBuffer());
    const { messageId } = (await place.send(place.owner, shared, 'Hello @Ann', { fileIds: [file.body.id], mentionIds: [ann.userId] })).body;
    expect(messageId).toBeTruthy();
    await until(() => annTab.rooms.length > 0 && bobTab.rooms.length > 0, 'both tabs to hear of the message');
    const address = `/api/v1/workspaces/${place.id}/files/${file.body.id}`;
    expect([(await ann.get(address)).status, (await bob.get(address)).status]).toEqual([200, 200]);
    expect((await ann.get<{ items: unknown[] }>(`${place.url}/inbox?state=unread`)).body.items).toHaveLength(1);
    // An invitation that is still open goes with the company.
    const late = await server.person('Late', 'late@acme.example');
    await place.owner.post(`${place.url}/invites`, { emails: ['late@acme.example'], guest: { company: 'acme', roomIds: [acme] } });
    const { token } = await server.mailTo('late@acme.example', /invited you/);

    expect((await place.owner.post(`${place.url}/companies/disconnect`, { company: 'Acme' })).body).toEqual({ count: 1 });
    await until(() => annTab.revoked.includes(place.id), 'the open tab to be told');
    expect((await late.post('/api/v1/invites/accept', { token, displayName: 'Late' })).status).toBe(409);
    for (const path of ['/bootstrap', '/search?q=hello', '/inbox?state=unread', '/found?q=hello', `/rooms/${shared}/messages`]) expect((await ann.get(place.url + path)).status, path).toBe(404);
    expect((await ann.get(address)).status).toBe(404);
    expect(await annTab.watch(place.id)).toEqual({ ok: false, code: 'not_found' });
    const [heard, others] = [annTab.rooms.length, bobTab.rooms.length];
    await place.send(maya, bolt, 'For Bolt');
    await place.send(place.owner, shared, 'Are you still there, @Ann?', { mentionIds: [ann.userId] });
    await until(() => bobTab.rooms.length > others, 'the other company to hear of it');
    expect(annTab.rooms.length).toBe(heard);
    expect(await sql(`SELECT count(*)::int AS n FROM inbox WHERE user_id = $1`, [ann.userId])).toEqual([{ n: 1 }]);
    expect((await bob.get<{ rooms: Room[] }>(`${place.url}/rooms`)).body.rooms).toHaveLength(2);
    const { members } = (await place.owner.get<{ members: ManagedMember[] }>(`${place.url}/members`)).body;
    expect(members.filter((member) => member.company).map((member) => member.displayName)).toEqual(['Bob']);
    annTab.socket.close();
    bobTab.socket.close();
  });

  it('lose access when their last day is over, before anything tidies up', async () => {
    const { place, acme, ann } = await host();
    const url = await server.listen();
    const tab = open(url, ann);
    await tab.connected();
    await tab.watch(place.id);
    expect((await place.owner.patch(`${place.url}/members/${ann.userId}`, { guestUntil: new Date(Date.now() + 3_600_000).toISOString() })).status).toBe(200);
    expect((await ann.get(`${place.url}/bootstrap`)).status).toBe(200);
    await sql(`UPDATE memberships SET guest_until = now() - interval '1 second' WHERE user_id = $1`, [ann.userId]);
    expect((await ann.get(`${place.url}/bootstrap`)).status).toBe(404);
    expect((await ann.get<{ workspaces: unknown[] }>('/api/v1/me')).body.workspaces).toEqual([]);
    const heard = tab.rooms.length;
    await place.send(place.owner, acme, 'Later');
    await sql('SELECT authz.end_guests()');
    await until(() => tab.revoked.includes(place.id), 'the open tab to be told');
    expect(tab.rooms.length).toBe(heard);
    expect(await sql(`SELECT 1 FROM room_members rm JOIN rooms r ON r.id = rm.room_id WHERE rm.user_id = $1 AND r.kind <> 'dm'`, [ann.userId])).toEqual([]);
    tab.socket.close();
  });
});

describe('the invitation of a guest', () => {
  it('says what they will see, and takes no seat', async () => {
    const place = await createWorkspace(server, 'Small', 'trial');
    const side = await place.createRoom(place.owner, 'side', 'private');
    await place.add('Maya');
    await place.add('Leo');
    const last = new Date(Date.now() + 86_400_000).toISOString();
    const zoe = await server.person('Zoe', 'zoe@acme.example');
    await place.owner.post(`${place.url}/invites`, { emails: ['zoe@acme.example'], guest: { company: ' Acme ', roomIds: [side], until: last } });
    const { token } = await server.mailTo('zoe@acme.example', /invited you/);
    const peek = (await zoe.post<InvitePeek>('/api/v1/invites/peek', { token })).body;
    expect(peek).toMatchObject({ role: 'member', guest: { company: 'Acme', rooms: ['side'] } });
    // All three seats are taken.
    expect((await zoe.post('/api/v1/invites/accept', { token, displayName: 'Zoe' })).status).toBe(200);
    expect((await place.bootstrap(zoe)).rooms.map((room) => room.name)).toEqual(['side']);
    expect((await place.owner.get<{ seats: { used: number } }>(`${place.url}/usage`)).body.seats.used).toBe(3);
    const wrong = (guest: object) => place.owner.post(`${place.url}/invites`, { emails: ['x@acme.example'], guest });
    expect((await wrong({ company: 'Acme', roomIds: [] })).status).toBe(422);
    expect((await wrong({ company: 'Acme', roomIds: [side], until: '2020-01-01T00:00:00Z' })).status).toBe(422);
    const elsewhere = await createWorkspace(server, 'Elsewhere');
    expect((await wrong({ company: 'Acme', roomIds: [elsewhere.generalId] })).status).toBe(404);
  });
});
