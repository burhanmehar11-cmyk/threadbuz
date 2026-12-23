import { compareSeq, maxSeq, type Bootstrap, type EventPage, type Message, type Room, type RoomHint, type RoomList, type RoomPreferencesInput, type TypingHint } from '@threadbuz/contracts';
import { activityOf } from '../lib/activity.ts';
import { permission } from '../lib/alerts.ts';
import { getPrefs } from '../lib/prefs.ts';
import { Rest } from '../lib/rest.ts';
import { Store } from '../lib/store.ts';
import { Alerts } from './alerts.ts';
import { apiAs, isCode, type Api, type FailureCode } from './api.ts';
import { Attachments, forgetPictures } from './attachments.ts';
import { Feed } from './feed.ts';
import { Live, type LiveState } from './live.ts';
import { Marks } from './marks.ts';
import { Outbox } from './outbox.ts';
import { CallSession, type Devices } from './call.ts';
import { DraftSync } from './planning.ts';
import { refreshMe } from './session.ts';
import { countAfter, fresh } from './timeline.ts';

/** Trouble: the server is there but can't do its work. Resting: nobody has been active for a while, so this browser hung up. */
export type Connection = 'online' | 'connecting' | 'polling' | 'offline' | 'trouble' | 'resting';
export interface Typist extends TypingHint {
  until: number;
}
export interface WorkspaceState {
  status: 'loading' | 'ready' | 'error' | 'gone' | 'closed';
  /** What is asked of somebody before they get in. */
  closed: 'sso_required' | 'two_step_required' | null;
  error: unknown;
  boot: Bootstrap | null;
  connection: Connection;
  online: ReadonlySet<string>;
  away: ReadonlySet<string>;
  typing: readonly Typist[];
  /** Raised whenever something about client reviews may have changed. */
  reviewsAt: number;
  /** The same for a person's own lists: activity, saved messages, threads. */
  listsAt: number;
  /** And for what they keep in order for themselves: folders, searches, what is planned. */
  ownAt: number;
  /** Raised when somebody joins or leaves a call. */
  callsAt: number;
  /** Raised when notes, tasks or links of a conversation changed, by its id. `every` stands for all of them. */
  contentAt: Readonly<Record<string, number>>;
  /** The call this browser is in. */
  call: CallSession | null;
  /** Conversations somebody marked unread here: the position after which they want to read again. Known to this browser alone. */
  aside: Readonly<Record<string, string>>;
}

const NOBODY: ReadonlySet<string> = new Set();
const FEEDS_KEPT = 12;
const ROOMS_EVERY_MS = 1000;
const POLL_MS = 10_000;
const RECONCILE_MS = 60_000;
const READ_DELAY_MS = 400;
const TYPING_MS = 5000;
const TYPING_EVERY_MS = 2500;
const IDLE_MS = 5 * 60_000;
/** One failed request is not worth a banner. */
const TROUBLE_MS = 1500;
/** Longer than it takes to save what somebody has just read. */
const COUNT_DELAY_MS = 1500;
const roomRead = (roomId: string) => `/rooms/${roomId}/read`;
const threadRead = (rootId: string) => `/messages/${rootId}/thread/read`;

function readAside(key: string): Record<string, string> {
  try {
    const found = Object.entries(JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>);
    return Object.fromEntries(found.filter((entry): entry is [string, string] => typeof entry[1] === 'string' && /^\d{1,19}$/.test(entry[1])));
  } catch {
    return {};
  }
}
/** True while someone is actually looking at this page. */
export const attentive = () => document.visibilityState === 'visible' && document.hasFocus();

/**
 * Everything one open workspace knows. Signals from the socket only say that something changed; what it is now
 * always comes from the API, so a lost or repeated signal cannot leave wrong content behind.
 */
export class WorkspaceStore extends Store<WorkspaceState> {
  readonly userId: string;
  readonly id: string;
  readonly api: Api;
  readonly outbox: Outbox;
  readonly marks: Marks;
  readonly #drafts: DraftSync;
  #onAlerts: ((messages: Message[], reminders: readonly string[]) => void) | null = null;
  readonly #alerts: Alerts;
  readonly #asideKey: string;
  readonly #live: Live;
  readonly #feeds = new Map<string, Feed>();
  readonly #attachments = new Map<string, Attachments>();
  #activeRoom: string | null = null;
  #unfollow: () => void = () => undefined;
  #liveState: LiveState = 'online';
  /** Why requests are failing, and since when. */
  #trouble: { why: 'offline' | 'unavailable'; since: number } | null = null;
  #troubleTimer: ReturnType<typeof setTimeout> | undefined;
  /** Raised by every local change to the room list. An answer from before the change is asked for again. */
  #epoch = 0;
  /** Read positions on their way to the server, by the address that takes them. */
  readonly #reads = new Map<string, string>();
  #readTimer: ReturnType<typeof setTimeout> | undefined;
  #countTimer: ReturnType<typeof setTimeout> | undefined;
  #ownReadAt = 0;
  #roomsTimer: ReturnType<typeof setTimeout> | undefined;
  #roomsAt = 0;
  #checkedAt = 0;
  #typedAt = 0;
  #movedAt = Date.now();
  readonly #rest = new Rest(Date.now());
  #timers: ReturnType<typeof setInterval>[] = [];
  /** Neither fails: what went wrong is in the state, and the next round asks again. */
  readonly refresh = fresh(() => this.#bootstrap().catch(() => undefined));
  readonly refreshRooms = fresh(() => this.#rooms().catch(() => undefined));

  constructor(userId: string, id: string) {
    super({ status: 'loading', closed: null, error: null, boot: null, connection: 'online', online: NOBODY, away: NOBODY, typing: [], reviewsAt: 0, listsAt: 0, ownAt: 0, callsAt: 0, contentAt: { every: 0 }, call: null, aside: {} });
    this.userId = userId;
    this.id = id;
    this.#asideKey = `threadbuz.unread.v1:${userId}:${id}`;
    this.set({ aside: readAside(this.#asideKey) });
    this.api = apiAs(userId, `/workspaces/${id}`, (failure) => this.#answered(failure));
    this.outbox = new Outbox(this.api, { userId, workspaceId: id }, (message) => {
      const feed = this.feed(message.roomId);
      feed.apply([message]);
      // Whoever writes in a thread hears about the answers.
      if (message.rootId) feed.setThread(message.rootId, { following: true, lastReadSeq: message.seq });
      void feed.hint(message.seq, message.roomId === this.#activeRoom);
    });
    this.#alerts = new Alerts(this.api, userId, id, (messages, reminders) => this.#onAlerts?.(messages, reminders));
    this.#drafts = new DraftSync(this.api, { userId, workspaceId: id });
    this.marks = new Marks(
      this.api,
      userId,
      (message) => {
        const feed = this.#feeds.get(message.roomId);
        feed?.apply([message]);
        feed?.setSaved(message.id, message.saved);
      },
      () => this.listsChanged(),
    );
    this.#live = new Live(userId, id, {
      state: (state) => {
        this.#liveState = state;
        this.#showConnection();
      },
      closed: () => {
        this.#live.stop();
        void this.refresh();
      },
      ready: ({ rooms, presence, restMs }, again) => {
        // A server from before this setting, as after a rollback, doesn't send it.
        this.#rest.after = restMs ?? null;
        this.#answered(null);
        this.#showConnection();
        this.set({ online: new Set(presence.online), away: new Set(presence.away) });
        for (const { roomId, headSeq } of rooms) void this.#feeds.get(roomId)?.hint(headSeq, roomId === this.#activeRoom);
        const known = new Map(this.state.boot?.rooms.map((room) => [room.id, room.headSeq]));
        // Names, members and settings may have changed while the socket was away.
        if (again) {
          this.set({ reviewsAt: this.state.reviewsAt + 1, listsAt: this.state.listsAt + 1, ownAt: this.state.ownAt + 1, callsAt: this.state.callsAt + 1, contentAt: { ...this.state.contentAt, every: this.state.contentAt.every! + 1 } });
          void this.#drafts.pull();
          void this.refresh();
        } else if (this.state.boot && rooms.some((room) => known.get(room.roomId) !== room.headSeq)) this.#roomsSoon();
        this.outbox.resume();
        this.#alertsSoon();
      },
      room: (hint) => {
        this.#onRoom(hint);
        this.#alertsSoon();
      },
      workspace: ({ what }) => {
        if (what === 'read' && Date.now() - this.#ownReadAt < 2000) return;
        const [word, id = ''] = what.split(':');
        if (word === 'signal') {
          if (id === this.state.call?.state.peerId) void this.state.call.signals();
        } else if (word === 'content') this.set({ contentAt: { ...this.state.contentAt, [id]: (this.state.contentAt[id] ?? 0) + 1 } });
        else if (what === 'calls') this.set({ callsAt: this.state.callsAt + 1 });
        else if (word === 'saved' || word === 'unsaved') {
          for (const feed of this.#feeds.values()) feed.setSaved(id, word === 'saved');
          this.listsChanged();
        } else if (what === 'drafts') void this.#drafts.pull();
        else if (what === 'lists' || what === 'scheduled') this.ownChanged();
        else if (what === 'activity') {
          this.activityChanged();
          this.#alertsSoon();
        }
        else if (what === 'read' || what === 'rooms') this.#roomsSoon();
        else if (what === 'reviews' || what === 'projects') this.reviewsChanged();
        else if (what === 'resync') void this.reconcile();
        else void this.refresh();
      },
      typing: (hint) => {
        const rest = this.state.typing.filter((item) => item.userId !== hint.userId);
        this.set({ typing: [...rest, { ...hint, until: Date.now() + TYPING_MS }] });
      },
      presence: ({ online, away }) => this.set({ online: new Set(online), away: new Set(away) }),
      revoked: () => this.#revoked(),
      ended: () => void refreshMe(),
    });
  }

  start(): void {
    void this.refresh();
    this.#live.start();
    this.outbox.start();
    this.#drafts.start();
    this.#timers = [setInterval(() => this.#tick(), 1000)];
    document.addEventListener('visibilitychange', this.#onAttention);
    for (const type of ['focus', 'blur'] as const) window.addEventListener(type, this.#onAttention);
    for (const type of ['online', 'offline'] as const) window.addEventListener(type, this.#onNetwork);
    for (const type of ['pointerdown', 'keydown', 'pointermove', 'wheel'] as const) window.addEventListener(type, this.#onInput, { passive: true });
    window.addEventListener('pagehide', this.#onLeave);
  }
  stop(): void {
    this.state.call?.leave();
    this.#alerts.stop();
    void this.#drafts.push(true);
    this.#drafts.stop();
    this.#flushReads(true);
    this.#live.stop();
    this.outbox.stop();
    this.#attachments.forEach((attachments) => attachments.clear());
    forgetPictures();
    this.#timers.forEach(clearInterval);
    clearTimeout(this.#troubleTimer);
    clearTimeout(this.#countTimer);
    clearTimeout(this.#roomsTimer);
    this.#countTimer = this.#roomsTimer = undefined;
    document.removeEventListener('visibilitychange', this.#onAttention);
    for (const type of ['focus', 'blur'] as const) window.removeEventListener(type, this.#onAttention);
    for (const type of ['online', 'offline'] as const) window.removeEventListener(type, this.#onNetwork);
    for (const type of ['pointerdown', 'keydown', 'pointermove', 'wheel'] as const) window.removeEventListener(type, this.#onInput);
    window.removeEventListener('pagehide', this.#onLeave);
  }

  /* Rooms */
  room(id: string | null | undefined): Room | undefined {
    return this.state.boot?.rooms.find((room) => room.id === id);
  }
  feed(roomId: string): Feed {
    let feed = this.#feeds.get(roomId);
    if (feed) this.#feeds.delete(roomId);
    else feed = new Feed(this.api, roomId, (messages) => this.outbox.delivered(messages), (page) => this.#heard(feed!, page));
    this.#feeds.set(roomId, feed);
    if (this.#feeds.size > FEEDS_KEPT) {
      const oldest = [...this.#feeds.keys()].find((id) => id !== this.#activeRoom && id !== roomId);
      if (oldest) this.#feeds.delete(oldest);
    }
    return feed;
  }
  /** Pictures waiting to be sent, in a conversation or in one of its threads. */
  attachments(roomId: string, rootId: string | null = null): Attachments {
    const key = `${roomId}/${rootId ?? ''}`;
    let attachments = this.#attachments.get(key);
    if (!attachments) {
      attachments = this.uploads(roomId);
      this.#attachments.set(key, attachments);
    }
    return attachments;
  }
  /** Pictures for one conversation that somebody else looks after. */
  uploads(roomId: string): Attachments {
    return new Attachments({
      upload: (file, options) => this.api.upload(`/rooms/${roomId}/files`, file, options),
      discard: (fileId) => void this.api.del(`/files/${fileId}`).catch(() => undefined),
      // A server from before uploads, as after a rollback, names no limit and takes nothing.
      limit: () => (this.state.boot as Partial<Bootstrap> | null)?.limits?.uploadBytes ?? 0,
    });
  }
  /** The conversation on screen. Only this one is followed message by message. */
  show(roomId: string | null): void {
    if (this.#activeRoom === roomId) return;
    this.#flushReads();
    this.#unfollow();
    this.#activeRoom = roomId;
    this.#live.view(roomId);
    if (roomId) this.#setAside(roomId, null);
    if (roomId) this.#unfollow = this.feed(roomId).subscribe(() => this.#fromFeed(roomId));
    else this.#unfollow = () => undefined;
  }
  /** What to do with messages that deserve a notification. */
  showAlerts(show: (messages: Message[], reminders: readonly string[]) => void): () => void {
    this.#onAlerts = show;
    return () => {
      this.#onAlerts = null;
    };
  }
  /** Puts a conversation aside from this message on. What the server knows as read stays read, on every other device too. */
  markUnread(roomId: string, seq: string): void {
    this.#setAside(roomId, (BigInt(seq) - 1n).toString());
  }
  clearUnread(roomId: string): void {
    this.#setAside(roomId, null);
  }
  #setAside(roomId: string, seq: string | null): void {
    const { [roomId]: old, ...others } = this.state.aside;
    if ((old ?? null) === seq) return;
    const aside = seq === null ? others : { ...others, [roomId]: seq };
    this.set({ aside });
    try {
      localStorage.setItem(this.#asideKey, JSON.stringify(aside));
    } catch {
      // It still counts until the page is closed.
    }
  }
  /** Only for somebody who looks elsewhere, and only if this browser may show notifications at all. */
  #alertsSoon(): void {
    if (getPrefs().alerts && permission() === 'granted' && !attentive()) this.#alerts.soon();
  }
  markRead(roomId: string, seq: string): void {
    const room = this.room(roomId);
    // Even in what they have read somebody can be named later, by an edit.
    if (!room?.joined || (compareSeq(seq, room.lastReadSeq) <= 0 && !room.mentions)) return;
    const lastReadSeq = maxSeq(seq, room.lastReadSeq);
    this.#patchRoom(roomId, { lastReadSeq, unread: 0, mentions: 0 });
    this.#report(roomRead(roomId), lastReadSeq);
  }
  /** The same for the open thread. In one that was never theirs, nothing waits for them. */
  markThreadRead(roomId: string, rootId: string, seq: string): void {
    const feed = this.#feeds.get(roomId);
    const thread = feed?.state.thread;
    if (thread?.rootId !== rootId || thread.lastReadSeq === null) return;
    if (compareSeq(seq, thread.lastReadSeq) <= 0 && !thread.waiting) return;
    const lastReadSeq = maxSeq(seq, thread.lastReadSeq);
    feed!.setThread(rootId, { lastReadSeq, waiting: false });
    this.#report(threadRead(rootId), lastReadSeq);
  }
  /** Shown at once, and taken back if the server says no. */
  async setPreferences(roomId: string, change: RoomPreferencesInput): Promise<void> {
    this.#patchRoom(roomId, change as Partial<Room>);
    try {
      await this.api.patch(`/rooms/${roomId}/preferences`, change);
    } finally {
      this.#epoch++;
      void this.refreshRooms();
    }
  }
  typing(roomId: string, rootId: string | null): void {
    const now = Date.now();
    if (now - this.#typedAt < TYPING_EVERY_MS) return;
    this.#typedAt = now;
    this.#live.typing(roomId, rootId);
  }
  reconnect(): void {
    this.#live.nudge();
    void this.reconcile();
  }
  /** Whatever shows reviews asks again. How many wait for this person comes with the list of rooms. */
  reviewsChanged(): void {
    this.set({ reviewsAt: this.state.reviewsAt + 1 });
    this.#roomsSoon();
  }
  /** Whatever lists messages asks again. */
  listsChanged(): void {
    this.set({ listsAt: this.state.listsAt + 1 });
  }
  startCall(roomId: string, wanted: { audio: boolean; video: boolean }, devices: Devices): void {
    this.state.call?.leave();
    const call = new CallSession(this.api, roomId);
    this.set({ call });
    void call.join(wanted, devices).then(() => this.set({ callsAt: this.state.callsAt + 1 }));
  }
  endCall(call: CallSession): void {
    if (this.state.call === call) this.set({ call: null });
  }
  /** Folders, kept searches and what is planned are asked for again. */
  ownChanged(): void {
    this.set({ ownAt: this.state.ownAt + 1 });
  }
  /** The same, with the numbers in the menu. */
  activityChanged(): void {
    this.listsChanged();
    this.#roomsSoon();
  }
  /** Asks the server what is new, without waiting for a signal. */
  async reconcile(): Promise<void> {
    this.#checkedAt = Date.now();
    this.set({ reviewsAt: this.state.reviewsAt + 1, listsAt: this.state.listsAt + 1 });
    this.#alertsSoon();
    await (this.state.boot ? this.refreshRooms() : this.refresh());
    if (this.#activeRoom) await this.feed(this.#activeRoom).check();
  }

  #onRoom({ roomId, seq }: RoomHint): void {
    const active = roomId === this.#activeRoom;
    void this.#feeds.get(roomId)?.hint(seq, active);
    if (active && this.room(roomId)) this.#patchRoom(roomId, { headSeq: seq }, false);
    else this.#roomsSoon();
    const typing = this.state.typing.filter((item) => item.roomId !== roomId);
    // Whoever just wrote is done typing. If not, the next keystroke says so.
    if (typing.length !== this.state.typing.length) this.set({ typing });
  }
  /** Replies, names and reactions can concern this person without making the open conversation unread. */
  #heard(feed: Feed, { events, messages }: EventPage): void {
    if (!events.some((event) => event.actorId !== this.userId)) return;
    const named = (message: Message) => message.senderId !== this.userId && message.mentions.some(({ userId }) => userId === null || userId === this.userId);
    const { thread } = feed.state;
    // From the moment it names them, the open thread is theirs too.
    if (thread && messages.some((message) => message.rootId === thread.rootId && named(message))) feed.setThread(thread.rootId, { waiting: true, lastReadSeq: '0', ...(thread.lastReadSeq === null ? { following: true } : {}) });
    if (this.#countTimer || !messages.some((message) => message.rootId !== null || message.senderId === this.userId || named(message))) return;
    // What is on the screen is read within a moment. Asking before that would show a number that is gone at once.
    this.#countTimer = setTimeout(() => {
      this.#countTimer = undefined;
      this.#roomsSoon();
    }, attentive() ? COUNT_DELAY_MS : 0);
  }
  /** The open conversation knows its own state better than the list does. */
  #fromFeed(roomId: string): void {
    const room = this.room(roomId);
    const feed = this.#feeds.get(roomId);
    if (!feed) return;
    const { messages, status, hasNewer } = feed.state;
    if (status === 'gone') return void this.refresh();
    if (!room || status !== 'ready' || hasNewer) return;
    const unread = room.joined ? Math.min(100, countAfter(messages, room.lastReadSeq, this.userId)) : 0;
    const lastMessageAt = messages.at(-1)?.createdAt ?? null;
    if (unread !== room.unread || lastMessageAt !== room.lastMessageAt) this.#patchRoom(roomId, { unread, lastMessageAt }, false);
  }
  #patchRoom(roomId: string, change: Partial<Room>, mine = true): void {
    const { boot } = this.state;
    if (!boot) return;
    if (mine) this.#epoch++;
    this.set({ boot: { ...boot, rooms: boot.rooms.map((room) => (room.id === roomId ? { ...room, ...change } : room)) } });
  }
  #report(path: string, seq: string): void {
    this.#reads.set(path, seq);
    this.#readTimer ??= setTimeout(() => this.#flushReads(), READ_DELAY_MS);
  }
  #flushReads(leaving = false): void {
    clearTimeout(this.#readTimer);
    this.#readTimer = undefined;
    for (const [path, seq] of this.#reads) {
      this.#ownReadAt = Date.now();
      this.api.put(path, { seq }, { keepalive: leaving }).then(
        () => this.#readSaved(path, seq),
        (error: unknown) => {
          // Reading still counts when the network returns. The next round sends it.
          if (!isCode(error, 'offline', 'unavailable', 'rate_limited')) this.#readSaved(path, seq);
        },
      );
    }
  }
  #readSaved(path: string, seq: string): void {
    this.#epoch++;
    this.#ownReadAt = Date.now();
    if (this.#reads.get(path) === seq) this.#reads.delete(path);
    // It may have been the last thing that waited for this person.
    const { boot } = this.state;
    if (boot && (activityOf(boot).unread || activityOf(boot).threads)) this.#roomsSoon();
  }

  /* Loading */
  async #bootstrap(): Promise<void> {
    try {
      const boot = await this.api.get<Bootstrap>('/bootstrap');
      this.#roomsAt = Date.now();
      // Let back in while the page was still open.
      if (this.state.status === 'gone' || this.state.status === 'closed') this.#live.start();
      this.set({ status: 'ready', closed: null, error: null, boot: { ...boot, rooms: this.#keepReads(boot.rooms) } });
      this.#dropLostRooms(boot.rooms);
    } catch (error) {
      if (isCode(error, 'not_found')) return this.#revoked();
      if (!this.state.boot && this.state.status !== 'closed') this.set({ status: 'error', error });
      throw error;
    }
  }
  async #rooms(): Promise<void> {
    clearTimeout(this.#roomsTimer);
    this.#roomsTimer = undefined;
    for (let round = 0; ; round++) {
      const epoch = this.#epoch;
      this.#roomsAt = Date.now();
      let list: RoomList;
      try {
        list = await this.api.get<RoomList>('/rooms');
      } catch (error) {
        if (isCode(error, 'not_found')) return this.#revoked();
        throw error;
      }
      if (epoch !== this.#epoch && round < 3) continue;
      const { boot } = this.state;
      if (boot) this.set({ boot: { ...boot, ...list, rooms: this.#keepReads(list.rooms) } });
      this.#dropLostRooms(list.rooms);
      return;
    }
  }
  #roomsSoon(): void {
    this.#roomsTimer ??= setTimeout(() => {
      this.#roomsTimer = undefined;
      void this.refreshRooms();
    }, Math.max(30, ROOMS_EVERY_MS - (Date.now() - this.#roomsAt)));
  }
  /** What was read here but not saved yet stays read. */
  #keepReads(rooms: Room[]): Room[] {
    if (!this.#reads.size) return rooms;
    return rooms.map((room) => {
      const seq = this.#reads.get(roomRead(room.id));
      return seq && compareSeq(seq, room.lastReadSeq) > 0 ? { ...room, lastReadSeq: seq, unread: 0, mentions: 0 } : room;
    });
  }
  /** A room that disappeared from the list is no longer ours to read, so its content goes too. */
  #dropLostRooms(rooms: readonly Room[]): void {
    const allowed = new Set(rooms.map((room) => room.id));
    this.#forget((id) => !allowed.has(id));
  }
  #shut(closed: 'sso_required' | 'two_step_required'): void {
    if (this.state.status === 'closed') return;
    this.#live.stop();
    this.#forget(() => true);
    this.set({ status: 'closed', closed, boot: null, typing: [], online: NOBODY, away: NOBODY });
    void refreshMe();
  }
  #revoked(): void {
    this.#live.stop();
    this.#forget(() => true);
    this.set({ status: 'gone', boot: null, typing: [], online: NOBODY, away: NOBODY });
    void refreshMe();
  }
  /** Clearing a conversation tells whoever follows it, so it leaves the map before that. */
  #forget(lost: (roomId: string) => boolean): void {
    for (const [id, feed] of [...this.#feeds]) {
      if (!lost(id)) continue;
      this.#feeds.delete(id);
      feed.purge();
    }
    for (const [key, attachments] of this.#attachments) if (lost(key.split('/')[0]!)) attachments.clear();
  }

  /* Connection */
  /** Every request says whether the server can be reached and is able to work. */
  #answered(failure: FailureCode | null): void {
    if (failure === 'sso_required' || failure === 'two_step_required') return this.#shut(failure);
    const why = failure === 'offline' || failure === 'unavailable' ? failure : null;
    if (why === (this.#trouble?.why ?? null)) return;
    const before = this.#trouble;
    this.#trouble = why && { why, since: before?.since ?? Date.now() };
    clearTimeout(this.#troubleTimer);
    if (why) this.#troubleTimer = setTimeout(() => this.#showConnection(), TROUBLE_MS);
    this.#showConnection();
    if (why || !before) return;
    // What failed is asked for again. A message repeats by itself within a second, unless the trouble took longer.
    if (this.#lasting(before)) this.outbox.resume();
    void this.reconcile();
  }
  readonly #lasting = ({ since }: { since: number }) => Date.now() - since >= TROUBLE_MS;
  #showConnection(): void {
    const connection = this.#connection();
    if (connection !== this.state.connection) this.set({ connection });
  }
  #connection(): Connection {
    if (this.#rest.resting) return 'resting';
    if (!navigator.onLine) return 'offline';
    const live = this.#liveState === 'online';
    if (this.#trouble && this.#lasting(this.#trouble)) return live || this.#trouble.why === 'unavailable' ? 'trouble' : 'offline';
    return live ? 'online' : this.#liveState === 'down' ? 'polling' : 'connecting';
  }
  #tick(): void {
    const now = Date.now();
    if (this.state.typing.some((item) => item.until <= now)) this.set({ typing: this.state.typing.filter((item) => item.until > now) });
    const active = document.visibilityState === 'visible' && now - this.#movedAt < IDLE_MS;
    const live = this.#liveState === 'online';
    this.#live.active(active);
    if (this.state.status === 'gone') return;
    const step = this.#rest.step(now, active || this.state.call !== null || (live && this.state.online.size > 0));
    if (step === 'rest') this.#live.stop();
    else if (step === 'wake') this.#live.start();
    if (step === 'rest' || step === 'wake') this.#showConnection();
    if (step === 'look' || step === 'wake') return void this.reconcile();
    if (this.#rest.resting) return;
    if (this.#reads.size && !this.#readTimer && now - this.#ownReadAt > 5000) this.#flushReads();
    if (live && !this.#trouble && document.visibilityState === 'hidden') return;
    if (now - this.#checkedAt >= (live && !this.#trouble ? RECONCILE_MS : POLL_MS)) void this.reconcile();
  }
  readonly #onAttention = () => {
    this.#onInput();
    if (!attentive()) return this.#flushReads();
    if (Date.now() - this.#checkedAt > 5000) void this.reconcile();
  };
  readonly #onNetwork = () => {
    this.#showConnection();
    if (navigator.onLine && !this.#rest.resting && this.state.status !== 'gone') this.reconnect();
  };
  readonly #onInput = (event?: Event) => {
    // A browser also reports a "move" when the page changes under a mouse that lies still.
    if (event?.type === 'pointermove' && !(event as PointerEvent).movementX && !(event as PointerEvent).movementY) return;
    this.#movedAt = Date.now();
    if (this.#rest.resting) this.#tick();
  };
  readonly #onLeave = () => {
    this.#flushReads(true);
    void this.#drafts.push(true);
  };

  /** Results of editing or deleting, shown before the signal about them arrives. */
  apply(message: Message): void {
    this.feed(message.roomId).apply([message]);
  }
}
