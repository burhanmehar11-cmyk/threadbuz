import type { Message, ThreadList, ThreadListQuery } from '@threadbuz/contracts';
import { none, sql, type Db } from '@threadbuz/db';
import type { z } from 'zod';
import type { Actor } from '../http/route.ts';
import { AppError } from '../lib/errors.ts';
import { messagesById, readMessage } from './messages.ts';
import { tellUser } from './rooms.ts';

/** Replies of thread `t` that its reader hasn't seen. A decision counts for everyone, also for the person it is filed under. */
export const unreadReplies = (actor: Actor) => sql`
  SELECT 1 FROM messages m WHERE m.workspace_id = t.workspace_id AND m.room_id = t.room_id AND m.root_id = t.root_id AND m.created_seq > t.last_read_seq
    AND (m.sender_id <> ${actor.userId} OR m.kind = 'system') AND m.deleted_at IS NULL`;

const REPLIES_SHOWN = 3;
const UNREAD_CAP = 100;

/** The threads somebody follows, the one with the latest reply first. */
export async function listThreads(db: Db, actor: Actor, query: z.output<typeof ThreadListQuery>): Promise<ThreadList> {
  const rows = await db.rows<{ id: string; lastReadSeq: string; unread: number; replyIds: string[] }>(sql`
    SELECT t.root_id AS id, t.last_read_seq::text AS "lastReadSeq", (SELECT count(*)::int FROM (${unreadReplies(actor)} LIMIT ${UNREAD_CAP}) AS u) AS unread,
      ARRAY(SELECT m.id FROM messages m WHERE m.workspace_id = t.workspace_id AND m.room_id = t.room_id AND m.root_id = t.root_id AND m.deleted_at IS NULL
        ORDER BY m.created_seq DESC LIMIT ${REPLIES_SHOWN}) AS "replyIds"
    FROM thread_members t JOIN messages r ON r.id = t.root_id JOIN room_members rm ON rm.room_id = t.room_id AND rm.user_id = t.user_id
    WHERE t.workspace_id = ${actor.workspaceId} AND t.user_id = ${actor.userId} AND t.following AND r.reply_count > 0
      ${query.before ? sql`AND (r.last_reply_at, r.id) < (SELECT b.last_reply_at, b.id FROM messages b WHERE b.id = ${query.before})` : none}
    ORDER BY r.last_reply_at DESC, r.id DESC LIMIT ${query.limit + 1}`);
  const page = rows.slice(0, query.limit);
  const messages = await messagesById(db, actor, page.flatMap((row) => [row.id, ...row.replyIds]));
  return {
    threads: page.map(({ id, replyIds, ...row }) => ({ ...row, root: messages.get(id)!, replies: replyIds.flatMap((reply) => messages.get(reply) ?? []).reverse() })),
    next: rows.length > query.limit ? page.at(-1)!.id : null,
  };
}

async function requireRoot(db: Db, actor: Actor, id: string): Promise<Message> {
  const root = await readMessage(db, actor, id);
  if (root.rootId) throw new AppError('not_found');
  return root;
}

/** Hearing about new replies or not. Someone who starts now has nothing to catch up on. */
export async function setFollowing(db: Db, actor: Actor, rootId: string, following: boolean): Promise<void> {
  const { roomId } = await requireRoot(db, actor, rootId);
  const changed = await db.exec(sql`
    INSERT INTO thread_members (workspace_id, room_id, root_id, user_id, following, last_read_seq)
      SELECT r.workspace_id, r.id, ${rootId}, ${actor.userId}, ${following}, r.head_seq FROM rooms r
      WHERE r.workspace_id = ${actor.workspaceId} AND r.id = ${roomId} AND r.id IN (SELECT authz.joined_rooms())
      ON CONFLICT (root_id, user_id) DO UPDATE SET following = excluded.following`);
  if (!changed) throw new AppError('forbidden');
  if (!following) await db.exec(sql`UPDATE inbox SET read_at = now() WHERE workspace_id = ${actor.workspaceId} AND user_id = ${actor.userId} AND root_id = ${rootId} AND type = 'reply' AND read_at IS NULL`);
  await tellUser(db, actor, actor.userId, 'rooms');
}

/** Like the position in a conversation: never backwards, and never past what was committed. */
export async function markThreadRead(db: Db, actor: Actor, rootId: string, seq: string): Promise<string> {
  const { roomId } = await requireRoot(db, actor, rootId);
  const { upTo } = await db.one<{ upTo: string }>(sql`SELECT least(${seq}::numeric, head_seq)::text AS "upTo" FROM rooms WHERE workspace_id = ${actor.workspaceId} AND id = ${roomId}`);
  const moved = await db.maybe<{ seq: string }>(sql`
    UPDATE thread_members SET last_read_seq = ${upTo} WHERE workspace_id = ${actor.workspaceId} AND root_id = ${rootId} AND user_id = ${actor.userId} AND last_read_seq < ${upTo}
    RETURNING last_read_seq::text AS seq`);
  const settled = await db.exec(sql`
    UPDATE inbox SET read_at = now() WHERE workspace_id = ${actor.workspaceId} AND user_id = ${actor.userId} AND root_id = ${rootId} AND seq <= ${upTo} AND read_at IS NULL AND type <> 'reaction'`);
  if (moved || settled) await tellUser(db, actor, actor.userId, 'read');
  return upTo;
}
