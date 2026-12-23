import { z } from './zod.ts';
import { Id, SearchText, Timestamp } from './common.ts';
import { FileRef } from './messages.ts';

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** A file with the message it was sent in. */
export const SharedFile = FileRef.extend({ roomId: Id, messageId: Id, rootId: Id.nullable(), ownerId: Id, sentAt: Timestamp });
export type SharedFile = z.infer<typeof SharedFile>;
export const FileQuery = z.object({
  /** Words of the name. */
  q: SearchText.optional(),
  from: Id.optional(),
  room: Id.optional(),
  before: Id.optional(),
  limit: z.coerce.number().int().min(1).max(60).default(30),
});
/** Newest first. `next` continues the list. */
export const FilePage = z.object({ files: z.array(SharedFile), next: Id.nullable() });
export type FilePage = z.infer<typeof FilePage>;
