import { LIMITS, type EventPage, type Message, type MessagePage, type ThreadPage } from '@threadbuz/contracts';
import { ApiError, type Api } from '../src/data/api.ts';

const num = (seq: string) => Number(seq);

/** One room as the server keeps it, with the same paging and event log, for tests of the client's copy of it. */
export class Room {
  readonly id = crypto.randomUUID();
  head = 0;
  /** Every message, in order, always in its current state. */
  messages: Message[] = [];
  /** The log no longer holds events up to this one. */
  forgotten = 0;
  readonly #log: { seq: number; id: string }[] = [];

  write(change: Partial<Message> = {}): Message {
    const seq = String(++this.head);
    const message: Message = {
      id: crypto.randomUUID(), roomId: this.id, senderId: 'someone', kind: 'user', clientMessageId: null, rootId: null, body: `Message ${seq}`, seq, updatedSeq: seq, revision: 1,
      createdAt: new Date(1_800_000_000_000 + this.head * 1000).toISOString(), editedAt: null, deletedAt: null, replyCount: 0, lastReplyAt: null, replierIds: [], reactions: [], files: [], mentions: [],
      pinned: false, saved: false, reviews: [], notice: null, ...change,
    };
    this.messages.push(message);
    this.#log.push({ seq: this.head, id: message.id });
    if (message.rootId) this.#replace(message.rootId, (root) => ({ replyCount: root.replyCount + 1, lastReplyAt: message.createdAt }));
    return message;
  }
  edit(id: string, body: string): void {
    this.#event(id);
    this.#replace(id, (message) => ({ body, revision: message.revision + 1, editedAt: message.createdAt }));
  }
  remove(id: string): void {
    this.#event(id);
    this.#replace(id, (message) => ({ body: '', deletedAt: message.createdAt }));
  }
  readonly roots = () => this.messages.filter((message) => !message.rootId);
  readonly replies = (rootId: string) => this.messages.filter((message) => message.rootId === rootId);

  /** What the server would answer at this moment. */
  answer(path: string): MessagePage | EventPage | ThreadPage {
    const { pathname, searchParams } = new URL(path, 'http://server');
    const [, area, id, what] = pathname.split('/');
    const headSeq = String(this.head);
    const before = searchParams.get('before');
    const newest = (all: Message[], limit: number) => {
      const wanted = before ? all.filter((message) => num(message.seq) < num(before)) : all;
      return { page: wanted.slice(-limit), hasOlder: wanted.length > limit };
    };
    if (area === 'messages') {
      const root = this.messages.find((message) => message.id === id);
      if (!root) throw new ApiError('not_found', 'Not found.', { status: 404 });
      const { page, hasOlder } = newest(this.replies(root.id), LIMITS.pageDefault);
      return { root, replies: page, headSeq, hasOlder, following: false, lastReadSeq: null, waiting: false };
    }
    if (id !== this.id) throw new ApiError('not_found', 'Not found.', { status: 404 });
    if (what === 'events') {
      const after = Number(searchParams.get('after'));
      if (after > this.head || after < this.forgotten) return { events: [], messages: [], headSeq, resyncRequired: true };
      const events = this.#log.filter((event) => event.seq > after).slice(0, LIMITS.eventsPage);
      const named = new Set(events.map((event) => event.id));
      for (const message of this.messages) if (named.has(message.id) && message.rootId) named.add(message.rootId);
      return { events: events.map((event) => ({ seq: String(event.seq), type: 'message.changed', objectId: event.id, actorId: null })), messages: this.messages.filter((message) => named.has(message.id)), headSeq, resyncRequired: false };
    }
    const limit = Number(searchParams.get('limit'));
    const around = searchParams.get('around');
    const roots = this.roots();
    if (!around) {
      const { page, hasOlder } = newest(roots, limit);
      return { messages: page, headSeq, hasOlder, hasNewer: false };
    }
    const at = roots.findIndex((message) => message.id === around);
    if (at < 0) throw new ApiError('not_found', 'Not found.', { status: 404 });
    const half = Math.ceil(limit / 2);
    return { messages: roots.slice(Math.max(0, at + 1 - half), at + 1 + half), headSeq, hasOlder: at + 1 > half, hasNewer: at + 1 + half < roots.length };
  }

  #event(id: string): void {
    this.#log.push({ seq: ++this.head, id });
  }
  #replace(id: string, change: (message: Message) => Partial<Message>): void {
    this.messages = this.messages.map((message) => (message.id === id ? { ...message, ...change(message), updatedSeq: String(this.head) } : message));
  }
}

/** Requests that a test answers. Any other is a mistake in the test. */
export function fakeApi(handlers: Partial<Api>): Api {
  const never = () => Promise.reject(new Error('Unexpected request'));
  return { get: never, post: never, put: never, patch: never, del: never, upload: never, ...handlers };
}
export const offline = () => new ApiError('offline', 'The server can’t be reached. Try again.');

/** Repeatable randomness, so that a failure can be looked at again. */
export function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}
