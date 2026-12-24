import { Id, Timestamp } from './common.ts';
import { LIMITS } from './limits.ts';
import { Message } from './messages.ts';
import { z } from './zod.ts';

/** Folders of the sidebar, in their order. A conversation is in one of them at most. */
export const Folder = z.object({ id: Id, name: z.string().trim().min(1, 'Give it a name.').max(40), roomIds: z.array(Id).max(500) });
export type Folder = z.infer<typeof Folder>;
/** A search to repeat. `query` is the part of its address behind the question mark. */
export const KeptSearch = z.object({ id: Id, name: z.string().trim().min(1, 'Give it a name.').max(60), query: z.string().max(600) });
export type KeptSearch = z.infer<typeof KeptSearch>;
export const PersonalLists = z.object({ folders: z.array(Folder).max(30), searches: z.array(KeptSearch).max(30) });
export type PersonalLists = z.infer<typeof PersonalLists>;
export const PersonalListsInput = PersonalLists.partial();

export const DraftText = z.object({ roomId: Id, rootId: Id.nullable(), body: z.string().max(20_000) });
export type DraftText = z.infer<typeof DraftText>;
export const DraftList = z.object({ drafts: z.array(DraftText) });
export type DraftList = z.infer<typeof DraftList>;

/** The time on somebody's clock, and where that clock is. */
export const When = z.object({ local: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Choose a day and a time.'), zone: z.string().min(1).max(64) });
export type When = z.infer<typeof When>;
export const Scheduled = z.object({
  id: Id,
  kind: z.enum(['message', 'reminder']),
  roomId: Id,
  rootId: Id.nullable(),
  /** What the reminder is about. */
  messageId: Id.nullable(),
  body: z.string(),
  runAt: Timestamp,
  local: z.string(),
  zone: z.string(),
  /** Why it could not be sent. Null while it waits. */
  problem: z.enum(['no_access', 'archived', 'read_only', 'gone']).nullable(),
});
export type Scheduled = z.infer<typeof Scheduled>;
export const ScheduledList = z.object({ items: z.array(Scheduled) });
export type ScheduledList = z.infer<typeof ScheduledList>;
const body = z.string().max(LIMITS.messageChars, `Messages can be up to ${LIMITS.messageChars} characters.`).transform((text) => text.replace(/\r\n?/g, '\n').trim()).refine((text) => text.length > 0, 'Write a message first.');
const named = { mentionIds: z.array(Id).max(50).default([]), mentionEveryone: z.boolean().default(false) };
export const ScheduleInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('message'), roomId: Id, rootId: Id.nullable().default(null), body, ...named, at: When }),
  z.object({ kind: z.literal('reminder'), messageId: Id, at: When }),
]);
export type ScheduleInput = z.input<typeof ScheduleInput>;
export const RescheduleInput = z.object({ at: When });

/** What waits in one conversation: the newest few and how many there are. */
export const UnreadRooms = z.object({ rooms: z.array(z.object({ roomId: Id, messages: z.array(Message) })) });
export type UnreadRooms = z.infer<typeof UnreadRooms>;
