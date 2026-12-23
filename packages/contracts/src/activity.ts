import { z } from './zod.ts';
import { Id, Seq, Timestamp } from './common.ts';
import { Message } from './messages.ts';

/** What waits for one person. Muted conversations count for nothing. */
export const ActivityCount = z.object({
  /** Mentions, threads with replies and decisions they have not looked at yet. */
  unread: z.number().int(),
  /** Messages with new reactions. Good to know, but no reason for a number. */
  reactions: z.number().int(),
  /** Threads they follow with something unread. */
  threads: z.number().int(),
});
export type ActivityCount = z.infer<typeof ActivityCount>;

export const InboxType = z.enum(['mention', 'reply', 'reaction', 'decision', 'reminder']);
export type InboxType = z.infer<typeof InboxType>;

/** One mention, one decision, all replies of a thread or all reactions to a message. */
export const InboxItem = z.object({
  /** Its newest entry. What is done with this one is done with all up to it. */
  id: Id,
  type: InboxType,
  message: Message,
  /** What started the thread, if this is about a reply. */
  root: Message.nullable(),
  /** Newest first. Nobody for what a client did. */
  actorIds: z.array(Id),
  count: z.number().int(),
  createdAt: Timestamp,
  unread: z.boolean(),
  /** The conversation is muted, or they left it. Then this is listed, but not counted. */
  muted: z.boolean(),
});
export type InboxItem = z.infer<typeof InboxItem>;
export const InboxQuery = z.object({
  type: InboxType.optional(),
  state: z.enum(['unread', 'read']),
  before: Id.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
/** Newest first. `next` continues the list, here and in the lists below. */
export const InboxPage = z.object({ items: z.array(InboxItem), next: Id.nullable() });
export type InboxPage = z.infer<typeof InboxPage>;
export const InboxChange = z.object({
  read: z.boolean().optional(),
  /** Taken off the list, or put back. */
  cleared: z.boolean().optional(),
});
export type InboxChange = z.infer<typeof InboxChange>;
export const InboxReadInput = z.object({ upTo: Id, type: InboxType.optional() });

export const ThreadSummary = z.object({
  root: Message,
  /** The last few, oldest first. */
  replies: z.array(Message),
  unread: z.number().int(),
  lastReadSeq: Seq,
});
export type ThreadSummary = z.infer<typeof ThreadSummary>;
export const ThreadListQuery = z.object({ before: Id.optional(), limit: z.coerce.number().int().min(1).max(30).default(15) });
export const ThreadList = z.object({ threads: z.array(ThreadSummary), next: Id.nullable() });
export type ThreadList = z.infer<typeof ThreadList>;
export const FollowInput = z.object({ following: z.boolean() });

export const SavedMessage = z.object({ message: Message, savedAt: Timestamp, doneAt: Timestamp.nullable() });
export type SavedMessage = z.infer<typeof SavedMessage>;
export const SavedState = z.enum(['open', 'done']);
export type SavedState = z.infer<typeof SavedState>;
export const SavedQuery = z.object({ state: SavedState.default('open'), before: Id.optional(), limit: z.coerce.number().int().min(1).max(50).default(30) });
export const SavedPage = z.object({ items: z.array(SavedMessage), next: Id.nullable() });
export type SavedPage = z.infer<typeof SavedPage>;
export const SaveInput = z.object({ state: SavedState.default('open') });

export const Pin = z.object({ message: Message, pinnedBy: Id, pinnedAt: Timestamp });
export type Pin = z.infer<typeof Pin>;
export const PinList = z.object({ pins: z.array(Pin) });
export type PinList = z.infer<typeof PinList>;

export const MessageList = z.object({ messages: z.array(Message) });
export type MessageList = z.infer<typeof MessageList>;

/** Messages worth a notification, oldest first, after what this browser already knows. `cursor` is where to go on. */
export const AlertList = z.object({ messages: z.array(Message), /** Those somebody wanted to be reminded of. */ reminders: z.array(Id).optional(), cursor: Id });
export type AlertList = z.infer<typeof AlertList>;
