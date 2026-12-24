import { z } from './zod.ts';
import { Id, Seq, Timestamp } from './common.ts';
import { LIMITS } from './limits.ts';
import { DecisionNotice, ReviewBadge } from './reviews.ts';

export const Reaction = z.object({
  emoji: z.string(),
  count: z.number().int(),
  mine: z.boolean(),
  userIds: z.array(Id),
});
export type Reaction = z.infer<typeof Reaction>;

export const FileRef = z.object({
  id: Id,
  name: z.string(),
  mime: z.string(),
  bytes: z.number().int(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
});
export type FileRef = z.infer<typeof FileRef>;

export const Message = z.object({
  id: Id,
  roomId: Id,
  senderId: Id,
  kind: z.enum(['user', 'system']),
  /** Present only on the viewer's own messages, to match an optimistic copy. */
  clientMessageId: Id.nullable(),
  rootId: Id.nullable(),
  body: z.string(),
  seq: Seq,
  updatedSeq: Seq,
  revision: z.number().int(),
  createdAt: Timestamp,
  editedAt: Timestamp.nullable(),
  deletedAt: Timestamp.nullable(),
  replyCount: z.number().int(),
  lastReplyAt: Timestamp.nullable(),
  replierIds: z.array(Id),
  reactions: z.array(Reaction),
  files: z.array(FileRef),
  /** People named in the body, so the client highlights only real mentions. */
  mentions: z.array(z.object({ userId: Id.nullable(), label: z.string() })),
  pinned: z.boolean(),
  saved: z.boolean(),
  /** Requests to clients that started from this message. */
  reviews: z.array(ReviewBadge),
  /** Set on a line the system wrote, with what it says. `body` says the same in words. */
  notice: DecisionNotice.nullable(),
  /** Who wrote it according to the file it was imported from. That person has no account behind the name. */
  importedFrom: z.string().nullish(),
  /** An app or a workflow wrote it. Its name stands in `importedFrom`. */
  fromApp: z.boolean().optional(),
});
export type Message = z.infer<typeof Message>;

export const SendMessageInput = z
  .object({
    clientMessageId: Id,
    body: z
      .string()
      .max(LIMITS.messageChars, `Messages can be up to ${LIMITS.messageChars} characters.`)
      .transform((text) => text.replace(/\r\n?/g, '\n').trim()),
    rootId: Id.nullable().default(null),
    fileIds: z.array(Id).max(LIMITS.filesPerMessage).default([]),
    /** Whom the text names. The server counts only those whose name really stands in it. */
    mentionIds: z.array(Id).max(50).default([]),
    /** It says @channel, and not as an example in code. */
    mentionEveryone: z.boolean().default(false),
  })
  .refine((value) => value.body.length > 0 || value.fileIds.length > 0, { message: 'Write a message first.', path: ['body'] });
export type SendMessageInput = z.input<typeof SendMessageInput>;
export const SendMessageResult = z.object({ messageId: Id, seq: Seq, duplicate: z.boolean(), message: Message });
export type SendMessageResult = z.infer<typeof SendMessageResult>;

export const EditMessageInput = z.object({
  /** Empty only if the message has files. */
  body: z
    .string()
    .max(LIMITS.messageChars)
    .transform((text) => text.replace(/\r\n?/g, '\n').trim()),
  /** Revision the editor started from. A mismatch means someone else's tab saved first. */
  revision: z.number().int().positive(),
  mentionIds: z.array(Id).max(50).default([]),
  mentionEveryone: z.boolean().default(false),
});
export type EditMessageInput = z.input<typeof EditMessageInput>;

export const MessagePage = z.object({
  messages: z.array(Message),
  /** Every event up to this sequence is reflected in the page. */
  headSeq: Seq,
  hasOlder: z.boolean(),
  hasNewer: z.boolean(),
});
export type MessagePage = z.infer<typeof MessagePage>;
export const MessagePageQuery = z.object({
  before: Seq.optional(),
  /** Centre the page on one message, for links and search results. */
  around: Id.optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageMax).default(LIMITS.pageDefault),
});

export const ThreadPage = z.object({
  root: Message,
  replies: z.array(Message),
  headSeq: Seq,
  hasOlder: z.boolean(),
  /** Whether this person hears about new replies. */
  following: z.boolean(),
  /** How far they have read. Null if the thread was never theirs to follow. */
  lastReadSeq: Seq.nullable(),
  /** Something in here still waits in their activity list. That can be behind their position, when an edit named them. */
  waiting: z.boolean(),
});
export type ThreadPage = z.infer<typeof ThreadPage>;

export const RoomEvent = z.object({
  seq: Seq,
  type: z.string(),
  objectId: Id.nullable(),
  actorId: Id.nullable(),
});
export type RoomEvent = z.infer<typeof RoomEvent>;
export const EventPage = z.object({
  events: z.array(RoomEvent),
  /** Current state of every message named by the events. Deleted text is never replayed. */
  messages: z.array(Message),
  headSeq: Seq,
  /** Set when the requested position is older than the retained log. Load a fresh page instead. */
  resyncRequired: z.boolean(),
});
export type EventPage = z.infer<typeof EventPage>;
