import { Id, type FileRef, type Message, type SendMessageResult } from '@threadbuz/contracts';
import { Store } from '../lib/store.ts';
import type { TimelineMessage } from '../lib/view.ts';
import { ApiError, messageOf, type Api } from './api.ts';

export interface Unsent {
  clientMessageId: string;
  roomId: string;
  rootId: string | null;
  body: string;
  files: FileRef[];
  mentionIds: string[];
  /** Missing in what an earlier version of this page left behind. */
  mentionEveryone?: boolean;
  createdAt: string;
  state: 'waiting' | 'failed';
  error: string | null;
}
type NewMessage = Pick<Unsent, 'roomId' | 'rootId' | 'body' | 'files' | 'mentionIds' | 'mentionEveryone'>;

const PREFIX = 'threadbuz.unsent.v1';
/** Text found again after this long is not sent without asking. */
const STALE_MS = 10 * 60_000;
const backoff = (attempt: number) => Math.min(30_000, 1000 * 2 ** attempt) * (0.8 + Math.random() * 0.4);

/**
 * Messages on their way to the server. They are kept in this browser until the server has them, sent one after
 * another per conversation, and repeated under the same id, so a repeat can never create a second message.
 */
export class Outbox extends Store<{ items: readonly Unsent[] }> {
  readonly #api: Api;
  readonly #prefix: string;
  readonly #storage: Storage | null;
  readonly #sent: (message: Message) => void;
  readonly #busy = new Set<string>();
  /** Conversations pausing before the next attempt, and how to end the pause early. */
  readonly #waiting = new Map<string, () => void>();
  #running = false;

  constructor(api: Api, scope: { userId: string; workspaceId: string }, sent: (message: Message) => void, storage: Storage | null = safeStorage()) {
    super({ items: [] });
    this.#api = api;
    this.#prefix = `${PREFIX}:${scope.userId}:${scope.workspaceId}:`;
    this.#storage = storage;
    this.#sent = sent;
  }

  start(): void {
    this.#running = true;
    this.set({ items: this.#read() });
    globalThis.addEventListener?.('storage', this.#onStorage);
    this.resume();
  }
  stop(): void {
    this.#running = false;
    globalThis.removeEventListener?.('storage', this.#onStorage);
    for (const wake of this.#waiting.values()) wake();
  }

  add(message: NewMessage): void {
    const item: Unsent = { ...message, clientMessageId: crypto.randomUUID(), createdAt: new Date().toISOString(), state: 'waiting', error: null };
    this.#write(item);
    this.set({ items: [...this.state.items, item] });
    void this.#run(item.roomId);
  }
  retry(clientMessageId: string): void {
    this.#patch(clientMessageId, { state: 'waiting', error: null });
    const item = this.state.items.find((other) => other.clientMessageId === clientMessageId);
    if (item) this.#now(item.roomId);
  }
  discard(clientMessageId: string): void {
    const files = this.state.items.find((item) => item.clientMessageId === clientMessageId)?.files ?? [];
    this.#remove([clientMessageId]);
    // The server only does this for files that are in no message, and by itself after a day.
    for (const file of files) this.#api.del(`/files/${file.id}`).catch(() => undefined);
  }
  /** The connection is back. */
  resume(): void {
    for (const roomId of new Set(this.state.items.map((item) => item.roomId))) this.#now(roomId);
  }
  /** Messages seen in a conversation are delivered, whoever got the answer. */
  delivered(messages: readonly Message[]): void {
    if (!this.state.items.length) return;
    const ids = new Set(messages.flatMap((message) => message.clientMessageId ?? []));
    const found = this.state.items.filter((item) => ids.has(item.clientMessageId)).map((item) => item.clientMessageId);
    if (found.length) this.#remove(found);
  }

  /** Unsent messages of one conversation, drawn like the others. */
  view(roomId: string, rootId: string | null, senderId: string): TimelineMessage[] {
    return this.state.items
      .filter((item) => item.roomId === roomId && item.rootId === rootId)
      .map((item) => ({
        id: item.clientMessageId,
        clientMessageId: item.clientMessageId,
        roomId,
        rootId,
        senderId,
        kind: 'user' as const,
        body: item.body,
        seq: '0',
        updatedSeq: '0',
        revision: 1,
        createdAt: item.createdAt,
        editedAt: null,
        deletedAt: null,
        replyCount: 0,
        lastReplyAt: null,
        replierIds: [],
        reactions: [],
        files: item.files,
        mentions: [],
        pinned: false,
        saved: false,
        reviews: [],
        notice: null,
        local: {
          state: item.state === 'failed' ? ('failed' as const) : ('sending' as const),
          ...(item.error ? { error: item.error } : {}),
        },
      }));
  }

  /** Another tab delivered or discarded a message that this one also holds. */
  readonly #onStorage = (event: StorageEvent) => {
    if (event.key?.startsWith(this.#prefix) && event.newValue === null) this.#remove([event.key.slice(this.#prefix.length)]);
  };
  #now(roomId: string): void {
    this.#waiting.get(roomId)?.();
    void this.#run(roomId);
  }
  async #run(roomId: string): Promise<void> {
    if (this.#busy.has(roomId) || !this.#running) return;
    this.#busy.add(roomId);
    let attempt = 0;
    let current = '';
    try {
      for (;;) {
        const item = this.state.items.find((other) => other.roomId === roomId && other.state === 'waiting');
        if (!item || !this.#running) return;
        if (item.clientMessageId !== current) [current, attempt] = [item.clientMessageId, 0];
        try {
          const { message } = await this.#api.post<SendMessageResult>(`/rooms/${roomId}/messages`, {
            clientMessageId: item.clientMessageId,
            body: item.body,
            rootId: item.rootId,
            fileIds: item.files.map((file) => file.id),
            mentionIds: item.mentionIds,
            ...(item.mentionEveryone ? { mentionEveryone: true } : {}),
          });
          this.#sent(message);
          this.#remove([item.clientMessageId]);
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          if (error.code === 'unauthenticated') return;
          if (!error.passing) {
            this.#patch(item.clientMessageId, { state: 'failed', error: error.code === 'not_found' ? 'This conversation is no longer available to you.' : messageOf(error) });
            continue;
          }
          const wait = Math.max(backoff(attempt++), (error.retryAfter ?? 0) * 1000);
          // Kept in order: nothing overtakes a message that is being repeated.
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, wait);
            this.#waiting.set(roomId, () => {
              clearTimeout(timer);
              resolve();
            });
          });
          this.#waiting.delete(roomId);
        }
      }
    } finally {
      this.#busy.delete(roomId);
    }
  }
  #patch(id: string, change: Partial<Unsent>): void {
    this.set({
      items: this.state.items.map((item) => {
        if (item.clientMessageId !== id) return item;
        const next = { ...item, ...change };
        this.#write(next);
        return next;
      }),
    });
  }
  #remove(ids: readonly string[]): void {
    for (const id of ids) this.#storage?.removeItem(this.#prefix + id);
    const gone = this.state.items.filter((item) => ids.includes(item.clientMessageId));
    this.set({ items: this.state.items.filter((item) => !ids.includes(item.clientMessageId)) });
    // The next message has no reason to wait for the repeat of this one.
    for (const roomId of new Set(gone.map((item) => item.roomId))) this.#waiting.get(roomId)?.();
  }
  #write(item: Unsent): void {
    try {
      this.#storage?.setItem(this.#prefix + item.clientMessageId, JSON.stringify(item));
    } catch {
      // Storage is full. The message is still sent, it just would not survive closing the tab.
    }
  }
  #read(): Unsent[] {
    const items: Unsent[] = [];
    for (let index = 0; index < (this.#storage?.length ?? 0); index++) {
      const key = this.#storage!.key(index);
      if (!key?.startsWith(this.#prefix)) continue;
      try {
        const item = JSON.parse(this.#storage!.getItem(key) ?? '') as Unsent;
        if (!Id.safeParse(item.clientMessageId).success || typeof item.body !== 'string') continue;
        const old = item.state === 'waiting' && Date.now() - Date.parse(item.createdAt) > STALE_MS;
        items.push(old ? { ...item, state: 'failed', error: 'This wasn’t sent yet.' } : item);
      } catch {
        // Not ours to understand. Left alone.
      }
    }
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}

function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}
