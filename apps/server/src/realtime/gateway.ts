import { randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { ActivityInput, TypingInput, ViewInput, WatchInput, type ClientEvents, type PresenceSnapshot, type ServerEvents } from '@threadbuz/contracts';
import { sql, withTenant } from '@threadbuz/db';
import type { FastifyBaseLogger } from 'fastify';
import type pg from 'pg';
import { Server, type Socket } from 'socket.io';
import type { Sessions } from '../auth/session.ts';
import type { Config } from '../config.ts';
import { createLimiter } from '../lib/limits.ts';
import { CHANNELS, createListener } from './listener.ts';
import { PresenceRows } from './presence.ts';

interface SocketData {
  userId: string;
  sessionId: string;
  workspaceId: string | null;
  viewing: string | null;
  active: boolean;
}
type Client = Socket<ClientEvents, ServerEvents, Record<string, never>, SocketData>;

export interface GatewayDeps {
  server: HttpServer;
  config: Config;
  pool: pg.Pool;
  sessions: Sessions;
  log: FastifyBaseLogger;
  /** Asks browsers to hang up after this long without anybody active. For hosts that bill for open connections. */
  restMs?: number | undefined;
}

const SOCKETS_PER_USER = 40;
const SESSION_CHECK_MS = 60_000;
const PRESENCE_BEAT_MS = 30_000;
/** The signal connection closes once nobody is left to tell. */
export const IDLE_LISTENER_MS = 5_000;

/**
 * Sockets carry hints, typing and presence. Every hint is checked against the database at the moment it is
 * sent, because the person may have been removed since they connected. Content always comes over HTTP.
 */
export function createGateway({ server, config, pool, sessions, log, restMs }: GatewayDeps) {
  const instance = randomUUID();
  const limiter = createLimiter();
  const io = new Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>(server, {
    path: '/socket.io',
    transports: ['websocket'],
    serveClient: false,
    maxHttpBufferSize: 4096,
    perMessageDeflate: false,
    pingInterval: 20_000,
    pingTimeout: 15_000,
    connectTimeout: 10_000,
    allowRequest: (request, decide) => decide(null, request.headers.origin === config.APP_ORIGIN),
  });

  /* Who is connected here. Never used to decide access. */
  const byUser = new Map<string, Set<Client>>();
  const byWorkspace = new Map<string, Set<Client>>();
  const place = (map: Map<string, Set<Client>>, key: string, socket: Client) => {
    const set = map.get(key);
    if (set) set.add(socket);
    else map.set(key, new Set([socket]));
  };
  const take = (map: Map<string, Set<Client>>, key: string, socket: Client) => {
    const set = map.get(key);
    set?.delete(socket);
    if (set?.size === 0) map.delete(key);
  };

  /** Runs `work` once per key for signals that arrive close together, and again if more arrive while it runs. */
  const coalesce = (waitMs: number, work: (key: string) => Promise<void>) => {
    const waiting = new Set<string>();
    const running = new Set<string>();
    const start = (key: string) => {
      if (waiting.has(key)) return;
      waiting.add(key);
      if (!running.has(key)) setTimeout(() => void run(key), waitMs);
    };
    const run = async (key: string) => {
      waiting.delete(key);
      running.add(key);
      try {
        await work(key);
      } catch (error) {
        log.warn({ code: (error as { code?: string }).code, name: (error as Error).name }, 'realtime fan-out failed');
        // Clients reconcile by themselves. Telling them now makes it quicker.
        const workspaceId = key.split('/')[0]!;
        for (const socket of byWorkspace.get(workspaceId) ?? []) socket.emit('workspace.changed', { workspaceId, what: 'resync' });
      } finally {
        running.delete(key);
        if (waiting.delete(key)) start(key);
      }
    };
    return start;
  };

  const audience = async (workspaceId: string, roomId: string) => {
    const { rows } = await pool.query<{ user_id: string; joined: boolean }>('SELECT user_id, joined FROM authz.room_audience($1, $2)', [workspaceId, roomId]);
    return new Map(rows.map((row) => [row.user_id, row.joined]));
  };
  const members = async (workspaceId: string) => {
    const { rows } = await pool.query<{ id: string }>('SELECT authz.active_members($1) AS id', [workspaceId]);
    return new Set(rows.map((row) => row.id));
  };
  /** Guests hear only of the people they share a conversation with. */
  const guests = async (workspaceId: string) => {
    const { rows } = await pool.query<{ guest_id: string; user_id: string | null }>('SELECT guest_id, user_id FROM authz.guest_sight($1)', [workspaceId]);
    const near = new Map<string, Set<string>>();
    for (const row of rows) near.set(row.guest_id, (near.get(row.guest_id) ?? new Set([row.guest_id])).add(row.user_id ?? row.guest_id));
    return (userId: string, snapshot: PresenceSnapshot): PresenceSnapshot => {
      const known = near.get(userId);
      return known ? { ...snapshot, online: snapshot.online.filter((id) => known.has(id)), away: snapshot.away.filter((id) => known.has(id)) } : snapshot;
    };
  };
  const presence = async (workspaceId: string): Promise<PresenceSnapshot> => {
    const { rows } = await pool.query<{ user_id: string; active: boolean }>('SELECT user_id, active FROM authz.presence_of($1)', [workspaceId]);
    return { workspaceId, online: rows.filter((row) => row.active).map((row) => row.user_id), away: rows.filter((row) => !row.active).map((row) => row.user_id) };
  };

  const heads = new Map<string, bigint>();
  const roomChanged = coalesce(10, async (key) => {
    const [workspaceId, roomId] = key.split('/') as [string, string];
    const seq = heads.get(key);
    heads.delete(key);
    if (seq === undefined || !byWorkspace.has(workspaceId)) return;
    const allowed = await audience(workspaceId, roomId);
    for (const socket of byWorkspace.get(workspaceId) ?? []) {
      const joined = allowed.get(socket.data.userId);
      if (joined || (joined === false && socket.data.viewing === roomId)) socket.emit('room.changed', { workspaceId, roomId, seq: String(seq) });
    }
  });
  const presenceChanged = coalesce(150, async (workspaceId) => {
    if (!byWorkspace.has(workspaceId)) return;
    const [snapshot, allowed, seenBy] = await Promise.all([presence(workspaceId), members(workspaceId), guests(workspaceId)]);
    for (const socket of byWorkspace.get(workspaceId) ?? []) if (allowed.has(socket.data.userId)) socket.emit('presence', seenBy(socket.data.userId, snapshot));
  });

  const end = (socket: Client) => {
    socket.emit('session.ended');
    socket.disconnect(true);
  };
  const revoke = (socket: Client, workspaceId: string) => {
    socket.emit('access.revoked', { workspaceId });
    if (socket.data.workspaceId === workspaceId) unwatch(socket);
  };

  async function onUser(workspaceId: string, userId: string, what: string) {
    const sockets = byUser.get(userId);
    if (!sockets) return;
    const allowed = (await members(workspaceId)).has(userId);
    for (const socket of sockets) {
      if (allowed) socket.emit('workspace.changed', { workspaceId, what });
      else revoke(socket, workspaceId);
    }
  }
  async function onWorkspace(workspaceId: string, what: string) {
    if (!byWorkspace.has(workspaceId)) return;
    const allowed = await members(workspaceId);
    for (const socket of [...(byWorkspace.get(workspaceId) ?? [])]) {
      if (allowed.has(socket.data.userId)) socket.emit('workspace.changed', { workspaceId, what });
      else revoke(socket, workspaceId);
    }
  }
  async function onTyping(workspaceId: string, roomId: string, rootId: string | null, userId: string) {
    if (!byWorkspace.has(workspaceId)) return;
    const allowed = await audience(workspaceId, roomId);
    if (!allowed.get(userId)) return;
    for (const socket of byWorkspace.get(workspaceId) ?? []) {
      if (socket.data.userId !== userId && socket.data.viewing === roomId && allowed.has(socket.data.userId)) socket.emit('typing', { roomId, rootId, userId });
    }
  }

  const listener = createListener({
    connectionString: config.DATABASE_URL,
    channels: CHANNELS,
    onSignal(channel, payload) {
      const settle = (work: Promise<void>) => void work.catch((error: Error) => log.warn({ channel, name: error.name }, 'realtime signal failed'));
      try {
        if (channel === 'tb_session') {
          for (const socket of io.sockets.sockets.values()) if (socket.data.sessionId === payload) end(socket);
          return;
        }
        const data = JSON.parse(payload) as { w: string; r?: string; s?: string; u?: string; k?: string; t?: string | null };
        if (channel === 'tb_room' && data.r && data.s) {
          const key = `${data.w}/${data.r}`;
          const seq = BigInt(data.s);
          if (seq > (heads.get(key) ?? 0n)) heads.set(key, seq);
          roomChanged(key);
        } else if (channel === 'tb_user' && data.u) settle(onUser(data.w, data.u, data.k ?? 'rooms'));
        else if (channel === 'tb_workspace') settle(onWorkspace(data.w, data.k ?? 'workspace'));
        else if (channel === 'tb_presence') presenceChanged(data.w);
        else if (channel === 'tb_typing' && data.r && data.u) settle(onTyping(data.w, data.r, data.t ?? null, data.u));
      } catch {
        log.warn({ channel }, 'ignored a malformed signal');
      }
    },
    onConnected(again) {
      if (!again) return;
      log.warn('database signals are back, asking clients to catch up');
      void checkSessions();
      // A database that crashed starts without anybody present.
      present.renew();
      for (const [workspaceId, sockets] of byWorkspace) for (const socket of sockets) socket.emit('workspace.changed', { workspaceId, what: 'resync' });
    },
    onLost: (reason) => log.warn({ reason }, 'lost the connection that carries database signals'),
  });

  const present = new PresenceRows({
    set: (workspaceId, userId, active) => pool.query('SELECT authz.set_presence($1, $2, $3, $4)', [workspaceId, userId, instance, active]),
    extend: () => pool.query('SELECT authz.extend_presence($1)', [instance]),
    clear: () => pool.query('SELECT authz.clear_presence($1)', [instance]),
  });
  /** Present with any tab, active with the most active one. */
  const publish = (workspaceId: string, userId: string) => {
    const tabs = [...(byUser.get(userId) ?? [])].filter((socket) => socket.data.workspaceId === workspaceId);
    present.update(workspaceId, userId, tabs.length ? tabs.some((socket) => socket.data.active) : null);
  };
  const unwatch = (socket: Client) => {
    const { workspaceId, userId } = socket.data;
    if (!workspaceId) return;
    take(byWorkspace, workspaceId, socket);
    socket.data.workspaceId = null;
    socket.data.viewing = null;
    publish(workspaceId, userId);
  };

  async function checkSessions() {
    const sockets = [...io.sockets.sockets.values()];
    if (!sockets.length) return;
    try {
      const { rows } = await pool.query<{ id: string }>('SELECT id FROM auth.session WHERE id = ANY ($1::uuid[]) AND "expiresAt" > now()', [[...new Set(sockets.map((socket) => socket.data.sessionId))]]);
      const live = new Set(rows.map((row) => row.id));
      for (const socket of sockets) if (!live.has(socket.data.sessionId)) end(socket);
    } catch {
      // The database is away. Nothing can be sent without it either, and the next check runs in a minute.
    }
  }
  const timers = [setInterval(() => void checkSessions(), SESSION_CHECK_MS), setInterval(() => void present.beat().catch(() => undefined), PRESENCE_BEAT_MS)];
  for (const timer of timers) timer.unref();

  let idle: NodeJS.Timeout | undefined;
  io.use((socket, next) => {
    const refuse = (code: string) => next(new Error(code));
    // Counted per person. Behind a proxy every socket shows the proxy's address, so an address says nothing here,
    // and a forged cookie is turned away by its signature before anything is read from the database.
    sessions.require(socket.handshake.headers).then(
      (me) => {
        // The page says whose it is, for the same reason as in the HTTP routes.
        const { as } = socket.handshake.auth as { as?: unknown };
        if (as !== undefined && as !== me.userId) return refuse('unauthenticated');
        if ((byUser.get(me.userId)?.size ?? 0) >= SOCKETS_PER_USER) return refuse('rate_limited');
        try {
          limiter.take(`connect:${me.userId}`, 120, 60_000);
        } catch {
          return refuse('rate_limited');
        }
        socket.data = { userId: me.userId, sessionId: me.sessionId, workspaceId: null, viewing: null, active: true };
        next();
      },
      (error: { code?: string }) => refuse(error.code === 'unauthenticated' || error.code === 'unverified' ? error.code : 'unavailable'),
    );
  });

  io.on('connection', (socket) => {
    const { userId } = socket.data;
    place(byUser, userId, socket);
    clearTimeout(idle);
    const ready = listener.start();

    /** Drops malformed input, and closes a connection that sends far more than the interface ever would. */
    const allow = () => {
      try {
        limiter.take(`events:${socket.id}`, 120, 10_000);
        return true;
      } catch {
        socket.disconnect(true);
        return false;
      }
    };
    socket.on('watch', (input, reply) => {
      if (!allow() || typeof reply !== 'function') return;
      const parsed = WatchInput.safeParse(input);
      if (!parsed.success) return reply({ ok: false, code: 'bad_request' });
      const { workspaceId } = parsed.data;
      void (async () => {
        await ready;
        const rooms = await withTenant(
          pool,
          { workspaceId, userId },
          async (db) => {
            const { role, closed } = await db.one<{ role: string | null; closed: string | null }>(sql`SELECT authz.my_role() AS role, authz.door(${socket.data.sessionId}, coalesce((SELECT "twoFactorEnabled" FROM auth."user" WHERE id = ${userId}), false)) AS closed`);
            if (!role) return null;
            if (closed) return 'closed' as const;
            // Subscribed before the positions are read, so a change in between is announced rather than missed.
            unwatch(socket);
            socket.data.workspaceId = workspaceId;
            place(byWorkspace, workspaceId, socket);
            return db.rows<{ roomId: string; headSeq: string }>(sql`
              SELECT id AS "roomId", head_seq::text AS "headSeq" FROM rooms WHERE workspace_id = ${workspaceId} AND id IN (SELECT authz.joined_rooms())`);
          },
          { retries: 0 },
        );
        if (!rooms || rooms === 'closed') return reply({ ok: false, code: rooms ?? 'not_found' });
        if (!socket.connected) return unwatch(socket);
        publish(workspaceId, userId);
        const [snapshot, seenBy] = await Promise.all([presence(workspaceId), guests(workspaceId)]);
        reply({ ok: true, rooms, presence: seenBy(userId, snapshot), restMs: restMs ?? null });
      })().catch(() => {
        unwatch(socket);
        reply({ ok: false, code: 'unavailable' });
      });
    });
    socket.on('view', (input) => {
      if (!allow()) return;
      const parsed = ViewInput.safeParse(input);
      // Only narrows what this socket is sent. Permission is still checked for every hint.
      if (parsed.success) socket.data.viewing = parsed.data.roomId;
    });
    socket.on('activity', (input) => {
      if (!allow()) return;
      const parsed = ActivityInput.safeParse(input);
      if (!parsed.success || socket.data.active === parsed.data.active) return;
      socket.data.active = parsed.data.active;
      if (socket.data.workspaceId) publish(socket.data.workspaceId, userId);
    });
    socket.on('typing', (input) => {
      if (!allow()) return;
      const parsed = TypingInput.safeParse(input);
      const { workspaceId } = socket.data;
      if (!parsed.success || !workspaceId) return;
      try {
        limiter.take(`typing:${userId}:${parsed.data.roomId}`, 1, 2000);
      } catch {
        return;
      }
      const signal = JSON.stringify({ w: workspaceId, r: parsed.data.roomId, t: parsed.data.rootId, u: userId });
      pool.query(`SELECT pg_notify('tb_typing', $1)`, [signal]).catch(() => undefined);
    });
    socket.on('disconnect', () => {
      unwatch(socket);
      take(byUser, userId, socket);
      if (!byUser.size) idle = setTimeout(() => void listener.stop(), IDLE_LISTENER_MS).unref();
    });
  });

  return {
    /** Counts for the operator console. */
    stats: () => ({ sockets: io.sockets.sockets.size, people: byUser.size, signals: listener.connected }),
    async close(): Promise<void> {
      for (const timer of timers) clearInterval(timer);
      io.disconnectSockets(true);
      io.engine.close();
      await present.close().catch(() => undefined);
      clearTimeout(idle);
      await listener.stop();
    },
  };
}
export type Gateway = ReturnType<typeof createGateway>;
