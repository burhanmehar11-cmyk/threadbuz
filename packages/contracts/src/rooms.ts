import { ActivityCount } from './activity.ts';
import { Id, Seq, Timestamp } from './common.ts';
import { LIMITS } from './limits.ts';
import { PlanState } from './data.ts';
import { ReviewStatus } from './reviews.ts';
import { Member, WorkspaceSummary } from './workspaces.ts';
import { z } from './zod.ts';

export const RoomKind = z.enum(['public', 'private', 'dm']);
export type RoomKind = z.infer<typeof RoomKind>;
export const NotifyLevel = z.enum(['all', 'mentions', 'none']);
export type NotifyLevel = z.infer<typeof NotifyLevel>;

export const Room = z.object({
  id: Id,
  kind: RoomKind,
  /** Null for direct messages. The client shows the other person's name. */
  name: z.string().nullable(),
  topic: z.string(),
  isDefault: z.boolean(),
  sharingEnabled: z.boolean(),
  archivedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  memberCount: z.number().int(),
  headSeq: Seq,
  joined: z.boolean(),
  peerId: Id.nullable(),
  /** Everybody else in a direct message. A conversation of several people has no `peerId`. */
  peerIds: z.array(Id).optional(),
  lastReadSeq: Seq,
  unread: z.number().int(),
  /** Unread messages outside threads that name this person. */
  mentions: z.number().int(),
  muted: z.boolean(),
  notify: NotifyLevel,
  starred: z.boolean(),
  /** Time of the newest message, used to order direct messages. */
  lastMessageAt: Timestamp.nullable(),
  /** The other companies whose people read here. */
  companies: z.array(z.string()).optional(),
});
export type Room = z.infer<typeof Room>;

/** Lowercase, hyphenated, no punctuation that would break links or mentions. */
export function normalizeRoomName(input: string): string {
  return input
    .normalize('NFC')
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[\p{C}#@:/\\.,;!?"'<>(){}[\]*`~|&%$^+=]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, LIMITS.nameChars);
}
export const RoomName = z
  .string()
  .max(200)
  .transform(normalizeRoomName)
  .refine((name) => name.length > 0, 'Use at least one letter or number.');
export const Topic = z.string().trim().max(LIMITS.topicChars);

export const CreateRoomInput = z.object({
  kind: z.enum(['public', 'private']),
  name: RoomName,
  topic: Topic.default(''),
  memberIds: z.array(Id).max(200).default([]),
});
export type CreateRoomInput = z.input<typeof CreateRoomInput>;
export const RoomResult = z.object({ roomId: Id });
export type RoomResult = z.infer<typeof RoomResult>;
/** One person, or up to eight. */
export const OpenDmInput = z.union([z.object({ userId: Id }), z.object({ userIds: z.array(Id).min(1).max(8, 'Up to eight people. Make a channel for more.') })]);

export const UpdateRoomInput = z.object({
  name: RoomName.optional(),
  topic: Topic.optional(),
  sharingEnabled: z.boolean().optional(),
  archived: z.boolean().optional(),
});
export type UpdateRoomInput = z.input<typeof UpdateRoomInput>;

export const RoomPreferencesInput = z.object({
  muted: z.boolean().optional(),
  notify: NotifyLevel.optional(),
  starred: z.boolean().optional(),
});
export type RoomPreferencesInput = z.infer<typeof RoomPreferencesInput>;

export const RoomMembers = z.object({ userIds: z.array(Id) });
export type RoomMembers = z.infer<typeof RoomMembers>;
export const ReadInput = z.object({ seq: Seq });
export const ReadResult = z.object({ lastReadSeq: Seq });

export const RoomList = z.object({ rooms: z.array(Room), reviews: ReviewStatus, activity: ActivityCount });
export type RoomList = z.infer<typeof RoomList>;

/** Everything the shell needs on first load, read in one consistent snapshot. */
export const Bootstrap = z.object({
  workspace: WorkspaceSummary.extend({ timezone: z.string(), sharingEnabled: z.boolean(), callsEnabled: z.boolean().optional(), assistEnabled: z.boolean().optional() }),
  me: Member.extend({ canShare: z.boolean() }),
  members: z.array(Member),
  rooms: z.array(Room),
  /** What this server takes, whatever the plan allows. */
  limits: z.object({ uploadBytes: z.number().int().positive(), /** How many people can take part in a call. 0 where this server offers none. */ callPeople: z.number().int().optional(), /** Whether this server can sum up a search. */ assist: z.boolean().optional() }),
  reviews: ReviewStatus,
  activity: ActivityCount,
  plan: PlanState,
});
export type Bootstrap = z.infer<typeof Bootstrap>;
