import { Id, Timestamp } from './common.ts';
import { LIMITS } from './limits.ts';
import { RoomName } from './rooms.ts';
import { z } from './zod.ts';

/** How much goes into one request, so it stays small on every host. */
export const IMPORT_BATCH = 200;
const key = z.string().min(1).max(100);
export const ImportRoomInput = z.object({ source: key, name: RoomName, topic: z.string().max(250).default(''), memberIds: z.array(Id).max(500).default([]) });
export const ImportMessage = z.object({ key, thread: key.nullable(), author: z.string().trim().min(1).max(80), text: z.string().min(1).max(LIMITS.messageChars), at: z.iso.datetime() });
export type ImportMessage = z.infer<typeof ImportMessage>;
export const ImportMessagesInput = z.object({ roomId: Id, messages: z.array(ImportMessage).min(1).max(IMPORT_BATCH) });
export const ImportRun = z.object({ id: Id, state: z.enum(['running', 'done', 'undone']), added: z.number().int(), duplicates: z.number().int(), createdAt: Timestamp });
export type ImportRun = z.infer<typeof ImportRun>;
