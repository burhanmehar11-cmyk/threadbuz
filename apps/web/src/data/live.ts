import type { ClientEvents, PresenceSnapshot, RoomHint, ServerEvents, TypingHint, WatchReply, WorkspaceHint } from '@threadbuz/contracts';
import { io, type Socket } from 'socket.io-client';

export type LiveState = 'online' | 'connecting' | 'down';
export interface LiveHandlers {
  state: (state: LiveState) => void;
  /** Subscribed. The positions were read after subscribing, so comparing them finds everything missed before. */
  ready: (reply: Extract<WatchReply, { ok: true }>, again: boolean) => void;
  room: (hint: RoomHint) => void;
  workspace: (hint: WorkspaceHint) => void;
  typing: (hint: TypingHint) => void;
  presence: (snapshot: PresenceSnapshot) => void;
  revoked: () => void;
  /** Still a member, but something is asked of them first. */
  closed: () => void;
  /** The session is over, or this browser now belongs to another account. */
  ended: () => void;
}

/** A blink of the connection is not worth a banner. */
const GRACE_MS = 1500;
/** After this long, regular requests take over. */
const DOWN_MS = 12_000;

/** The socket of one workspace: connects, subscribes, and keeps trying. It carries signals, never content. */
export class Live {
  readonly #socket: Socket<ServerEvents, ClientEvents>;
  readonly #workspaceId: string;
  readonly #on: LiveHandlers;
  #again = false;
  #attempt = 0;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #grace: ReturnType<typeof setTimeout>[] = [];
  #viewing: string | null = null;
  #active = true;
  #subscribed = false;

  constructor(userId: string, workspaceId: string, handlers: LiveHandlers) {
    this.#workspaceId = workspaceId;
    this.#on = handlers;
    this.#socket = io({ path: '/socket.io', transports: ['websocket'], autoConnect: false, forceNew: true, auth: { as: userId }, reconnectionDelay: 700, reconnectionDelayMax: 15_000, timeout: 10_000 });
    const socket = this.#socket;
    socket.on('connect', () => this.#watch());
    socket.on('disconnect', (reason) => {
      this.#lost();
      // The library only repeats connections that broke. One the server closed needs a push.
      if (reason === 'io server disconnect') this.#later();
    });
    socket.on('connect_error', (error) => {
      this.#lost();
      if (socket.active) return;
      if (error.message === 'unauthenticated' || error.message === 'unverified') handlers.ended();
      else this.#later();
    });
    socket.on('room.changed', (hint) => hint.workspaceId === workspaceId && handlers.room(hint));
    socket.on('workspace.changed', (hint) => hint.workspaceId === workspaceId && handlers.workspace(hint));
    socket.on('access.revoked', (hint) => hint.workspaceId === workspaceId && handlers.revoked());
    socket.on('presence', (snapshot) => snapshot.workspaceId === workspaceId && handlers.presence(snapshot));
    socket.on('typing', (hint) => handlers.typing(hint));
    socket.on('session.ended', () => handlers.ended());
  }

  start(): void {
    this.#lost();
    this.#socket.connect();
  }
  stop(): void {
    clearTimeout(this.#retry);
    this.#socket.disconnect();
    // Hanging up on purpose is no loss, so nothing may report one later.
    this.#subscribed = false;
    this.#clearGrace();
  }
  /** Tries at once, for example when the network returns or someone presses "Try now". */
  nudge(): void {
    clearTimeout(this.#retry);
    this.#attempt = 0;
    // A socket can look open long after the network went away. Subscribing again proves it, and catches up.
    if (this.#socket.connected) this.#watch();
    else this.#socket.disconnect().connect();
  }
  view(roomId: string | null): void {
    this.#viewing = roomId;
    if (this.#subscribed) this.#socket.emit('view', { roomId });
  }
  typing(roomId: string, rootId: string | null): void {
    if (this.#subscribed) this.#socket.volatile.emit('typing', { roomId, rootId });
  }
  active(active: boolean): void {
    if (this.#active === active) return;
    this.#active = active;
    if (this.#subscribed) this.#socket.emit('activity', { active });
  }

  #watch(): void {
    this.#socket.timeout(8000).emit('watch', { workspaceId: this.#workspaceId }, (error: Error | null, reply?: WatchReply) => {
      if (reply && !reply.ok && reply.code === 'closed') return this.#on.closed();
      if (error || !reply || (!reply.ok && reply.code !== 'not_found')) {
        this.#lost();
        this.#socket.disconnect();
        return this.#later();
      }
      if (!reply.ok) return this.#on.revoked();
      this.#attempt = 0;
      this.#clearGrace();
      this.#subscribed = true;
      if (this.#viewing) this.#socket.emit('view', { roomId: this.#viewing });
      if (!this.#active) this.#socket.emit('activity', { active: false });
      this.#on.state('online');
      this.#on.ready(reply, this.#again);
      this.#again = true;
    });
  }
  #later(): void {
    clearTimeout(this.#retry);
    this.#retry = setTimeout(() => this.#socket.connect(), Math.min(30_000, 1000 * 2 ** this.#attempt++) * (0.75 + Math.random() / 2));
  }
  #lost(): void {
    this.#subscribed = false;
    if (this.#grace.length) return;
    this.#grace = [setTimeout(() => this.#on.state('connecting'), GRACE_MS), setTimeout(() => this.#on.state('down'), DOWN_MS)];
  }
  #clearGrace(): void {
    this.#grace.forEach(clearTimeout);
    this.#grace = [];
  }
}
