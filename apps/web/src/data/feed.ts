import { compareSeq, maxSeq, type EventPage, type Message, type MessagePage, type ThreadPage } from '@threadbuz/contracts';
import { Store } from '../lib/store.ts';
import { isCode, type Api } from './api.ts';
import { absorb, extend, fresh, type Loaded } from './timeline.ts';

export type FeedStatus = 'loading' | 'ready' | 'error' | 'gone';
export interface ThreadState extends Loaded {
  rootId: string;
  status: FeedStatus;
  root: Message | null;
  loadingOlder: boolean;
  /** Whether this person hears about new replies. */
  following: boolean;
  /** How far they have read. Null if the thread was never theirs. */
  lastReadSeq: string | null;
  /** The same when the thread was opened, which is where the "New" line belongs. */
  unreadAfter: string | null;
  /** Something in here is still in their activity list. */
  waiting: boolean;
}
export interface FeedState extends Loaded {
  status: FeedStatus;
  loadingOlder: boolean;
  loadingNewer: boolean;
  /** Loading more failed. It is not repeated by itself, because scrolling would ask again and again. */
  moreFailed: boolean;
  thread: ThreadState | null;
}

const PAGE = 50;
const EMPTY: FeedState = { status: 'loading', messages: [], hasOlder: false, hasNewer: false, loadingOlder: false, loadingNewer: false, moreFailed: false, thread: null };

/**
 * One conversation as this tab knows it. Every answer says up to which sequence it is complete. `#position` is
 * the point up to which everything loaded here is current; the event log brings it forward from there, so a
 * missed signal, a dropped connection or answers out of order can delay a message but never lose one.
 */
export class Feed extends Store<FeedState> {
  readonly roomId: string;
  readonly #api: Api;
  readonly #delivered: (messages: readonly Message[]) => void;
  readonly #followed: (page: EventPage) => void;
  #position: string | null = null;
  #known = '0';
  /** Raised when the window is replaced. Answers to earlier questions are then dropped. */
  #generation = 0;
  #threadGeneration = 0;
  readonly #catchUp = fresh(() => this.#follow());

  constructor(api: Api, roomId: string, delivered: (messages: readonly Message[]) => void = () => undefined, followed: (page: EventPage) => void = () => undefined) {
    super(EMPTY);
    this.#api = api;
    this.roomId = roomId;
    this.#delivered = delivered;
    this.#followed = followed;
  }

  /** Shows the conversation: from memory if it is there, brought up to date in either case. */
  open(around?: string): Promise<void> {
    if (this.state.status === 'ready' && (!around || this.state.messages.some((message) => message.id === around))) return this.check();
    return this.load(around);
  }

  /** Loads the newest page, or the page around one message. */
  async load(around?: string): Promise<void> {
    const generation = ++this.#generation;
    this.set({ status: this.state.status === 'ready' && !around ? 'ready' : 'loading', loadingOlder: false, loadingNewer: false, moreFailed: false });
    try {
      const page = await this.#api.get<MessagePage>(`/rooms/${this.roomId}/messages?limit=${PAGE}${around ? `&around=${around}` : ''}`);
      if (generation !== this.#generation) return;
      // What was asked for meanwhile borders on the old window. It would leave a hole in this one.
      this.#generation++;
      // Only an open thread can still be older than this answer.
      if (!this.state.thread) this.#position = null;
      this.#at(page.headSeq);
      this.set({ status: 'ready', messages: page.messages, hasOlder: page.hasOlder, hasNewer: page.hasNewer, loadingOlder: false, loadingNewer: false });
      this.#delivered(page.messages);
      if (this.#behind()) void this.#catchUp();
    } catch (error) {
      if (generation !== this.#generation) return;
      if (around && isCode(error, 'not_found')) {
        // The room is still there: the linked message is not. Show the room.
        await this.load();
        throw error;
      }
      this.#failed(error, () => this.set({ status: this.state.messages.length && this.state.status === 'ready' ? 'ready' : 'error' }));
    }
  }

  async loadOlder(): Promise<void> {
    const { messages, hasOlder, loadingOlder, status } = this.state;
    const first = messages[0];
    if (!first || !hasOlder || loadingOlder || status !== 'ready') return;
    const generation = this.#generation;
    this.set({ loadingOlder: true, moreFailed: false });
    try {
      const page = await this.#api.get<MessagePage>(`/rooms/${this.roomId}/messages?limit=${PAGE}&before=${first.seq}`);
      if (generation !== this.#generation) return;
      this.#at(page.headSeq);
      this.set({ ...extend(this.state, page.messages, { hasOlder: page.hasOlder }), loadingOlder: false });
      if (this.#behind()) void this.#catchUp();
    } catch (error) {
      if (generation !== this.#generation) return;
      this.set({ loadingOlder: false });
      this.#failed(error, () => this.set({ moreFailed: true }));
    }
  }

  /** Continues towards the present after opening an old part of the history. */
  async loadNewer(): Promise<void> {
    const { messages, hasNewer, loadingNewer, status } = this.state;
    const last = messages.at(-1);
    if (!last || !hasNewer || loadingNewer || status !== 'ready') return;
    const generation = this.#generation;
    this.set({ loadingNewer: true, moreFailed: false });
    try {
      const page = await this.#api.get<MessagePage>(`/rooms/${this.roomId}/messages?limit=100&around=${last.id}`);
      if (generation !== this.#generation) return;
      this.#at(page.headSeq);
      this.set({ ...extend(this.state, page.messages, { hasNewer: page.hasNewer }), loadingNewer: false });
      if (this.#behind()) void this.#catchUp();
    } catch (error) {
      if (generation !== this.#generation) return;
      this.set({ loadingNewer: false });
      this.#failed(error, () => this.set({ moreFailed: true }));
    }
  }

  async openThread(rootId: string): Promise<void> {
    const open = this.state.thread;
    if (open?.rootId === rootId && open.status === 'ready') return;
    const generation = ++this.#threadGeneration;
    const root = this.state.messages.find((message) => message.id === rootId) ?? null;
    this.set({ thread: { rootId, status: 'loading', root, messages: [], hasOlder: false, hasNewer: false, loadingOlder: false, following: false, lastReadSeq: null, unreadAfter: null, waiting: false } });
    try {
      const page = await this.#api.get<ThreadPage>(`/messages/${rootId}/thread`);
      if (generation !== this.#threadGeneration) return;
      if (page.root.roomId !== this.roomId) return this.#patchThread({ status: 'gone', root: null });
      this.#at(page.headSeq);
      // A server from before followed threads, as after a rollback, sends none of the three.
      const { following = false, lastReadSeq = null, waiting = false } = page as Partial<ThreadPage>;
      this.#patchThread({ status: 'ready', root: page.root, messages: page.replies, hasOlder: page.hasOlder, following, lastReadSeq, unreadAfter: lastReadSeq, waiting });
      this.#delivered(page.replies);
      if (this.#behind()) void this.#catchUp();
    } catch (error) {
      if (generation !== this.#threadGeneration) return;
      this.#patchThread({ status: isCode(error, 'not_found') ? 'gone' : 'error' });
    }
  }
  /** Changes what this person has with the thread, if it is still the open one. Nobody unreads what they have read. */
  setThread(rootId: string, change: Partial<Pick<ThreadState, 'following' | 'waiting'>> & { lastReadSeq?: string }): void {
    const { thread } = this.state;
    if (thread?.rootId !== rootId) return;
    this.#patchThread({ ...change, lastReadSeq: change.lastReadSeq ? maxSeq(change.lastReadSeq, thread.lastReadSeq ?? '0') : thread.lastReadSeq });
  }
  /** The person turned to something else. What comes from now on is new when they return. */
  leaveThread(): void {
    const { thread } = this.state;
    if (thread && thread.unreadAfter !== thread.lastReadSeq) this.#patchThread({ unreadAfter: thread.lastReadSeq });
  }
  closeThread(): void {
    this.#threadGeneration++;
    if (this.state.thread) this.set({ thread: null });
  }
  async loadOlderReplies(): Promise<void> {
    const { thread } = this.state;
    const first = thread?.messages[0];
    if (!thread || !first || !thread.hasOlder || thread.loadingOlder) return;
    const generation = this.#threadGeneration;
    this.#patchThread({ loadingOlder: true });
    try {
      const page = await this.#api.get<ThreadPage>(`/messages/${thread.rootId}/thread?before=${first.seq}`);
      if (generation !== this.#threadGeneration || !this.state.thread) return;
      this.#at(page.headSeq);
      this.#patchThread({ ...extend(this.state.thread, page.replies, { hasOlder: page.hasOlder }), loadingOlder: false });
      if (this.#behind()) void this.#catchUp();
    } catch {
      if (generation === this.#threadGeneration) this.#patchThread({ loadingOlder: false });
    }
  }

  /** The server says the conversation has reached this sequence. */
  hint(seq: string, follow = true): Promise<void> {
    this.#known = maxSeq(this.#known, seq);
    return follow && this.#behind() ? this.#catchUp() : Promise.resolve();
  }
  /** Asks for changes even if no signal announced one. */
  check(): Promise<void> {
    if (this.state.status === 'error') return this.load();
    return this.state.status === 'ready' ? this.#catchUp() : Promise.resolve();
  }
  /** Current copies from another answer, such as the result of sending or editing. */
  apply(messages: readonly Message[]): void {
    const roots = messages.filter((message) => !message.rootId);
    let next = this.state.status === 'ready' ? absorb(this.state, roots) : this.state;
    const { thread } = next;
    if (thread?.status === 'ready') {
      const replies = absorb(thread, messages.filter((message) => message.rootId === thread.rootId));
      const root = roots.find((message) => message.id === thread.rootId);
      const newer = root && (!thread.root || compareSeq(root.updatedSeq, thread.root.updatedSeq) >= 0) ? root : thread.root;
      if (replies !== thread || newer !== thread.root) next = { ...next, thread: { ...replies, root: newer } };
    }
    // Sent messages leave the queue in the same step in which they appear here, so none is shown twice.
    this.#delivered(messages);
    if (next !== this.state) this.set(next);
  }
  /** Whether a message is saved is known to one person only, so no event tells it. */
  setSaved(id: string, saved: boolean): void {
    const change = (messages: Message[]) => (messages.some((message) => message.id === id && message.saved !== saved) ? messages.map((message) => (message.id === id ? { ...message, saved } : message)) : messages);
    const { messages, thread } = this.state;
    const next = { messages: change(messages), thread: thread && { ...thread, messages: change(thread.messages), root: thread.root && change([thread.root])[0]! } };
    if (next.messages !== messages || next.thread?.messages !== thread?.messages || next.thread?.root !== thread?.root) this.set(next);
  }
  /** Forgets everything. Used when access ends. */
  purge(): void {
    this.#generation++;
    this.#threadGeneration++;
    this.#position = null;
    this.set({ ...EMPTY, status: 'gone' });
  }

  #at(headSeq: string): void {
    // The oldest answer decides what still has to be replayed. Replaying twice is harmless.
    this.#position = this.#position === null || compareSeq(headSeq, this.#position) < 0 ? headSeq : this.#position;
    this.#known = maxSeq(this.#known, headSeq);
  }
  #behind = () => this.#position !== null && compareSeq(this.#known, this.#position) > 0;
  #patchThread(change: Partial<ThreadState>): void {
    if (this.state.thread) this.set({ thread: { ...this.state.thread, ...change } });
  }
  #failed(error: unknown, otherwise: () => void): void {
    if (isCode(error, 'not_found')) this.purge();
    else otherwise();
  }

  async #follow(): Promise<void> {
    const generation = this.#generation;
    try {
      do {
        const from = this.#position;
        if (from === null) return;
        const known = this.#known;
        const page = await this.#api.get<EventPage>(`/rooms/${this.roomId}/events?after=${from}`);
        if (generation !== this.#generation) return;
        if (page.resyncRequired) return await this.#restart();
        // An older answer that came in meanwhile moved the position back. What lies between is then still to be read.
        if (this.#position === from) this.#position = page.events.at(-1)?.seq ?? page.headSeq;
        // The server decides how far there is to go, unless another signal came in meanwhile.
        this.#known = this.#known === known ? page.headSeq : maxSeq(this.#known, page.headSeq);
        this.apply(page.messages);
        this.#followed(page);
      } while (this.#behind());
    } catch (error) {
      if (generation === this.#generation) this.#failed(error, () => undefined);
    }
  }
  /** The log no longer reaches back to where this tab stopped. If this fails, the next check finds that out again. */
  async #restart(): Promise<void> {
    const thread = this.state.thread?.rootId;
    if (thread) this.closeThread();
    await this.load();
    if (thread && !this.state.thread) await this.openThread(thread);
  }
}
