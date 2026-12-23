import type { ActivityCount, AlertList, InboxChange, InboxItem, InboxPage, InboxQuery, InboxType, MessageList } from '@threadbuz/contracts';
import { join, none, sql, uuidv7, type Db, type Sql } from '@threadbuz/db';
import type { z } from 'zod';
import type { Actor } from '../http/route.ts';
import { AppError } from '../lib/errors.ts';
import { messagesById } from './messages.ts';
import { tellUser } from './rooms.ts';
import { unreadReplies } from './threads.ts';

const mine = (actor: Actor) => sql`i.workspace_id = ${actor.workspaceId} AND i.user_id = ${actor.userId}`;

/** What the menu shows. A conversation somebody muted or left asks for nothing. */
export async function activityCount(db: Db, actor: Actor): Promise<ActivityCount> {
  return db.one<ActivityCount>(sql`
    SELECT count(*) FILTER (WHERE type <> 'reaction')::int AS unread, count(*) FILTER (WHERE type = 'reaction')::int AS reactions,
      (SELECT count(*)::int FROM thread_members t JOIN room_members rm ON rm.room_id = t.room_id AND rm.user_id = t.user_id AND NOT rm.muted JOIN messages r ON r.id = t.root_id
        WHERE t.workspace_id = ${actor.workspaceId} AND t.user_id = ${actor.userId} AND t.following AND r.updated_seq > t.last_read_seq AND EXISTS (${unreadReplies(actor)})) AS threads
    FROM (SELECT DISTINCT i.type, i.subject FROM inbox i JOIN room_members rm ON rm.room_id = i.room_id AND rm.user_id = i.user_id AND NOT rm.muted
      WHERE ${mine(actor)} AND i.read_at IS NULL AND i.cleared_at IS NULL) AS waiting`);
}

interface Group {
  id: string;
  type: InboxType;
  messageId: string;
  rootId: string | null;
  fresh: number;
  total: number;
  freshActors: string[];
  actors: string[];
  createdAt: string;
  muted: boolean;
}
/** Everything about one thing is one item: ten replies in a thread are one line, not ten. */
export async function readInbox(db: Db, actor: Actor, query: z.output<typeof InboxQuery>): Promise<InboxPage> {
  const newest = (column: Sql) => sql`(array_agg(${column} ORDER BY i.id DESC))[1]`;
  const groups = await db.rows<Group>(sql`
    SELECT * FROM (
      SELECT i.type, ${newest(sql`i.id`)} AS id, ${newest(sql`i.message_id`)} AS "messageId", ${newest(sql`i.root_id`)} AS "rootId", max(i.created_at) AS "createdAt",
        count(*) FILTER (WHERE i.read_at IS NULL)::int AS fresh, count(*)::int AS total, coalesce(bool_or(rm.muted), true) AS muted,
        array_remove(array_agg(i.actor_id ORDER BY i.id DESC) FILTER (WHERE i.read_at IS NULL), NULL) AS "freshActors", array_remove(array_agg(i.actor_id ORDER BY i.id DESC), NULL) AS actors
      FROM inbox i LEFT JOIN room_members rm ON rm.room_id = i.room_id AND rm.user_id = i.user_id
      WHERE ${mine(actor)} AND i.cleared_at IS NULL ${query.type ? sql`AND i.type = ${query.type}` : none}
      GROUP BY i.type, i.subject) AS g
    WHERE g.fresh ${query.state === 'unread' ? sql`> 0` : sql`= 0`} ${query.before ? sql`AND g.id < ${query.before}` : none}
    ORDER BY g.id DESC LIMIT ${query.limit + 1}`);
  const page = groups.slice(0, query.limit);
  const messages = await messagesById(db, actor, page.flatMap((group) => [group.messageId, ...(group.rootId ? [group.rootId] : [])]));
  const items = page.flatMap((group): InboxItem[] => {
    const message = messages.get(group.messageId);
    if (!message) return [];
    const unread = group.fresh > 0;
    return [
      {
        id: group.id,
        type: group.type,
        message,
        root: group.rootId ? (messages.get(group.rootId) ?? null) : null,
        actorIds: [...new Set(unread ? group.freshActors : group.actors)],
        count: unread ? group.fresh : group.total,
        createdAt: group.createdAt,
        unread,
        muted: group.muted,
      },
    ];
  });
  return { items, next: groups.length > query.limit ? page.at(-1)!.id : null };
}

/** Changes an entry and those of the same thing before it. A reply that arrived since stays as it is. */
export async function changeInbox(db: Db, actor: Actor, id: string, change: InboxChange): Promise<void> {
  const entry = await db.maybe<{ type: InboxType; subject: string }>(sql`SELECT i.type, i.subject FROM inbox i WHERE ${mine(actor)} AND i.id = ${id}`);
  if (!entry) throw new AppError('not_found');
  const same = sql`${mine(actor)} AND i.type = ${entry.type} AND i.subject = ${entry.subject} AND i.id <= ${id}`;
  if (change.read === true) await db.exec(sql`UPDATE inbox i SET read_at = now() WHERE ${same} AND i.read_at IS NULL`);
  // One of them is enough to bring the thing back.
  if (change.read === false) await db.exec(sql`UPDATE inbox i SET read_at = NULL WHERE ${mine(actor)} AND i.id = ${id}`);
  if (change.cleared === true) await db.exec(sql`UPDATE inbox i SET cleared_at = now() WHERE ${same} AND i.cleared_at IS NULL`);
  // Brings back what was cleared together, and not what had been cleared before.
  if (change.cleared === false) await db.exec(sql`UPDATE inbox i SET cleared_at = NULL WHERE ${same} AND i.cleared_at = (SELECT max(x.cleared_at) FROM inbox x WHERE x.user_id = i.user_id AND x.type = i.type AND x.subject = i.subject)`);
  await tellUser(db, actor, actor.userId, 'activity');
}

/** Everything somebody has seen on their list. What came later is still news. */
export async function readAll(db: Db, actor: Actor, upTo: string, type: InboxType | undefined): Promise<void> {
  const conditions = [mine(actor), sql`i.read_at IS NULL`, sql`i.id <= ${upTo}`, ...(type ? [sql`i.type = ${type}`] : [])];
  if (await db.exec(sql`UPDATE inbox i SET read_at = now() WHERE ${join(conditions, ' AND ')}`)) await tellUser(db, actor, actor.userId, 'activity');
}

/** The last thing said in every direct message. */
export async function latestDirect(db: Db, actor: Actor): Promise<MessageList> {
  const rows = await db.rows<{ id: string | null }>(sql`
    SELECT (SELECT m.id FROM messages m WHERE m.workspace_id = r.workspace_id AND m.room_id = r.id AND m.root_id IS NULL AND m.deleted_at IS NULL ORDER BY m.created_seq DESC LIMIT 1) AS id
    FROM rooms r WHERE r.workspace_id = ${actor.workspaceId} AND r.kind = 'dm' ORDER BY r.id LIMIT 500`);
  return { messages: [...(await messagesById(db, actor, rows.flatMap((row) => row.id ?? []))).values()] };
}

const ALERTS = 20;
/**
 * What somebody should hear about while they look elsewhere: direct messages, what concerns them, and whole channels if
 * they chose that. Nothing they muted, nothing they have read, and nothing that is older than an hour.
 */
export async function listAlerts(db: Db, actor: Actor, after: string | undefined): Promise<AlertList> {
  // The first time only says where to begin.
  if (!after) return { messages: [], cursor: uuidv7() };
  const rows = await db.rows<{ id: string; key: string; reminder: boolean }>(sql`
    (SELECT m.id, m.id AS key, false AS reminder FROM room_members rm JOIN rooms r ON r.id = rm.room_id JOIN messages m ON m.room_id = rm.room_id
    WHERE rm.workspace_id = ${actor.workspaceId} AND rm.user_id = ${actor.userId} AND NOT rm.muted AND (r.kind = 'dm' OR rm.notify <> 'none') AND r.archived_at IS NULL
      AND m.id > ${after} AND m.created_at > now() - interval '1 hour' AND m.deleted_at IS NULL AND m.sender_id IS DISTINCT FROM ${actor.userId}
      AND ((m.root_id IS NULL AND m.kind = 'user' AND m.created_seq > rm.last_read_seq AND (r.kind = 'dm' OR rm.notify = 'all'))
        OR EXISTS (SELECT 1 FROM inbox i WHERE i.user_id = rm.user_id AND i.message_id = m.id AND i.type NOT IN ('reaction', 'reminder') AND i.read_at IS NULL AND i.cleared_at IS NULL))
    ORDER BY m.id DESC LIMIT ${ALERTS})
    UNION ALL
    (SELECT i.message_id, i.id, true FROM inbox i WHERE ${mine(actor)} AND i.type = 'reminder' AND i.id > ${after} AND i.created_at > now() - interval '1 hour' AND i.read_at IS NULL AND i.cleared_at IS NULL)
    ORDER BY key DESC LIMIT ${ALERTS}`);
  const messages = await messagesById(db, actor, rows.map(({ id }) => id));
  return { messages: rows.toReversed().flatMap(({ id }) => messages.get(id) ?? []), reminders: rows.flatMap((row) => (row.reminder ? [row.id] : [])), cursor: rows[0]?.key ?? after };
}
