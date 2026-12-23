import { compareSeq, type Message } from '@threadbuz/contracts';

/** The loaded part of a conversation, oldest first. More may exist on either side. */
export interface Loaded {
  messages: Message[];
  hasOlder: boolean;
  hasNewer: boolean;
}

const same = (a: Message, b: Message) => a.updatedSeq === b.updatedSeq && JSON.stringify(a) === JSON.stringify(b);
const bySeq = (a: Message, b: Message) => compareSeq(a.seq, b.seq);

/**
 * Takes current copies of messages into what is loaded. Answers can arrive in any order, so the copy that
 * reflects the later change always wins. Messages beyond an unloaded gap are left out: they come with their page.
 */
export function absorb<T extends Loaded>(loaded: T, incoming: readonly Message[]): T {
  const first = loaded.messages[0];
  const last = loaded.messages.at(-1);
  const byId = new Map(loaded.messages.map((message) => [message.id, message]));
  let changed = false;
  let sorted = true;
  let end = last;
  for (const message of incoming) {
    const have = byId.get(message.id);
    if (have) {
      if (compareSeq(message.updatedSeq, have.updatedSeq) < 0 || same(message, have)) continue;
    } else {
      if (loaded.hasNewer && (!last || compareSeq(message.seq, last.seq) > 0)) continue;
      if (loaded.hasOlder && (!first || compareSeq(message.seq, first.seq) < 0)) continue;
      if (end && compareSeq(message.seq, end.seq) < 0) sorted = false;
      else end = message;
    }
    byId.set(message.id, message);
    changed = true;
  }
  if (!changed) return loaded;
  const messages = [...byId.values()];
  return { ...loaded, messages: sorted ? messages : messages.sort(bySeq) };
}

/** Adds a page that borders on what is loaded, on either side. */
export function extend<T extends Loaded>(loaded: T, page: readonly Message[], edges: { hasOlder?: boolean; hasNewer?: boolean }): T {
  const open = absorb({ messages: loaded.messages, hasOlder: false, hasNewer: false }, page);
  return { ...loaded, messages: open.messages, ...edges };
}

/** Reading your own words is not news. What a client decided is, also for the person it is filed under. */
export const fromOthers = (message: Message, meId: string): boolean => (message.senderId !== meId || message.kind === 'system') && !('local' in message && message.local);

/** Messages from other people after a position. */
export const countAfter = (messages: readonly Message[], seq: string, meId: string): number =>
  messages.filter((message) => fromOthers(message, meId) && !message.deletedAt && compareSeq(message.seq, seq) > 0).length;

/** The newest message someone else wrote. */
export const lastFromOthers = <T extends Message>(messages: readonly T[], meId: string): T | undefined => messages.findLast((message) => fromOthers(message, meId));

/** Runs one at a time. Calls during a run share one more run, so an answer is never older than its question. */
export function fresh(work: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let next: Promise<void> | null = null;
  const run = () => {
    running = work().finally(() => {
      running = null;
    });
    return running;
  };
  return () => {
    if (!running) return run();
    next ??= running
      .catch(() => undefined)
      .then(() => {
        next = null;
        return run();
      });
    return next;
  };
}
