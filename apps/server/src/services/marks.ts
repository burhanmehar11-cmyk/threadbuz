import { LIMITS, type Message, type PinList, type SavedPage, type SavedQuery, type SavedState } from '@threadbuz/contracts';
import { none, sql, uuidv7, type Db } from '@threadbuz/db';
import type { z } from 'zod';
import type { Actor } from '../http/route.ts';
import { AppError } from '../lib/errors.ts';
import { lockMessage, messagesById, readMessage, type Target } from './messages.ts';
import { appendEvent, requireReadable, tellUser } from './rooms.ts';

/** Locks a message somebody wrote and that is still there. What the system wrote is a record and stays as it is. */
async function lockWritten(db: Db, actor: Actor, id: string): Promise<Target> {
  const target = await lockMessage(db, actor, id);
  if (target.deleted) throw new AppError('message_deleted');
  if (target.senderId === null) throw new AppError('forbidden');
  return target;
}
/** Everyone in the conversation gets the message again, now with its new marks. */
async function announce(db: Db, actor: Actor, target: Target, id: string, type: string): Promise<void> {
  const seq = await appendEvent(db, actor, target.roomId, type, id);
  await db.exec(sql`UPDATE messages SET updated_seq = ${seq} WHERE workspace_id = ${actor.workspaceId} AND id = ${id}`);
}

/** Asking twice for the same thing changes nothing the second time. */
export async function setReaction(db: Db, actor: Actor, id: string, emoji: string, wanted: boolean): Promise<Message> {
  const target = await lockWritten(db, actor, id);
  const { mine, others } = await db.one<{ mine: boolean; others: number }>(sql`
    SELECT coalesce(bool_or(emoji = ${emoji} AND user_id = ${actor.userId}), false) AS mine, count(DISTINCT emoji) FILTER (WHERE emoji <> ${emoji})::int AS others
    FROM reactions WHERE message_id = ${id}`);
  if (mine === wanted) return readMessage(db, actor, id);
  if (wanted) {
    if (others >= LIMITS.reactionsPerMessage) throw new AppError('conflict', { message: `A message can carry ${LIMITS.reactionsPerMessage} different reactions. Use one that is there.` });
    await db.exec(sql`
      INSERT INTO reactions (id, workspace_id, room_id, message_id, user_id, emoji) VALUES (${uuidv7()}, ${actor.workspaceId}, ${target.roomId}, ${id}, ${actor.userId}, ${emoji})`);
  } else {
    await db.exec(sql`DELETE FROM reactions WHERE workspace_id = ${actor.workspaceId} AND message_id = ${id} AND emoji = ${emoji} AND user_id = ${actor.userId}`);
  }
  await announce(db, actor, target, id, 'message.reaction');
  return readMessage(db, actor, id);
}

/** Pins belong to the conversation: whoever writes in it may add and remove them. */
export async function setPin(db: Db, actor: Actor, id: string, wanted: boolean): Promise<Message> {
  const target = await lockWritten(db, actor, id);
  const { pinned, count } = await db.one<{ pinned: boolean; count: number }>(sql`
    SELECT coalesce(bool_or(message_id = ${id}), false) AS pinned, count(*)::int AS count FROM pins WHERE workspace_id = ${actor.workspaceId} AND room_id = ${target.roomId}`);
  if (pinned === wanted) return readMessage(db, actor, id);
  if (wanted) {
    if (count >= LIMITS.pinsPerRoom) throw new AppError('conflict', { message: `A conversation can keep ${LIMITS.pinsPerRoom} pins. Remove one first.` });
    await db.exec(sql`INSERT INTO pins (message_id, workspace_id, room_id, pinned_by) VALUES (${id}, ${actor.workspaceId}, ${target.roomId}, ${actor.userId})`);
  } else {
    await db.exec(sql`DELETE FROM pins WHERE workspace_id = ${actor.workspaceId} AND message_id = ${id}`);
  }
  await announce(db, actor, target, id, wanted ? 'message.pinned' : 'message.unpinned');
  return readMessage(db, actor, id);
}

export async function listPins(db: Db, actor: Actor, roomId: string): Promise<PinList> {
  await requireReadable(db, actor, roomId);
  const pins = await db.rows<{ id: string; pinnedBy: string; pinnedAt: string }>(sql`
    SELECT message_id AS id, pinned_by AS "pinnedBy", pinned_at AS "pinnedAt" FROM pins
    WHERE workspace_id = ${actor.workspaceId} AND room_id = ${roomId} ORDER BY pinned_at DESC, message_id DESC LIMIT ${LIMITS.pinsPerRoom}`);
  const messages = await messagesById(db, actor, pins.map((pin) => pin.id));
  return { pins: pins.flatMap(({ id, ...pin }) => (messages.has(id) ? [{ ...pin, message: messages.get(id)! }] : [])) };
}

/** A person's own list. Nobody else is told, and a conversation they only read from the outside counts too. */
export async function saveMessage(db: Db, actor: Actor, id: string, state: SavedState): Promise<Message> {
  const { deletedAt, roomId } = await readMessage(db, actor, id);
  if (deletedAt) throw new AppError('message_deleted');
  await db.exec(sql`
    INSERT INTO saved_messages (workspace_id, user_id, room_id, message_id, done_at) VALUES (${actor.workspaceId}, ${actor.userId}, ${roomId}, ${id}, ${state === 'done' ? sql`now()` : sql`NULL`})
    ON CONFLICT (user_id, message_id) DO UPDATE SET done_at = excluded.done_at, saved_at = CASE WHEN excluded.done_at IS NULL THEN now() ELSE saved_messages.saved_at END
      WHERE (saved_messages.done_at IS NULL) <> (excluded.done_at IS NULL)`);
  await tellUser(db, actor, actor.userId, `${state === 'open' ? 'saved' : 'unsaved'}:${id}`);
  return readMessage(db, actor, id);
}
export async function unsaveMessage(db: Db, actor: Actor, id: string): Promise<Message> {
  const message = await readMessage(db, actor, id);
  const removed = await db.exec(sql`DELETE FROM saved_messages WHERE workspace_id = ${actor.workspaceId} AND user_id = ${actor.userId} AND message_id = ${id}`);
  if (removed) await tellUser(db, actor, actor.userId, `unsaved:${id}`);
  return { ...message, saved: false };
}

export async function listSaved(db: Db, actor: Actor, query: z.output<typeof SavedQuery>): Promise<SavedPage> {
  const mine = sql`s.workspace_id = ${actor.workspaceId} AND s.user_id = ${actor.userId}`;
  // What was done last comes first among the done ones.
  const at = query.state === 'done' ? sql`s.done_at` : sql`s.saved_at`;
  const rows = await db.rows<{ id: string; savedAt: string; doneAt: string | null }>(sql`
    SELECT s.message_id AS id, s.saved_at AS "savedAt", s.done_at AS "doneAt" FROM saved_messages s
    WHERE ${mine} AND s.done_at IS ${query.state === 'done' ? sql`NOT NULL` : sql`NULL`}
      ${query.before ? sql`AND (${at}, s.message_id) < (SELECT ${at}, s.message_id FROM saved_messages s WHERE ${mine} AND s.message_id = ${query.before})` : none}
    ORDER BY ${at} DESC, s.message_id DESC LIMIT ${query.limit + 1}`);
  const page = rows.slice(0, query.limit);
  const messages = await messagesById(db, actor, page.map((row) => row.id));
  return {
    items: page.flatMap(({ id, ...row }) => (messages.has(id) ? [{ ...row, message: messages.get(id)! }] : [])),
    next: rows.length > query.limit ? page.at(-1)!.id : null,
  };
}
