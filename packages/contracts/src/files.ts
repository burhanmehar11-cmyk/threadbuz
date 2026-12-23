import { z } from './zod.ts';
import { Id, Timestamp } from './common.ts';
import { FileRef } from './messages.ts';

/** The body of an upload is the picture itself. What else the server needs to know travels beside it. */
export const UPLOAD_ID = 'x-tb-upload';
/** Percent-encoded, because a header carries plain letters only. */
export const UPLOAD_NAME = 'x-tb-name';
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** A file with the message it was sent in. */
export const SharedFile = FileRef.extend({ roomId: Id, messageId: Id, rootId: Id.nullable(), ownerId: Id, sentAt: Timestamp });
export type SharedFile = z.infer<typeof SharedFile>;
export const FileQuery = z.object({
  room: Id.optional(),
  before: Id.optional(),
  limit: z.coerce.number().int().min(1).max(60).default(30),
});
/** Newest first. `next` continues the list. */
export const FilePage = z.object({ files: z.array(SharedFile), next: Id.nullable() });
export type FilePage = z.infer<typeof FilePage>;
