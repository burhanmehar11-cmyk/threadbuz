import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ClientEvents, PresenceSnapshot, RoomHint, ServerEvents, TypingHint, WatchReply, WorkspaceHint } from '@threadbuz/contracts';
import { buildApp } from '@threadbuz/server';
import { io, type Socket } from 'socket.io-client';
import { createWorkspace, ORIGIN, startServer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
let address: string;
let studio: Workspace;
let maya: Browser;
let zoe: Browser;
const open: Tab[] = [];
beforeAll(async () => {
  server = await startServer();
  address = await server.listen();
  studio = await createWorkspace(server, 'Live');
  [maya, zoe] = [await studio.add('Maya'), await studio.add('Zoe')];
});
afterEach(() => {
  for (const tab of open.splice(0)) tab.socket.disconnect();
});
afterAll(() => server.close());

/** One browser tab's socket, remembering everything it was sent. */
class Tab {
  readonly socket: Socket<ServerEvents, ClientEvents>;
  readonly rooms: RoomHint[] = [];
  readonly changes: WorkspaceHint[] = [];
  readonly typing: TypingHint[] = [];
  readonly revoked: string[] = [];
  presence: PresenceSnapshot | null = null;
  ended = false;
  constructor(url: string, headers: Record<string, string>) {
    this.socket = io(url, { transports: ['websocket'], extraHeaders: headers, reconnection: false, forceNew: true });
    this.socket.on('room.changed', (hint) => this.rooms.push(hint));
    this.socket.on('workspace.changed', (hint) => this.changes.push(hint));
    this.socket.on('typing', (hint) => this.typing.push(hint));
    this.socket.on('presence', (snapshot) => (this.presence = snapshot));
    this.socket.on('access.revoked', (hint) => this.revoked.push(hint.workspaceId));
    this.socket.on('session.ended', () => (this.ended = true));
    open.push(this);
  }
  connected = () =>
    new Promise<void>((resolve, reject) => {
      this.socket.once('connect', resolve);
      this.socket.once('connect_error', reject);
    });
  watch = (workspaceId: string) => new Promise<WatchReply>((resolve) => this.socket.emit('watch', { workspaceId }, resolve));
}
const connect = async (who: Browser, workspaceId: string | null = studio.id, url = address) => {
  const tab = new Tab(url, { origin: ORIGIN, cookie: who.cookie });
  await tab.connected();
  if (workspaceId) expect((await tab.watch(workspaceId)).ok).toBe(true);
  return tab;
};
const until = async (check: () => boolean, what: string, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Waited too long for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
/** Long enough for a hint that should not come to have come. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

describe('connecting', () => {
  it('needs this site’s origin and a live, confirmed session', async () => {
    const attempt = async (headers: Record<string, string>) => {
      try {
        await new Tab(address, headers).connected();
        return 'connected';
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(await attempt({ origin: ORIGIN, cookie: maya.cookie })).toBe('connected');
    expect(await attempt({ origin: ORIGIN })).toBe('unauthenticated');
    expect(await attempt({ origin: ORIGIN, cookie: 'tb.session_token=made.up' })).toBe('unauthenticated');
    expect(await attempt({ origin: 'https://evil.example', cookie: maya.cookie })).toBe('websocket error');
    expect(await attempt({ cookie: maya.cookie })).toBe('websocket error');
  });

  it('tells a member the current positions, and a stranger nothing', async () => {
    const tab = await connect(maya, null);
    const reply = await tab.watch(studio.id);
    expect(reply.ok && reply.rooms.map((room) => room.roomId)).toEqual([studio.generalId]);
    const stranger = await server.person('Socket Stranger');
    const other = await connect(stranger, null);
    expect(await other.watch(studio.id)).toEqual({ ok: false, code: 'not_found' });
    expect(await other.watch(randomUUID())).toEqual({ ok: false, code: 'not_found' });
    expect(await new Promise((resolve) => other.socket.emit('watch', { workspaceId: 'x' }, resolve))).toEqual({ ok: false, code: 'bad_request' });
    other.socket.emit('view', { roomId: studio.generalId });
    await studio.send(maya, studio.generalId, 'not for strangers');
    await until(() => tab.rooms.length > 0, 'the member’s hint');
    await settle();
    expect([other.rooms, other.changes, other.presence]).toEqual([[], [], null]);
  });

  it('asks browsers to hang up in quiet times only where open connections cost something', async () => {
    const tab = await connect(maya, null);
    expect(await tab.watch(studio.id)).toMatchObject({ ok: true, restMs: null });
    const costly = await buildApp({ config: server.config, pool: server.db.pool('app'), suspends: { idleMs: 5000, restMs: 300_000, onBackground: () => undefined } });
    try {
      const other = await connect(maya, null, await costly.listen({ port: 0, host: '127.0.0.1' }));
      expect(await other.watch(studio.id)).toMatchObject({ ok: true, restMs: 300_000 });
      other.socket.disconnect();
    } finally {
      await costly.close();
    }
  });
});

describe('hints', () => {
  it('reach everyone in the room and carry no text', async () => {
    const [a, b] = [await connect(maya), await connect(zoe)];
    const sent = await studio.send(maya, studio.generalId, 'the quiet part');
    for (const tab of [a, b]) {
      await until(() => tab.rooms.some((hint) => BigInt(hint.seq) >= BigInt(sent.body.seq)), 'a hint');
      expect(tab.rooms.at(-1)).toEqual({ workspaceId: studio.id, roomId: studio.generalId, seq: sent.body.seq });
    }
  });

  it('stay inside private rooms, and follow a public room only while someone looks at it', async () => {
    const secret = await studio.createRoom(maya, 'hush', 'private');
    const lobby = await studio.createRoom(maya, 'lobby');
    const [a, b] = [await connect(maya), await connect(zoe)];
    b.socket.emit('view', { roomId: secret });
    await studio.send(maya, secret, 'x');
    await studio.send(maya, lobby, 'x');
    await until(() => a.rooms.length >= 2, 'hints for the participant');
    await settle();
    expect(b.rooms).toEqual([]);
    b.socket.emit('view', { roomId: lobby });
    await settle();
    await studio.send(maya, lobby, 'y');
    await until(() => b.rooms.length === 1, 'the viewer’s hint');
    expect(b.rooms[0]!.roomId).toBe(lobby);
  });

  it('stop at the moment someone is taken out of a room or the workspace', async () => {
    const id = await studio.createRoom(maya, 'leaving', 'private', [zoe.userId]);
    const [a, b] = [await connect(maya), await connect(zoe)];
    b.socket.emit('view', { roomId: id });
    await studio.send(maya, id, 'one');
    await until(() => b.rooms.some((hint) => hint.roomId === id), 'a hint while in the room');
    await maya.del(`${studio.url}/rooms/${id}/members/${zoe.userId}`);
    await until(() => b.changes.some((hint) => hint.what === 'rooms'), 'word that the room list changed');
    const seen = b.rooms.length;
    await studio.send(maya, id, 'two');
    await until(() => a.rooms.length >= 3, 'the participant’s hints');
    await settle();
    expect(b.rooms.length).toBe(seen);

    const leaver = await studio.add('Cut Off');
    const c = await connect(leaver);
    await studio.owner.del(`${studio.url}/members/${leaver.userId}`);
    await until(() => c.revoked.includes(studio.id), 'word that access ended');
    const before = c.rooms.length;
    await studio.send(maya, studio.generalId, 'after they left');
    await settle();
    expect(c.rooms.length).toBe(before);
    expect(await c.watch(studio.id)).toEqual({ ok: false, code: 'not_found' });
  });

  it('end with the session, on sign-out and on password reset', async () => {
    const person = await studio.add('Signs Out');
    const phone = await server.browser().signIn(person.email);
    const [laptopTab, phoneTab] = [await connect(person), await connect(phone)];
    await person.post('/api/v1/auth/sign-out');
    await until(() => laptopTab.ended && !laptopTab.socket.connected, 'the signed-out tab to close');
    expect(phoneTab.socket.connected).toBe(true);
    await server.browser().post('/api/v1/auth/recovery', { email: person.email });
    const { token } = await server.mailTo(person.email, /Reset/);
    await server.browser().post('/api/v1/auth/reset', { token, password: 'brand new password' });
    await until(() => phoneTab.ended && !phoneTab.socket.connected, 'every other tab to close');
  });

  it('come back after the signal connection was cut, with a request to catch up', async () => {
    const tab = await connect(maya);
    const cut = await server.db.pool('migrator', 1).query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'threadbuz-signals'`);
    expect(cut.rows[0].n).toBe(1);
    // Only the server's own role may end its connections.
    await server.db.pool('app', 1).query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'threadbuz-signals'`);
    await until(() => tab.changes.some((hint) => hint.what === 'resync'), 'a request to catch up');
    const sent = await studio.send(zoe, studio.generalId, 'after the cut');
    await until(() => tab.rooms.some((hint) => hint.seq === sent.body.seq), 'hints to work again');
  });

  it('work between two servers that share a database', async () => {
    const second = await buildApp({ config: server.config, pool: server.db.pool('app') });
    try {
      const url = await second.listen({ port: 0, host: '127.0.0.1' });
      const [here, there] = [await connect(maya), await connect(zoe, studio.id, url)];
      const sent = await studio.send(maya, studio.generalId, 'across servers');
      for (const tab of [here, there]) await until(() => tab.rooms.some((hint) => hint.seq === sent.body.seq), 'the hint on both servers');
      await until(() => Boolean(here.presence?.online.includes(zoe.userId) && there.presence?.online.includes(maya.userId)), 'presence on both servers');
      here.socket.emit('view', { roomId: studio.generalId });
      there.socket.emit('view', { roomId: studio.generalId });
      await settle();
      there.socket.emit('typing', { roomId: studio.generalId, rootId: null });
      await until(() => here.typing.length === 1, 'typing from the other server');
      expect(here.typing[0]).toEqual({ roomId: studio.generalId, rootId: null, userId: zoe.userId });
      expect(there.typing).toEqual([]);
    } finally {
      for (const tab of open.splice(0)) tab.socket.disconnect();
      await second.close();
    }
  });
});

describe('typing and presence', () => {
  it('shows typing only to people looking at a room they may read', async () => {
    const id = await studio.createRoom(maya, 'typing', 'private', [studio.owner.userId]);
    const [a, b, c] = [await connect(maya), await connect(studio.owner), await connect(zoe)];
    for (const tab of [a, b, c]) tab.socket.emit('view', { roomId: id });
    await settle();
    // Somebody outside the room cannot announce themselves in it.
    c.socket.emit('typing', { roomId: id, rootId: null });
    a.socket.emit('typing', { roomId: id, rootId: null });
    a.socket.emit('typing', { roomId: id, rootId: null });
    await until(() => b.typing.length > 0, 'typing');
    await settle();
    expect([a.typing, b.typing.map((hint) => hint.userId), c.typing]).toEqual([[], [maya.userId], []]);
  });

  it('follows the most active tab, and survives a page reload', async () => {
    const watcher = await connect(studio.owner);
    const [one, two] = [await connect(maya), await connect(maya)];
    await until(() => Boolean(watcher.presence?.online.includes(maya.userId)), 'online');
    one.socket.emit('activity', { active: false });
    await settle();
    expect(watcher.presence!.online).toContain(maya.userId);
    two.socket.emit('activity', { active: false });
    await until(() => Boolean(watcher.presence?.away.includes(maya.userId)), 'away');
    one.socket.disconnect();
    two.socket.disconnect();
    const again = await connect(maya);
    await until(() => Boolean(watcher.presence?.online.includes(maya.userId)), 'online after a reload');
    again.socket.disconnect();
    await until(() => !watcher.presence!.online.includes(maya.userId) && !watcher.presence!.away.includes(maya.userId), 'offline', 8000);
  });

  it('tells the last change even if the database is slow, and leaves nobody behind when a server stops', async () => {
    const pool = server.db.pool('app');
    const query = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
    // The first change is stuck behind other work for a moment, later ones are not.
    const slow = [400, 0, 0];
    const busy = new Proxy(pool, {
      get(target, key) {
        if (key !== 'query') return Reflect.get(target, key, target) as unknown;
        return async (...args: unknown[]) => {
          if (String(args[0]).includes('set_presence')) await new Promise((resolve) => setTimeout(resolve, slow.shift() ?? 400));
          return query(...args);
        };
      },
    });
    const rows = async () => (await server.db.pool('migrator', 1).query('SELECT active FROM presence WHERE user_id = $1', [zoe.userId])).rows;
    const other = await buildApp({ config: server.config, pool: busy });
    const tab = await connect(zoe, studio.id, await other.listen({ port: 0, host: '127.0.0.1' }));
    tab.socket.emit('activity', { active: false });
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(await rows()).toEqual([{ active: false }]);
    tab.socket.emit('activity', { active: true });
    await settle();
    await other.close();
    await settle();
    expect(await rows()).toEqual([]);
  });

  it('forgets a server that died without saying goodbye', async () => {
    const tab = await connect(maya);
    const db = server.db.pool('app', 1);
    const dead = randomUUID();
    await db.query('SELECT authz.set_presence($1, $2, $3, true)', [studio.id, zoe.userId, dead]);
    await until(() => Boolean(tab.presence?.online.includes(zoe.userId)), 'the ghost to appear');
    await server.db.pool('migrator', 1).query(`UPDATE presence SET expires_at = now() - interval '1 second' WHERE instance_id = $1`, [dead]);
    await db.query('SELECT authz.extend_presence($1)', [randomUUID()]);
    await until(() => !tab.presence!.online.includes(zoe.userId), 'the ghost to go');
  });
});
