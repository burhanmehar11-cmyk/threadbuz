import type { FilePage, FileQuery, FileRef, SharedFile } from '@threadbuz/contracts';
import { sql, uuidv7, type Db } from '@threadbuz/db';
import type { z } from 'zod';
import { EXTENSION, type CleanPicture, type PictureMime } from '../files/pictures.ts';
import type { SoundMime } from '../files/sounds.ts';
import { newKey } from '../files/store.ts';
import type { StoredPicture } from '../http/picture.ts';
import type { Actor } from '../http/route.ts';
import { digest } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { requireWritable } from './rooms.ts';
import { matching } from '../lib/words.ts';

const REF = sql`f.id, f.name, f.mime, f.size::float8 AS bytes, f.width, f.height`;
/** The files of message `m`, for a query that reads messages. */
export const FILES_OF_MESSAGE = sql`
  coalesce((SELECT json_agg(json_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'bytes', f.size, 'width', f.width, 'height', f.height) ORDER BY f.position)
    FROM files f WHERE f.message_id = m.id), '[]'::json)`;

// Control characters, invisible marks and those that turn the direction of a line, so a name shows what it is.
const UNSEEN = /[\p{Cc}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu;
const ENDINGS: Record<PictureMime | SoundMime, RegExp> = { 'audio/webm': /\.webm$/i, 'audio/mp4': /\.(?:m4a|mp4)$/i, 'image/jpeg': /\.jpe?g$/i, 'image/png': /\.png$/i, 'image/webp': /\.webp$/i };
/** The name as people know it, with the ending of what the file really is. */
export function tidyName(given: string, mime?: PictureMime | SoundMime): string {
  const last = given.normalize('NFC').replace(UNSEEN, '').split(/[\\/]/).at(-1)!.replace(/\s+/g, ' ').trim();
  const ending = mime && ENDINGS[mime].exec(last)?.[0];
  const stem = last.slice(0, ending ? -ending.length : undefined).replace(ending || !mime ? '' : /\.(?:jpe?g|png|webp|gif|heic|heif|avif|bmp|tiff?)$/i, '');
  return `${[...stem].slice(0, 100).join('').replace(/^[. ]+|[. ]+$/g, '') || 'image'}${ending ?? (mime ? `.${EXTENSION[mime]}` : '')}`;
}

export interface StoredSound {
  mime: SoundMime;
  body: Buffer;
  preview: null;
  width: null;
  height: null;
}
export interface Slot {
  id: string;
  objectKey: string;
  previewKey: string;
}
interface Earlier extends FileRef {
  roomId: string;
  state: 'reserved' | 'ready';
  source: Buffer;
}
/**
 * Claims the space an upload needs. The browser names each upload. If one of that name was stored already, only its
 * answer got lost, and the file is returned with the fingerprint of what arrived. One that never finished is replaced.
 */
export async function reserveFile(db: Db, actor: Actor, roomId: string, upload: { id: string; name: string; bytes: number }, serverLimit: number | null): Promise<{ slot: Slot } | { file: FileRef; source: Buffer }> {
  const room = await db.maybe<{ joined: boolean; archived: boolean; readOnly: boolean }>(sql`
    SELECT r.id IN (SELECT authz.joined_rooms()) AS joined, r.archived_at IS NOT NULL AS archived, (SELECT status FROM workspaces w WHERE w.id = r.workspace_id) <> 'active' AS "readOnly"
    FROM rooms r WHERE r.workspace_id = ${actor.workspaceId} AND r.id = ${roomId}`);
  if (!room) throw new AppError('not_found');
  const earlier = await db.maybe<Earlier>(sql`
    SELECT ${REF}, f.room_id AS "roomId", f.state, f.source_digest AS source FROM files f
    WHERE f.workspace_id = ${actor.workspaceId} AND f.owner_id = ${actor.userId} AND f.upload_id = ${upload.id}`);
  if (earlier?.state === 'ready') {
    if (earlier.roomId !== roomId) throw new AppError('conflict');
    const { source, ...file } = earlier;
    return { file, source };
  }
  requireWritable(room);
  if (!room.joined) throw new AppError('forbidden');
  if (earlier) await db.exec(sql`DELETE FROM files WHERE id = ${earlier.id} AND state = 'reserved'`);
  const slot: Slot = { id: uuidv7(), objectKey: newKey(), previewKey: newKey() };
  await db.exec(sql`SELECT authz.reserve_file(${slot.id}, ${roomId}, ${upload.id}, ${tidyName(upload.name)}, ${upload.bytes}, ${slot.objectKey}, ${slot.previewKey}, ${serverLimit})`);
  return { slot };
}

export async function finishFile(db: Db, slot: Slot, given: string, source: Buffer, picture: CleanPicture | StoredSound, serverLimit: number | null): Promise<FileRef> {
  const { mime, body, preview, width, height } = picture;
  const name = tidyName(given, mime);
  await db.exec(sql`SELECT authz.finish_file(${slot.id}, ${name}, ${mime}, ${body.length}, ${preview?.length ?? null}, ${width}, ${height}, ${digest(body)}, ${digest(source)}, ${serverLimit})`);
  return { id: slot.id, name, mime, bytes: body.length, width, height };
}

/** Takes back a file that is in no message. Its space is free at once, and its bytes go soon after. */
export const discardFile = (db: Db, actor: Actor, id: string) =>
  db.exec(sql`DELETE FROM files WHERE workspace_id = ${actor.workspaceId} AND id = ${id} AND owner_id = ${actor.userId} AND message_id IS NULL`);

/** Puts uploads into a message, in the given order. Only one's own, from the same room, and each only once. */
export async function attachFiles(db: Db, actor: Actor, roomId: string, messageId: string, ids: readonly string[]): Promise<void> {
  const attached = await db.exec(sql`
    UPDATE files f SET message_id = ${messageId}, position = x.place - 1, expires_at = NULL FROM unnest(${ids}::uuid[]) WITH ORDINALITY AS x (id, place)
    WHERE f.workspace_id = ${actor.workspaceId} AND f.room_id = ${roomId} AND f.id = x.id AND f.owner_id = ${actor.userId} AND f.state = 'ready' AND f.message_id IS NULL`);
  if (attached !== ids.length) throw new AppError('conflict', { message: 'A picture is no longer available. Attach it again.' });
}

/** Row security decides who gets an answer: the people who can read the conversation, and before sending only the owner. */
export async function findFile(db: Db, actor: Actor, id: string): Promise<StoredPicture> {
  const file = await db.maybe<StoredPicture>(sql`
    SELECT name, mime, size::float8 AS size, (bytes - size)::float8 AS "previewSize", digest, object_key AS "objectKey", preview_key AS "previewKey" FROM files
    WHERE workspace_id = ${actor.workspaceId} AND id = ${id} AND state = 'ready'`);
  if (!file) throw new AppError('not_found');
  return file;
}

/** What was shared in one conversation, or in all this person can read. */
export async function listFiles(db: Db, actor: Actor, query: z.output<typeof FileQuery>): Promise<FilePage> {
  const files = await db.rows<SharedFile>(sql`
    SELECT ${REF}, f.room_id AS "roomId", f.message_id AS "messageId", m.root_id AS "rootId", f.owner_id AS "ownerId", m.created_at AS "sentAt"
    FROM files f JOIN messages m ON m.id = f.message_id
    WHERE f.workspace_id = ${actor.workspaceId} AND f.message_id IS NOT NULL
      ${query.q ? sql`AND ${matching(sql`f.name`, query.q)}` : sql``} ${query.from ? sql`AND f.owner_id = ${query.from}` : sql``}
      ${query.room ? sql`AND f.room_id = ${query.room}` : sql``} ${query.before ? sql`AND f.id < ${query.before}` : sql``}
    ORDER BY f.id DESC LIMIT ${query.limit + 1}`);
  const page = files.slice(0, query.limit);
  return { files: page, next: files.length > query.limit ? page.at(-1)!.id : null };
}
