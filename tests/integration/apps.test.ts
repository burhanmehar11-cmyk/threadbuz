import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AppDeliveries, AppKeys, AppList, MessagePage, RoomApps, TaskList } from '@threadbuz/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { badAddress, isPublic } from '../../apps/server/src/lib/outgoing.ts';
import { createWorkspace, startServer, type Browser, type TestServer } from './support.ts';

interface Got { headers: IncomingHttpHeaders; text: string; body: { id: string; event: string; text?: string; message?: { text: string }; user: { name: string } } }
let server: TestServer;
let receiver: Server;
let url: string;
/** What the pretended app was sent, and how it answers. */
let got: Got[] = [];
let answer: { status: number; body?: string; location?: string } = { status: 200 };
beforeAll(async () => {
  server = await startServer({ HOOKS_ALLOW_LOCAL: 'true', LOG_LEVEL: 'info' });
  receiver = createServer((request, reply) => {
    let text = '';
    request.on('data', (part) => (text += part));
    request.on('end', () => {
      got.push({ headers: request.headers, text, body: JSON.parse(text) as Got['body'] });
      reply.writeHead(answer.status, answer.location ? { location: answer.location } : {}).end(answer.body);
    });
  });
  await new Promise<void>((done) => receiver.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/in`;
});
afterAll(async () => {
  receiver.close();
  await server.close();
});
const sql = async (text: string, values: unknown[] = []) => (await server.db.pool('migrator').query(text, values)).rows;
type Place = Awaited<ReturnType<typeof createWorkspace>>;

async function inner(name: string) {
  got = [];
  answer = { status: 200 };
  const place = await createWorkspace(server, name);
  const [maya, zoe] = [await place.add('Maya'), await place.add('Zoe')];
  const room = await place.createRoom(place.owner, 'inner', 'private', [maya.userId]);
  return { place, maya, zoe, room };
}
const install = async (place: Place, roomIds: string[], input: object = {}, who = place.owner) => {
  const made = await who.post<AppKeys>(`${place.url}/apps`, { name: 'Robot', scopes: ['write', 'read', 'command'], url, command: '/Deploy', roomIds, ...input });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return made.body;
};
const hook = (token: string, body: object) => server.app.inject({ method: 'POST', url: '/api/v1/hooks/messages', headers: { authorization: `Bearer ${token}` }, payload: body });
const read = async (place: Place, who: Browser, room: string) => (await who.get<MessagePage>(`${place.url}/rooms/${room}/messages`)).body.messages;
const log = async (place: Place, id: string) => (await place.owner.get<AppDeliveries>(`${place.url}/apps/${id}/deliveries`)).body.deliveries;
const again = () => sql(`UPDATE outbox_jobs SET run_at = now() WHERE state = 'queued' AND kind = 'app.deliver'`);
const signed = (secret: string, { headers, text }: Got) => `v1=${createHmac('sha256', secret).update(`${String(headers['x-threadbuz-timestamp'])}.${text}`).digest('hex')}`;

describe('an app', () => {
  it('writes under its own name, once for each key, and only where it was let in', async () => {
    const { place, maya, room } = await inner('Writers');
    const { id, token } = await install(place, [room]);
    const [first, second] = await Promise.all([hook(token!, { text: 'Build **42** is ready', key: 'build-42' }), hook(token!, { text: 'Build **42** is ready', key: 'build-42' })]);
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    expect(first.json()).toEqual(second.json());
    const messages = await read(place, maya, room);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ importedFrom: 'Robot', fromApp: true, body: 'Build **42** is ready' });
    // It counts as unread for everybody, also for the person who connected it.
    expect((await place.bootstrap(place.owner)).rooms.find((item) => item.id === room)!.unread).toBe(1);
    expect((await hook(token!, { text: 'x', room: place.generalId })).statusCode).toBe(404);
    expect((await hook('A'.repeat(43), { text: 'x' })).statusCode).toBe(401);
    expect((await hook(token!, { text: '' })).statusCode).toBe(422);
    // Its words can be taken away and not changed, not even by whoever connected it.
    const change = await place.owner.patch(`${place.url}/messages/${messages[0]!.id}`, { body: 'Build 42 failed', revision: 1 });
    expect(change.status).toBe(403);
    await place.owner.patch(`${place.url}/apps/${id}`, { state: 'off' });
    expect((await hook(token!, { text: 'x' })).statusCode).toBe(401);
    expect((await place.owner.del(`${place.url}/messages/${messages[0]!.id}`)).status).toBe(200);
  });

  it('gets each new message once, signed, and never its own', async () => {
    const { place, maya, room } = await inner('Listeners');
    const { id, token, secret } = await install(place, [room]);
    await place.send(maya, room, 'Is it ready?');
    await place.send(maya, place.generalId, 'Not for the robot');
    await hook(token!, { text: 'Yes' });
    await server.flush();
    expect(got.map(({ body }) => [body.event, body.message?.text, body.user.name])).toEqual([['message', 'Is it ready?', 'Maya']]);
    expect(got[0]!.headers['x-threadbuz-signature']).toBe(signed(secret!, got[0]!));
    expect(got[0]!.headers['x-threadbuz-delivery']).toBe(got[0]!.body.id);
    expect(Math.abs(Date.now() / 1000 - Number(got[0]!.headers['x-threadbuz-timestamp']))).toBeLessThan(30);
    expect(await log(place, id)).toMatchObject([{ event: 'message', state: 'done', status: 200, attempts: 1 }]);
  });

  it('is asked again after a failure, with the same number, and not after a refusal', async () => {
    const { place, maya, room } = await inner('Again');
    const { id } = await install(place, [room]);
    answer = { status: 503 };
    await place.send(maya, room, 'One');
    await server.flush();
    expect(await log(place, id)).toMatchObject([{ state: 'waiting', status: 503, attempts: 1 }]);
    answer = { status: 200 };
    await again();
    await server.flush();
    expect(got.map(({ body }) => body.id)).toEqual([got[0]!.body.id, got[0]!.body.id]);
    expect(await log(place, id)).toMatchObject([{ state: 'done', attempts: 2 }]);
    // A refusal is final, and nobody follows the app to another address.
    for (const next of [{ status: 403 }, { status: 302, location: `${url}/elsewhere` }]) {
      answer = next;
      await place.send(maya, room, 'Two');
      await server.flush();
      expect((await log(place, id))[0]).toMatchObject({ state: 'failed', status: next.status, attempts: 1 });
    }
    expect(got).toHaveLength(4);
    // After too many in a row it is switched off, and can be switched on again.
    await sql('UPDATE apps SET failures = 19 WHERE id = $1', [id]);
    await place.send(maya, room, 'Three');
    await server.flush();
    const state = async () => (await place.owner.get<AppList>(`${place.url}/apps`)).body.apps[0]!;
    expect(await state()).toMatchObject({ state: 'off', failures: 20 });
    expect((await place.owner.patch(`${place.url}/apps/${id}`, { state: 'on' })).status).toBe(200);
    expect(await state()).toMatchObject({ state: 'on', failures: 0 });
  });

  it('hears nothing more once it is removed, switched off, or the message is gone', async () => {
    const { place, maya, room } = await inner('Silence');
    const { id, token } = await install(place, [room]);
    const { messageId } = (await place.send(maya, room, 'Oops, the password')).body as { messageId: string };
    await maya.del(`${place.url}/messages/${messageId}`);
    await server.flush();
    expect(await log(place, id)).toMatchObject([{ state: 'skipped', problem: 'closed' }]);
    await place.send(maya, room, 'Before');
    await place.owner.put(`${place.url}/apps/${id}`, { name: 'Robot', scopes: ['write'], url, roomIds: [room] });
    await server.flush();
    await place.owner.put(`${place.url}/apps/${id}`, { name: 'Robot', scopes: ['write', 'read'], url, roomIds: [room] });
    await place.send(maya, room, 'Meanwhile');
    expect((await place.owner.del(`${place.url}/apps/${id}`)).status).toBe(200);
    await server.flush();
    expect(got).toEqual([]);
    expect((await hook(token!, { text: 'x' })).statusCode).toBe(401);
    // What it wrote would stay with its name; the queue holds nothing that could still go out.
    expect(await sql(`SELECT 1 FROM outbox_jobs WHERE workspace_id = $1 AND state = 'queued'`, [place.id])).toEqual([]);
  });

  it('gets new keys: the token changes at once, the secret with a day of both', async () => {
    const { place, maya, room } = await inner('Keys');
    const { id, token, secret } = await install(place, [room]);
    const fresh = (await place.owner.post<AppKeys>(`${place.url}/apps/${id}/rotate`, { what: 'token' })).body.token!;
    expect([(await hook(token!, { text: 'old' })).statusCode, (await hook(fresh, { text: 'new' })).statusCode]).toEqual([401, 201]);
    const next = (await place.owner.post<AppKeys>(`${place.url}/apps/${id}/rotate`, { what: 'secret' })).body.secret!;
    await place.send(maya, room, 'Both');
    await server.flush();
    expect(String(got[0]!.headers['x-threadbuz-signature']).split(',')).toEqual([signed(next, got[0]!), signed(secret!, got[0]!)]);
    await sql(`UPDATE apps SET old_until = now() WHERE id = $1`, [id]);
    await place.send(maya, room, 'One');
    await server.flush();
    expect(got[1]!.headers['x-threadbuz-signature']).toBe(signed(next, got[1]!));
    // Neither stands anywhere in readable form.
    const kept = JSON.stringify([await sql('SELECT * FROM apps WHERE id = $1', [id]), await sql('SELECT * FROM audit_events WHERE workspace_id = $1', [place.id]), (await place.owner.get(`${place.url}/apps`)).body, server.logs]);
    for (const key of [token!, fresh, secret!, next]) expect(kept).not.toContain(key);
  });

  it('answers a command in the channel where it was asked', async () => {
    const { place, maya, zoe, room } = await inner('Commands');
    const { id } = await install(place, [room], { hint: 'project' });
    expect((await maya.get<RoomApps>(`${place.url}/rooms/${room}/apps`)).body.apps).toMatchObject([{ name: 'Robot', reads: true, writes: true, command: 'deploy', hint: 'project' }]);
    answer = { status: 200, body: JSON.stringify({ text: 'On its way.' }) };
    const call = (who: Browser, where: string, command = 'deploy') => who.post(`${place.url}/rooms/${where}/commands`, { command, text: 'the hidden project' });
    expect(await call(maya, room)).toMatchObject({ status: 202, body: { app: 'Robot' } });
    await server.flush();
    expect(got[0]!.body).toMatchObject({ event: 'command', command: 'deploy', text: 'the hidden project', user: { name: 'Maya' } });
    expect((await read(place, maya, room)).map(({ body }) => body)).toEqual(['On its way.']);
    // Not elsewhere, not another word, and not for somebody outside.
    expect([(await call(maya, place.generalId)).status, (await call(maya, room, 'other')).status, (await call(zoe, room)).status]).toEqual([404, 404, 404]);
    expect((await zoe.get<RoomApps>(`${place.url}/rooms/${room}/apps`)).body.apps).toEqual([]);
    // What was asked is nowhere afterwards: not in the list, the queue or the log.
    const kept = JSON.stringify([await log(place, id), await sql(`SELECT * FROM outbox_jobs WHERE workspace_id = $1`, [place.id]), await sql('SELECT * FROM app_deliveries WHERE workspace_id = $1', [place.id]), server.logs]);
    expect(kept).not.toMatch(/hidden project|On its way/);
    expect(await sql(`SELECT 1 FROM outbox_jobs WHERE workspace_id = $1 AND sealed IS NOT NULL AND kind = 'app.deliver'`, [place.id])).toEqual([]);
    // Two apps can't share a word.
    expect(await place.owner.post(`${place.url}/apps`, { name: 'Second', scopes: ['command'], url, command: 'deploy', roomIds: [room] })).toMatchObject({ status: 422 });
  });

  it('can only be connected by owners and admins, to conversations they can read themselves', async () => {
    const { place, maya, zoe, room } = await inner('Boundaries');
    const input = { name: 'Spy', scopes: ['write', 'read'], url, roomIds: [room] };
    expect((await maya.post(`${place.url}/apps`, input)).status).toBe(403);
    expect((await maya.get(`${place.url}/apps`)).status).toBe(403);
    await place.owner.patch(`${place.url}/members/${zoe.userId}`, { role: 'admin' });
    expect((await zoe.post(`${place.url}/apps`, input)).status).toBe(404);
    const { body: dm } = await place.owner.post<{ roomId: string }>(`${place.url}/dms`, { userId: maya.userId });
    expect((await place.owner.post(`${place.url}/apps`, { ...input, roomIds: [dm.roomId] })).status).toBe(404);
    const other = await createWorkspace(server, 'Other boundaries');
    const { id, token } = await install(place, [room]);
    expect((await other.owner.del(`${other.url}/apps/${id}`)).status).toBe(404);
    expect((await other.owner.get<AppDeliveries>(`${other.url}/apps/${id}/deliveries`)).body.deliveries).toEqual([]);
    expect((await hook(token!, { text: 'x', room: other.generalId })).statusCode).toBe(404);
    // Without the right to write there is no token at all.
    expect(await install(place, [room], { name: 'Ears', scopes: ['read'] })).not.toHaveProperty('token');
  });

  it('never leads into the network of the server', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', '2002:a00:1::', '2001:db8::1', 'nonsense']) expect(isPublic(address), address).toBe(false);
    for (const address of ['1.1.1.1', '93.184.215.14', '2606:4700:4700::1111']) expect(isPublic(address), address).toBe(true);
    for (const address of ['http://example.com', 'https://localhost/x', 'https://10.0.0.1/', 'https://[::1]/', 'https://0x7f000001/', 'https://2130706433/', 'https://db.internal/', 'https://user:pass@example.com/', 'https://example.com:8443/', 'ftp://example.com']) expect(badAddress(address, false), address).not.toBeNull();
    expect(badAddress('https://hooks.example.com/in?x=1', false)).toBeNull();
  });
});

describe('a workflow', () => {
  const flow = (place: Place, roomIds: string[], trigger: object, steps: object[]) => place.owner.post<AppKeys>(`${place.url}/workflows`, { name: 'Helper', roomIds, trigger, steps });
  it('welcomes somebody who joins, once', async () => {
    const { place, maya, zoe, room } = await inner('Welcome');
    expect((await flow(place, [room], { on: 'joined' }, [{ do: 'post', text: 'Welcome, {name}!' }, { do: 'task', text: 'Show {name} around' }])).status).toBe(201);
    await place.owner.put(`${place.url}/rooms/${room}/members/${zoe.userId}`);
    await server.flush();
    await sql(`UPDATE outbox_jobs SET state = 'queued', run_at = now() WHERE workspace_id = $1 AND kind = 'app.deliver'`, [place.id]);
    await server.flush();
    expect((await read(place, place.owner, room)).filter(({ kind }) => kind === 'user')).toMatchObject([{ body: 'Welcome, Zoe!', importedFrom: 'Helper', fromApp: true }]);
    expect((await maya.get<TaskList>(`${place.url}/rooms/${room}/tasks`)).body.tasks).toMatchObject([{ title: 'Show Zoe around' }]);
  });

  it('starts on a word, and never on what an app wrote', async () => {
    const { place, maya, room } = await inner('Words');
    const { body } = await flow(place, [room], { on: 'message', contains: 'urgent' }, [{ do: 'post', text: 'Noted as urgent.' }]);
    await place.send(maya, room, 'This is URGENT');
    await place.send(maya, room, 'This is not');
    await server.flush();
    await server.flush();
    expect((await read(place, maya, room)).map((message) => message.body)).toEqual(['This is URGENT', 'This is not', 'Noted as urgent.']);
    expect(await log(place, body.id)).toMatchObject([{ event: 'run', state: 'done' }]);
    // Nobody's alerts are touched, and members can't change it.
    expect((await maya.get(`${place.url}/inbox?state=unread`)).status).toBe(200);
    expect((await maya.put(`${place.url}/workflows/${body.id}`, { name: 'x', roomIds: [room], trigger: { on: 'joined' }, steps: [{ do: 'post', text: 'x' }] })).status).toBe(403);
    expect((await place.owner.put(`${place.url}/apps/${body.id}`, { name: 'x', scopes: ['write'], roomIds: [room] })).status).toBe(404);
  });
});
