import type { CreateRoomInput, Room, RoomPreferencesInput, UpdateRoomInput } from '@threadbuz/contracts';
import { join, sql, uuidv7, type Db, type Sql } from '@threadbuz/db';
import type { z } from 'zod';
import { isManager, type Actor } from '../http/route.ts';
import { audit } from '../lib/audit.ts';
import { AppError } from '../lib/errors.ts';

/** Counting stops here. The interface shows 99+. */
const UNREAD_CAP = 100;

const roomQuery = (actor: Actor, filter: Sql) => sql`
  SELECT r.id, r.kind, r.name, r.topic, r.is_default AS "isDefault", r.sharing_enabled AS "sharingEnabled", r.archived_at AS "archivedAt",
    r.created_at AS "createdAt", r.head_seq::text AS "headSeq", rm.user_id IS NOT NULL AS joined,
    (SELECT count(*)::int FROM room_members x WHERE x.room_id = r.id) AS "memberCount",
    CASE WHEN r.kind = 'dm' THEN (SELECT CASE count(*) WHEN 1 THEN (array_agg(x.user_id))[1] END FROM room_members x WHERE x.room_id = r.id AND x.user_id <> ${actor.userId}) END AS "peerId",
    CASE WHEN r.kind = 'dm' THEN ARRAY(SELECT x.user_id FROM room_members x WHERE x.room_id = r.id AND x.user_id <> ${actor.userId} ORDER BY x.user_id) ELSE '{}' END AS "peerIds",
    coalesce(rm.last_read_seq, r.head_seq)::text AS "lastReadSeq",
    CASE WHEN rm.user_id IS NULL THEN 0 ELSE (SELECT count(*)::int FROM (
      SELECT 1 FROM messages m WHERE m.workspace_id = r.workspace_id AND m.room_id = r.id AND m.root_id IS NULL AND m.created_seq > rm.last_read_seq
        AND (m.sender_id <> ${actor.userId} OR m.kind = 'system' OR EXISTS (SELECT 1 FROM app_messages a WHERE a.message_id = m.id)) AND m.deleted_at IS NULL LIMIT ${UNREAD_CAP}) AS unread) END AS unread,
    CASE WHEN rm.user_id IS NULL THEN 0 ELSE (SELECT count(*)::int FROM inbox i
      WHERE i.user_id = ${actor.userId} AND i.room_id = r.id AND i.type = 'mention' AND i.root_id IS NULL AND i.read_at IS NULL AND i.cleared_at IS NULL) END AS mentions,
    coalesce(rm.muted, false) AS muted, coalesce(rm.notify, 'all') AS notify, coalesce(rm.starred, false) AS starred,
    (SELECT m.created_at FROM messages m WHERE m.workspace_id = r.workspace_id AND m.room_id = r.id AND m.root_id IS NULL ORDER BY m.created_seq DESC LIMIT 1) AS "lastMessageAt",
    ARRAY(SELECT DISTINCT g.guest_of FROM room_members x JOIN memberships g ON g.workspace_id = x.workspace_id AND g.user_id = x.user_id WHERE x.room_id = r.id AND g.guest_of IS NOT NULL AND g.status = 'active' ORDER BY g.guest_of) AS companies
  FROM rooms r LEFT JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = ${actor.userId}
  WHERE r.workspace_id = ${actor.workspaceId} AND ${filter} ORDER BY r.name NULLS LAST, r.id`;

/** Every room this person may know about: public channels, and private rooms and direct messages they take part in. */
export const listRooms = (db: Db, actor: Actor): Promise<Room[]> => db.rows(roomQuery(actor, sql`true`));

export interface LockedRoom {
  id: string;
  kind: 'public' | 'private' | 'dm';
  name: string | null;
  isDefault: boolean;
  archived: boolean;
  createdBy: string;
  headSeq: string;
  readOnly: boolean;
}
/**
 * Locks the room for one ordered change. Row security only lets participants lock it, so a missing
 * row means either "not yours to know about" or "you can read it but have not joined".
 */
export async function lockRoom(db: Db, actor: Actor, roomId: string): Promise<LockedRoom> {
  const room = await db.maybe<LockedRoom>(sql`
    SELECT r.id, r.kind, r.name, r.is_default AS "isDefault", r.archived_at IS NOT NULL AS archived, r.created_by AS "createdBy", r.head_seq::text AS "headSeq",
      (SELECT status FROM workspaces w WHERE w.id = r.workspace_id) <> 'active' AS "readOnly"
    FROM rooms r WHERE r.workspace_id = ${actor.workspaceId} AND r.id = ${roomId} FOR NO KEY UPDATE OF r`);
  if (room) return room;
  await requireReadable(db, actor, roomId);
  throw new AppError('forbidden');
}
export async function requireReadable(db: Db, actor: Actor, roomId: string): Promise<{ headSeq: string }> {
  const room = await db.maybe<{ headSeq: string }>(sql`SELECT head_seq::text AS "headSeq" FROM rooms WHERE workspace_id = ${actor.workspaceId} AND id = ${roomId}`);
  if (!room) throw new AppError('not_found');
  return room;
}
export function requireWritable(room: Pick<LockedRoom, 'readOnly' | 'archived'>): void {
  if (room.readOnly) throw new AppError('workspace_read_only');
  if (room.archived) throw new AppError('room_archived');
}

/** Raises the room sequence and records the change. Tabs are told after commit. */
export const appendEvent = async (db: Db, actor: Actor, roomId: string, type: string, objectId: string): Promise<string> =>
  (await db.one<{ seq: string }>(sql`SELECT authz.append_event(${actor.workspaceId}, ${roomId}, ${type}, ${objectId}, ${actor.userId})::text AS seq`)).seq;
/** Only the tabs of this one person. */
export const tellUser = (db: Db, actor: Actor, userId: string, what: string) => db.exec(sql`SELECT authz.notify_user(${actor.workspaceId}, ${userId}, ${what})`);
const tellWorkspace = (db: Db, actor: Actor, what: string) => db.exec(sql`SELECT authz.notify_workspace(${actor.workspaceId}, ${what})`);

export async function createRoom(db: Db, actor: Actor, input: z.output<typeof CreateRoomInput>): Promise<string> {
  const id = uuidv7();
  await db.exec(sql`SELECT authz.create_room(${id}, ${input.kind}, ${input.name}, ${input.topic}, ${input.memberIds}::uuid[])`);
  if (input.kind === 'public') await tellWorkspace(db, actor, 'rooms');
  return id;
}

export async function openDm(db: Db, actor: Actor, userIds: readonly string[]): Promise<string> {
  const others = [...new Set(userIds)].filter((id) => id !== actor.userId);
  const open = others.length > 1 ? sql`authz.open_group(${uuidv7()}, ${others}::uuid[])` : sql`authz.open_dm(${uuidv7()}, ${others[0] ?? actor.userId})`;
  return (await db.one<{ id: string }>(sql`SELECT ${open} AS id`)).id;
}

export async function updateRoom(db: Db, actor: Actor, roomId: string, input: z.output<typeof UpdateRoomInput>): Promise<void> {
  const room = await lockRoom(db, actor, roomId);
  if (room.readOnly) throw new AppError('workspace_read_only');
  if (room.kind === 'dm') throw new AppError('forbidden');
  const settings = input.name !== undefined || input.sharingEnabled !== undefined || input.archived !== undefined;
  // Anyone in the channel keeps its topic current. Its name and state belong to whoever runs it.
  if (settings && !isManager(actor) && room.createdBy !== actor.userId) throw new AppError('forbidden');
  if (input.sharingEnabled && !isManager(actor)) throw new AppError('forbidden');
  if (input.archived && room.isDefault) throw new AppError('conflict', { message: 'The default channel can’t be archived.' });
  if (room.archived && input.archived !== false) throw new AppError('room_archived');
  const sets = [
    ...(input.name === undefined ? [] : [sql`name = ${input.name}`]),
    ...(input.topic === undefined ? [] : [sql`topic = ${input.topic}`]),
    ...(input.sharingEnabled === undefined ? [] : [sql`sharing_enabled = ${input.sharingEnabled}`]),
    ...(input.archived === undefined ? [] : [input.archived ? sql`archived_at = coalesce(archived_at, now())` : sql`archived_at = NULL`]),
  ];
  if (!sets.length) return;
  await db.exec(sql`UPDATE rooms SET ${join(sets)} WHERE workspace_id = ${actor.workspaceId} AND id = ${roomId}`);
  await appendEvent(db, actor, roomId, 'room.updated', roomId);
  if (settings) {
    await audit(db, actor, input.archived === undefined ? 'room.updated' : input.archived ? 'room.archived' : 'room.restored', 'room', roomId, input.sharingEnabled === undefined ? {} : { sharingEnabled: input.sharingEnabled });
    if (room.kind === 'public') await tellWorkspace(db, actor, 'rooms');
  }
}

/** Joining a public channel, or bringing a colleague into a channel you are in. */
export async function addMember(db: Db, actor: Actor, roomId: string, userId: string): Promise<void> {
  if (userId === actor.userId) {
    const joined = await db.exec(sql`
      INSERT INTO room_members (workspace_id, room_id, user_id, last_read_seq)
      SELECT r.workspace_id, r.id, ${userId}, r.head_seq FROM rooms r JOIN workspaces w ON w.id = r.workspace_id AND w.status = 'active'
      WHERE r.workspace_id = ${actor.workspaceId} AND r.id = ${roomId} AND r.kind = 'public' AND r.archived_at IS NULL
      ON CONFLICT DO NOTHING`);
    if (!joined) {
      const room = await db.maybe<{ archived: boolean; joined: boolean }>(sql`
        SELECT archived_at IS NOT NULL AS archived, id IN (SELECT authz.joined_rooms()) AS joined FROM rooms WHERE workspace_id = ${actor.workspaceId} AND id = ${roomId}`);
      if (!room) throw new AppError('not_found');
      if (room.joined) return;
      throw new AppError(room.archived ? 'room_archived' : 'workspace_read_only');
    }
  } else {
    const room = await lockRoom(db, actor, roomId);
    requireWritable(room);
    if (room.kind === 'dm') throw new AppError('forbidden');
    if (!isManager(actor) && (await db.maybe(sql`SELECT 1 FROM memberships WHERE workspace_id = ${actor.workspaceId} AND user_id = ${userId} AND guest_of IS NOT NULL`))) throw new AppError('forbidden', { message: 'An owner or an admin decides where guests take part.' });
    const added = await db.exec(sql`
      INSERT INTO room_members (workspace_id, room_id, user_id, last_read_seq)
      SELECT m.workspace_id, ${roomId}, m.user_id, ${room.headSeq}::bigint FROM memberships m
      WHERE m.workspace_id = ${actor.workspaceId} AND m.user_id = ${userId} AND m.status = 'active' ON CONFLICT DO NOTHING`);
    if (!added) {
      const known = await db.maybe(sql`SELECT 1 FROM room_members WHERE room_id = ${roomId} AND user_id = ${userId}`);
      if (!known) throw new AppError('not_found');
      return;
    }
  }
  await appendEvent(db, actor, roomId, 'member.joined', userId);
  await tellUser(db, actor, userId, 'rooms');
}

export async function removeMember(db: Db, actor: Actor, roomId: string, userId: string): Promise<void> {
  const room = await lockRoom(db, actor, roomId);
  if (room.kind === 'dm') throw new AppError('forbidden');
  if (room.isDefault) throw new AppError('conflict', { message: 'Everyone stays in the default channel.' });
  if (userId !== actor.userId && !isManager(actor) && room.createdBy !== actor.userId) throw new AppError('forbidden');
  const { present, others } = await db.one<{ present: boolean; others: number }>(sql`
    SELECT coalesce(bool_or(user_id = ${userId}), false) AS present, count(*) FILTER (WHERE user_id <> ${userId})::int AS others FROM room_members WHERE room_id = ${roomId}`);
  if (!present) return;
  // Nobody could ever read a private channel again after its last person left.
  if (room.kind === 'private' && others === 0) throw new AppError('conflict', { message: 'You’re the last person in this channel. Archive it instead.' });
  await appendEvent(db, actor, roomId, 'member.left', userId);
  await db.exec(sql`DELETE FROM room_members WHERE workspace_id = ${actor.workspaceId} AND room_id = ${roomId} AND user_id = ${userId}`);
  await tellUser(db, actor, userId, 'rooms');
}

export async function roomMemberIds(db: Db, actor: Actor, roomId: string): Promise<string[]> {
  await requireReadable(db, actor, roomId);
  const rows = await db.rows<{ id: string }>(sql`
    SELECT rm.user_id AS id FROM room_members rm JOIN memberships m ON m.workspace_id = rm.workspace_id AND m.user_id = rm.user_id
    WHERE rm.workspace_id = ${actor.workspaceId} AND rm.room_id = ${roomId} AND m.status = 'active' ORDER BY rm.joined_at, rm.user_id`);
  return rows.map((row) => row.id);
}

export async function setPreferences(db: Db, actor: Actor, roomId: string, input: RoomPreferencesInput): Promise<void> {
  const sets = [
    ...(input.muted === undefined ? [] : [sql`muted = ${input.muted}`]),
    ...(input.notify === undefined ? [] : [sql`notify = ${input.notify}`]),
    ...(input.starred === undefined ? [] : [sql`starred = ${input.starred}`]),
  ];
  if (!sets.length) return;
  const changed = await db.exec(sql`UPDATE room_members SET ${join(sets)} WHERE workspace_id = ${actor.workspaceId} AND room_id = ${roomId} AND user_id = ${actor.userId}`);
  if (!changed) {
    await requireReadable(db, actor, roomId);
    throw new AppError('forbidden');
  }
  await tellUser(db, actor, actor.userId, 'rooms');
}

/** Never moves backwards, and never past what the room has actually committed. */
export async function markRead(db: Db, actor: Actor, roomId: string, seq: string): Promise<string> {
  const row = await db.maybe<{ seq: string; moved: boolean }>(sql`
    WITH before AS (SELECT last_read_seq FROM room_members WHERE room_id = ${roomId} AND user_id = ${actor.userId})
    UPDATE room_members rm SET last_read_seq = least(${seq}::numeric, r.head_seq)::bigint FROM rooms r
    WHERE r.id = rm.room_id AND rm.workspace_id = ${actor.workspaceId} AND rm.room_id = ${roomId} AND rm.user_id = ${actor.userId}
    RETURNING rm.last_read_seq::text AS seq, rm.last_read_seq > (SELECT last_read_seq FROM before) AS moved`);
  if (!row) {
    await requireReadable(db, actor, roomId);
    throw new AppError('forbidden');
  }
  // What is in a thread stays open until somebody opens the thread.
  const settled = await db.exec(sql`
    UPDATE inbox SET read_at = now() WHERE workspace_id = ${actor.workspaceId} AND user_id = ${actor.userId} AND room_id = ${roomId} AND root_id IS NULL AND seq <= ${row.seq}
      AND read_at IS NULL AND type <> 'reaction'`);
  if (row.moved || settled) await tellUser(db, actor, actor.userId, 'read');
  return row.seq;
}
