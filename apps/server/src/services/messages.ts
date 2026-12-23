import { LIMITS, type EditMessageInput, type EventPage, type Message, type MessagePage, type RoomEvent, type SendMessageInput, type SendMessageResult, type ThreadPage } from '@threadbuz/contracts';
import { none, sql, uuidv7, type Db, type Sql } from '@threadbuz/db';
import type { z } from 'zod';
import type { Actor } from '../http/route.ts';
import { digest } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { attachFiles, FILES_OF_MESSAGE } from './files.ts';
import { NOTICE_OF_MESSAGE, REVIEWS_OF_MESSAGE } from './reviews.ts';
import { appendEvent, lockRoom, requireReadable, requireWritable, type LockedRoom } from './rooms.ts';

/** Current state of messages, with everything the client needs to draw them. */
const messageQuery = (actor: Actor, filter: Sql, tail: Sql) => sql`
  SELECT m.id, m.room_id AS "roomId", m.sender_id AS "senderId", m.kind, CASE WHEN m.sender_id = ${actor.userId} AND m.kind = 'user' THEN m.client_message_id END AS "clientMessageId",
    m.root_id AS "rootId", m.body, m.created_seq::text AS seq, m.updated_seq::text AS "updatedSeq", m.revision, m.created_at AS "createdAt",
    m.edited_at AS "editedAt", m.deleted_at AS "deletedAt", m.reply_count AS "replyCount", m.last_reply_at AS "lastReplyAt",
    CASE WHEN m.reply_count = 0 THEN '{}'::uuid[] ELSE ARRAY(
      SELECT x.sender_id FROM messages x WHERE x.workspace_id = m.workspace_id AND x.room_id = m.room_id AND x.root_id = m.id AND x.deleted_at IS NULL AND x.kind = 'user' AND NOT EXISTS (SELECT 1 FROM imported_messages i WHERE i.message_id = x.id) AND NOT EXISTS (SELECT 1 FROM app_messages i WHERE i.message_id = x.id)
      GROUP BY x.sender_id ORDER BY max(x.created_seq) DESC LIMIT 4) END AS "replierIds",
    coalesce((SELECT json_agg(json_build_object('emoji', g.emoji, 'count', g.count, 'mine', g.mine, 'userIds', g.people) ORDER BY g.first, g.emoji) FROM (
      SELECT x.emoji, count(*)::int AS count, bool_or(x.user_id = ${actor.userId}) AS mine, json_agg(x.user_id ORDER BY x.id) AS people, min(x.created_at) AS first
      FROM reactions x WHERE x.message_id = m.id GROUP BY x.emoji) AS g), '[]'::json) AS reactions,
    ${FILES_OF_MESSAGE} AS files,
    coalesce((SELECT json_agg(json_build_object('userId', x.user_id, 'label', x.label) ORDER BY x.label) FROM mentions x WHERE x.message_id = m.id), '[]'::json) AS mentions,
    EXISTS (SELECT 1 FROM pins x WHERE x.message_id = m.id) AS pinned,
    EXISTS (SELECT 1 FROM saved_messages x WHERE x.message_id = m.id AND x.user_id = ${actor.userId} AND x.done_at IS NULL) AS saved,
    coalesce((SELECT x.author FROM imported_messages x WHERE x.message_id = m.id), (SELECT x.name FROM app_messages x WHERE x.message_id = m.id)) AS "importedFrom",
    EXISTS (SELECT 1 FROM app_messages x WHERE x.message_id = m.id) AS "fromApp",
    ${REVIEWS_OF_MESSAGE} AS reviews, ${NOTICE_OF_MESSAGE} AS notice
  FROM messages m WHERE m.workspace_id = ${actor.workspaceId} AND ${filter} ${tail}`;

const readMessages = (db: Db, actor: Actor, filter: Sql, tail: Sql): Promise<Message[]> => db.rows(messageQuery(actor, filter, tail));
export async function readMessage(db: Db, actor: Actor, id: string): Promise<Message> {
  const [message] = await readMessages(db, actor, sql`m.id = ${id}`, none);
  if (!message) throw new AppError('not_found');
  return message;
}
/** For lists that name messages. One that this person can't read any more is simply not in it. */
export async function messagesById(db: Db, actor: Actor, ids: readonly string[]): Promise<Map<string, Message>> {
  if (!ids.length) return new Map();
  const messages = await readMessages(db, actor, sql`m.id = ANY (${[...new Set(ids)]}::uuid[])`, none);
  return new Map(messages.map((message) => [message.id, message]));
}

interface Named {
  body: string;
  mentionIds: string[];
  mentionEveryone: boolean;
}
/**
 * Puts a message into the inbox of everyone it concerns. Whom it names is decided here: colleagues whose name really
 * stands in the text, whatever the request says.
 */
async function tellPeople(db: Db, actor: Actor, id: string, roomKind: LockedRoom['kind'], { body, mentionIds, mentionEveryone }: Named): Promise<void> {
  const people = mentionIds.length
    ? await db.rows<{ userId: string; label: string }>(sql`
        SELECT user_id AS "userId", display_name AS label FROM memberships
        WHERE workspace_id = ${actor.workspaceId} AND user_id = ANY (${mentionIds}::uuid[]) AND status = 'active' AND position('@' || display_name IN ${body}) > 0`)
    : [];
  const everyone = mentionEveryone && roomKind !== 'dm' && body.includes('@channel');
  await db.exec(sql`SELECT authz.tell_people(${id}, ${people.map((person) => person.userId)}::uuid[], ${people.map((person) => person.label)}::text[], ${everyone})`);
}

export async function sendMessage(db: Db, actor: Actor, roomId: string, input: z.output<typeof SendMessageInput>): Promise<SendMessageResult> {
  const room = await lockRoom(db, actor, roomId);
  const content = digest(JSON.stringify([input.body, input.rootId, [...input.fileIds].sort(), [...input.mentionIds].sort(), ...(input.mentionEveryone ? ['everyone'] : [])]));
  const previous = await db.maybe<{ id: string; seq: string; same: boolean }>(sql`
    SELECT id, created_seq::text AS seq, request_digest = ${content} AS same FROM messages
    WHERE workspace_id = ${actor.workspaceId} AND room_id = ${roomId} AND sender_id = ${actor.userId} AND client_message_id = ${input.clientMessageId}`);
  if (previous) {
    // A retry after a lost answer gets the committed result, even if the room was archived since.
    if (!previous.same) throw new AppError('idempotency_mismatch');
    return { messageId: previous.id, seq: previous.seq, duplicate: true, message: await readMessage(db, actor, previous.id) };
  }
  requireWritable(room);
  if (room.kind === 'dm') {
    const peer = await db.maybe(sql`
      SELECT 1 FROM room_members rm JOIN memberships m ON m.workspace_id = rm.workspace_id AND m.user_id = rm.user_id
      WHERE rm.room_id = ${roomId} AND rm.user_id <> ${actor.userId} AND m.status = 'active' LIMIT 1`);
    if (!peer) throw new AppError('forbidden', { message: 'Nobody else is left in this conversation.' });
  }
  if (input.rootId) {
    const root = await db.maybe<{ rootId: string | null }>(sql`
      SELECT root_id AS "rootId" FROM messages WHERE workspace_id = ${actor.workspaceId} AND room_id = ${roomId} AND id = ${input.rootId}`);
    if (!root) throw new AppError('not_found');
    if (root.rootId) throw new AppError('bad_request');
  }
  const id = uuidv7();
  const seq = await appendEvent(db, actor, roomId, 'message.created', id);
  await db.exec(sql`
    INSERT INTO messages (id, workspace_id, room_id, sender_id, client_message_id, request_digest, root_id, body, created_seq, updated_seq)
    VALUES (${id}, ${actor.workspaceId}, ${roomId}, ${actor.userId}, ${input.clientMessageId}, ${content}, ${input.rootId}, ${input.body}, ${seq}, ${seq})`);
  if (input.fileIds.length) await attachFiles(db, actor, roomId, id, input.fileIds);
  if (input.rootId) {
    await db.exec(sql`
      UPDATE messages SET reply_count = reply_count + 1, last_reply_at = now(), updated_seq = ${seq}
      WHERE workspace_id = ${actor.workspaceId} AND room_id = ${roomId} AND id = ${input.rootId}`);
  }
  if (input.rootId || input.mentionIds.length || input.mentionEveryone) await tellPeople(db, actor, id, room.kind, input);
  return { messageId: id, seq, duplicate: false, message: await readMessage(db, actor, id) };
}

export interface Target {
  roomId: string;
  roomKind: LockedRoom['kind'];
  rootId: string | null;
  /** Null for a line the system wrote. Nobody can change one. */
  senderId: string | null;
  revision: number;
  deleted: boolean;
  body: string;
}
/** Locks the room before the message, the same order every other change uses. */
export async function lockMessage(db: Db, actor: Actor, id: string): Promise<Target> {
  const found = await db.maybe<{ roomId: string }>(sql`SELECT room_id AS "roomId" FROM messages WHERE workspace_id = ${actor.workspaceId} AND id = ${id}`);
  if (!found) throw new AppError('not_found');
  const room = await lockRoom(db, actor, found.roomId);
  requireWritable(room);
  return db.one<Target>(sql`
    SELECT room_id AS "roomId", ${room.kind}::text AS "roomKind", root_id AS "rootId", CASE kind WHEN 'user' THEN sender_id END AS "senderId", revision, deleted_at IS NOT NULL AS deleted, body
    FROM messages WHERE workspace_id = ${actor.workspaceId} AND id = ${id}`);
}

export async function editMessage(db: Db, actor: Actor, id: string, input: z.output<typeof EditMessageInput>): Promise<Message> {
  const target = await lockMessage(db, actor, id);
  if (target.senderId !== actor.userId) throw new AppError('forbidden');
  if (target.deleted) throw new AppError('message_deleted');
  if (target.body === input.body) return readMessage(db, actor, id);
  if (target.revision !== input.revision) throw new AppError('stale_version');
  if (!input.body && !(await db.maybe(sql`SELECT 1 FROM files WHERE workspace_id = ${actor.workspaceId} AND message_id = ${id} LIMIT 1`))) {
    throw new AppError('validation_failed', { fields: { body: 'Write a message first.' } });
  }
  const seq = await appendEvent(db, actor, target.roomId, 'message.edited', id);
  await db.exec(sql`
    INSERT INTO message_revisions (workspace_id, room_id, message_id, revision, body) VALUES (${actor.workspaceId}, ${target.roomId}, ${id}, ${target.revision}, ${target.body})`);
  await db.exec(sql`
    UPDATE messages SET body = ${input.body}, revision = revision + 1, edited_at = now(), updated_seq = ${seq} WHERE workspace_id = ${actor.workspaceId} AND id = ${id}`);
  await tellPeople(db, actor, id, target.roomKind, input);
  return readMessage(db, actor, id);
}

/** Leaves a marker without text. Earlier versions, pictures, reactions, pins and every entry in a list are removed too, so nothing can bring them back. */
export async function deleteMessage(db: Db, actor: Actor, id: string): Promise<Message> {
  const target = await lockMessage(db, actor, id);
  if (target.senderId !== actor.userId) throw new AppError('forbidden');
  if (!target.deleted) {
    const seq = await appendEvent(db, actor, target.roomId, 'message.deleted', id);
    await db.exec(sql`DELETE FROM message_revisions WHERE workspace_id = ${actor.workspaceId} AND room_id = ${target.roomId} AND message_id = ${id}`);
    await db.exec(sql`UPDATE messages SET body = '', deleted_at = now(), updated_seq = ${seq} WHERE workspace_id = ${actor.workspaceId} AND id = ${id}`);
    if (target.rootId) {
      await db.exec(sql`
        UPDATE messages r SET reply_count = r.reply_count - 1, updated_seq = ${seq},
          last_reply_at = (SELECT max(x.created_at) FROM messages x WHERE x.workspace_id = r.workspace_id AND x.room_id = r.room_id AND x.root_id = r.id AND x.deleted_at IS NULL)
        WHERE r.workspace_id = ${actor.workspaceId} AND r.room_id = ${target.roomId} AND r.id = ${target.rootId}`);
    }
    // Last, because it also changes how much the workspace stores, and everyone waits for that number.
    await db.exec(sql`DELETE FROM files WHERE workspace_id = ${actor.workspaceId} AND message_id = ${id}`);
  }
  return readMessage(db, actor, id);
}

/** One page of a room's main timeline, oldest first. Must run in a snapshot transaction. */
export async function readPage(db: Db, actor: Actor, roomId: string, query: { before?: string | undefined; around?: string | undefined; limit: number }): Promise<MessagePage> {
  const { headSeq } = await requireReadable(db, actor, roomId);
  const inRoom = sql`m.room_id = ${roomId} AND m.root_id IS NULL`;
  if (query.around) {
    // A link to a reply opens the page around the message that started its thread.
    const target = await db.maybe<{ seq: string }>(sql`
      SELECT coalesce(r.created_seq, m.created_seq)::text AS seq FROM messages m LEFT JOIN messages r ON r.id = m.root_id
      WHERE m.workspace_id = ${actor.workspaceId} AND m.room_id = ${roomId} AND m.id = ${query.around}`);
    if (!target) throw new AppError('not_found');
    const half = Math.ceil(query.limit / 2);
    const older = await readMessages(db, actor, sql`${inRoom} AND m.created_seq <= ${target.seq}`, sql`ORDER BY m.created_seq DESC LIMIT ${half + 1}`);
    const newer = await readMessages(db, actor, sql`${inRoom} AND m.created_seq > ${target.seq}`, sql`ORDER BY m.created_seq LIMIT ${half + 1}`);
    return { messages: [...older.slice(0, half).reverse(), ...newer.slice(0, half)], headSeq, hasOlder: older.length > half, hasNewer: newer.length > half };
  }
  const rows = await readMessages(db, actor, query.before ? sql`${inRoom} AND m.created_seq < ${query.before}` : inRoom, sql`ORDER BY m.created_seq DESC LIMIT ${query.limit + 1}`);
  return { messages: rows.slice(0, query.limit).reverse(), headSeq, hasOlder: rows.length > query.limit, hasNewer: false };
}

export async function readThread(db: Db, actor: Actor, id: string, query: { before?: string | undefined; limit: number }): Promise<ThreadPage> {
  const root = await readMessage(db, actor, id);
  if (root.rootId) throw new AppError('not_found');
  const { headSeq } = await requireReadable(db, actor, root.roomId);
  const own = await db.maybe<Pick<ThreadPage, 'following' | 'lastReadSeq' | 'waiting'>>(sql`
    SELECT following, last_read_seq::text AS "lastReadSeq",
      EXISTS (SELECT 1 FROM inbox i WHERE i.user_id = t.user_id AND i.room_id = t.room_id AND i.root_id = t.root_id AND i.type NOT IN ('reaction', 'reminder') AND i.read_at IS NULL AND i.cleared_at IS NULL) AS waiting
    FROM thread_members t WHERE workspace_id = ${actor.workspaceId} AND root_id = ${id} AND user_id = ${actor.userId}`);
  const inThread = sql`m.room_id = ${root.roomId} AND m.root_id = ${id}`;
  const rows = await readMessages(db, actor, query.before ? sql`${inThread} AND m.created_seq < ${query.before}` : inThread, sql`ORDER BY m.created_seq DESC LIMIT ${query.limit + 1}`);
  return { root, replies: rows.slice(0, query.limit).reverse(), headSeq, hasOlder: rows.length > query.limit, ...(own ?? { following: false, lastReadSeq: null, waiting: false }) };
}

/**
 * What changed after a position. Events name messages and never carry text, so replaying old ones
 * always shows the current state. Must run in a snapshot transaction.
 */
export async function readEvents(db: Db, actor: Actor, roomId: string, after: string): Promise<EventPage> {
  const { headSeq } = await requireReadable(db, actor, roomId);
  const position = BigInt(after);
  // Ahead of the server means the database went back in time, for example after a restore.
  if (position > BigInt(headSeq)) return { events: [], messages: [], headSeq, resyncRequired: true };
  const events = await db.rows<RoomEvent>(sql`
    SELECT e.seq::text AS seq, e.type, e.object_id AS "objectId", e.actor_id AS "actorId" FROM room_events e
    WHERE e.workspace_id = ${actor.workspaceId} AND e.room_id = ${roomId} AND e.seq > ${after} ORDER BY e.seq LIMIT ${LIMITS.eventsPage}`);
  const first = events[0];
  if (position < BigInt(headSeq) && (!first || BigInt(first.seq) !== position + 1n)) return { events: [], messages: [], headSeq, resyncRequired: true };
  const ids = [...new Set(events.filter((event) => event.type.startsWith('message.')).flatMap((event) => event.objectId ?? []))];
  const messages = ids.length
    ? await readMessages(
        db,
        actor,
        sql`m.room_id = ${roomId} AND (m.id = ANY (${ids}::uuid[]) OR m.id IN (
          SELECT x.root_id FROM messages x WHERE x.workspace_id = ${actor.workspaceId} AND x.room_id = ${roomId} AND x.id = ANY (${ids}::uuid[]) AND x.root_id IS NOT NULL))`,
        sql`ORDER BY m.created_seq`,
      )
    : [];
  return { events, messages, headSeq, resyncRequired: false };
}
