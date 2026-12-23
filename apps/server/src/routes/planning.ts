import {
  DraftList, DraftText, Id, OK, Ok, PersonalLists, PersonalListsInput, RescheduleInput, Scheduled, ScheduledList, ScheduleInput, UnreadRooms, type When,
} from '@threadbuz/contracts';
import { sql, uuidv7, type Db } from '@threadbuz/db';
import { z } from 'zod';
import type { Actor, Router } from '../http/route.ts';
import type { Sealer } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import type { Limiter } from '../lib/limits.ts';
import { enqueue } from '../lib/outbox.ts';
import { messagesById } from '../services/messages.ts';
import { tellUser } from '../services/rooms.ts';

const MOST = 200;
const SCHEDULED = sql`id, kind, room_id AS "roomId", root_id AS "rootId", message_id AS "messageId", body, run_at AS "runAt", to_char(local_time, 'YYYY-MM-DD"T"HH24:MI') AS local, zone, problem`;

/** The moment behind a time on the wall. The database knows when clocks change: a time that is skipped comes after the gap. */
async function moment(db: Db, { local, zone }: When): Promise<string> {
  if (!(await db.maybe(sql`SELECT 1 FROM pg_timezone_names WHERE name = ${zone}`))) throw new AppError('validation_failed', { fields: { at: 'This time zone isn’t known.' } });
  const found = await db.maybe<{ at: string; late: boolean; far: boolean }>(sql`
    SELECT at, at <= now() AS late, at > now() + interval '366 days' AS far FROM (SELECT ${local}::timestamp AT TIME ZONE ${zone} AS at) AS x`);
  if (!found || found.late) throw new AppError('validation_failed', { fields: { at: 'This time has passed. Choose a later one.' } });
  if (found.far) throw new AppError('validation_failed', { fields: { at: 'Choose a time within a year.' } });
  return found.at;
}

export function planningRoutes(route: Router, { limiter, sealer }: { limiter: Limiter; sealer: Sealer }): void {
  const byId = z.object({ id: Id });
  const mine = ({ workspaceId, userId }: Actor) => sql`workspace_id = ${workspaceId} AND user_id = ${userId}`;
  const plan = (db: Db, actor: Actor, id: string, runAt: string) =>
    enqueue(db, sealer, { queue: 'notify', kind: 'scheduled.due', dedupeKey: `scheduled:${id}:${uuidv7()}`, data: { id }, workspaceId: actor.workspaceId, runAt });
  const read = async (db: Db, actor: Actor, id: string): Promise<Scheduled> => {
    const found = await db.maybe<Scheduled>(sql`SELECT ${SCHEDULED} FROM scheduled WHERE ${mine(actor)} AND id = ${id}`);
    if (!found) throw new AppError('not_found');
    return found;
  };

  route.workspace('GET', '/me/lists', { response: PersonalLists }, async ({ db, actor }) =>
    (await db.maybe<PersonalLists>(sql`SELECT folders, searches FROM personal_lists WHERE ${mine(actor)}`)) ?? { folders: [], searches: [] });
  route.workspace('PUT', '/me/lists', { body: PersonalListsInput, response: PersonalLists, before: (me) => limiter.take(`lists:${me.userId}`, 60, 60_000) }, async ({ db, actor, body }) => {
    const [folders, searches] = [body.folders && JSON.stringify(body.folders), body.searches && JSON.stringify(body.searches)];
    const saved = await db.one<PersonalLists>(sql`
      INSERT INTO personal_lists AS p (workspace_id, user_id, folders, searches) VALUES (${actor.workspaceId}, ${actor.userId}, coalesce(${folders ?? null}::jsonb, '[]'), coalesce(${searches ?? null}::jsonb, '[]'))
      ON CONFLICT (workspace_id, user_id) DO UPDATE SET folders = coalesce(${folders ?? null}::jsonb, p.folders), searches = coalesce(${searches ?? null}::jsonb, p.searches) RETURNING folders, searches`);
    await tellUser(db, actor, actor.userId, 'lists');
    return saved;
  });

  route.workspace('GET', '/drafts', { response: DraftList }, async ({ db, actor }) => ({
    drafts: await db.rows<DraftText>(sql`SELECT room_id AS "roomId", root_id AS "rootId", body FROM drafts WHERE ${mine(actor)} ORDER BY updated_at DESC LIMIT ${MOST}`),
  }));
  // An empty text removes it.
  route.workspace('PUT', '/drafts', { body: DraftText, response: Ok, before: (me) => limiter.take(`drafts:${me.userId}`, 120, 60_000) }, async ({ db, actor, body: { roomId, rootId, body } }) => {
    const same = sql`${mine(actor)} AND room_id = ${roomId} AND root_id IS NOT DISTINCT FROM ${rootId}`;
    let changed: number;
    if (!body.trim()) changed = await db.exec(sql`DELETE FROM drafts WHERE ${same}`);
    else {
      if (!(await db.maybe(sql`SELECT 1 FROM rooms WHERE workspace_id = ${actor.workspaceId} AND id = ${roomId}`))) throw new AppError('not_found');
      if (rootId && !(await db.maybe(sql`SELECT 1 FROM messages WHERE workspace_id = ${actor.workspaceId} AND room_id = ${roomId} AND id = ${rootId}`))) throw new AppError('not_found');
      const { count } = await db.one<{ count: number }>(sql`SELECT count(*)::int AS count FROM drafts WHERE ${mine(actor)}`);
      if (count >= MOST && !(await db.maybe(sql`SELECT 1 FROM drafts WHERE ${same}`))) throw new AppError('conflict', { message: 'There are too many drafts. Delete some first.' });
      changed = await db.exec(sql`
        INSERT INTO drafts AS d (workspace_id, user_id, room_id, root_id, body) VALUES (${actor.workspaceId}, ${actor.userId}, ${roomId}, ${rootId}, ${body})
        ON CONFLICT (user_id, room_id, root_id) DO UPDATE SET body = excluded.body, updated_at = now() WHERE d.body <> excluded.body`);
    }
    if (changed) await tellUser(db, actor, actor.userId, 'drafts');
    return OK;
  });

  route.workspace('GET', '/scheduled', { response: ScheduledList }, async ({ db, actor }) => ({ items: await db.rows<Scheduled>(sql`SELECT ${SCHEDULED} FROM scheduled WHERE ${mine(actor)} ORDER BY run_at, id LIMIT ${MOST}`) }));
  route.workspace('POST', '/scheduled', { body: ScheduleInput, response: Scheduled, status: 201, before: (me) => limiter.take(`schedule:${me.userId}`, 30, 60_000) }, async ({ db, actor, body }) => {
    const { count } = await db.one<{ count: number }>(sql`SELECT count(*)::int AS count FROM scheduled WHERE ${mine(actor)}`);
    if (count >= MOST) throw new AppError('conflict', { message: 'Too much is planned already. Remove something first.' });
    const [id, runAt] = [uuidv7(), await moment(db, body.at)];
    if (body.kind === 'reminder') {
      const made = await db.exec(sql`
        INSERT INTO scheduled (id, workspace_id, user_id, room_id, kind, message_id, local_time, zone, run_at)
        SELECT ${id}, m.workspace_id, ${actor.userId}, m.room_id, 'reminder', m.id, ${body.at.local}::timestamp, ${body.at.zone}, ${runAt} FROM messages m
        WHERE m.workspace_id = ${actor.workspaceId} AND m.id = ${body.messageId} AND m.deleted_at IS NULL`);
      if (!made) throw new AppError('not_found');
    } else {
      const room = await db.maybe<{ open: boolean }>(sql`SELECT id IN (SELECT authz.postable_rooms()) AS open FROM rooms WHERE workspace_id = ${actor.workspaceId} AND id = ${body.roomId}`);
      if (!room) throw new AppError('not_found');
      if (!room.open) throw new AppError('forbidden');
      if (body.rootId && !(await db.maybe(sql`SELECT 1 FROM messages WHERE workspace_id = ${actor.workspaceId} AND room_id = ${body.roomId} AND id = ${body.rootId} AND root_id IS NULL AND deleted_at IS NULL`))) throw new AppError('not_found');
      await db.exec(sql`
        INSERT INTO scheduled (id, workspace_id, user_id, room_id, kind, root_id, body, mention_ids, mention_everyone, local_time, zone, run_at)
        VALUES (${id}, ${actor.workspaceId}, ${actor.userId}, ${body.roomId}, 'message', ${body.rootId}, ${body.body}, ${body.mentionIds}::uuid[], ${body.mentionEveryone}, ${body.at.local}::timestamp, ${body.at.zone}, ${runAt})`);
    }
    await plan(db, actor, id, runAt);
    await tellUser(db, actor, actor.userId, 'scheduled');
    return read(db, actor, id);
  });
  route.workspace('PATCH', '/scheduled/:id', { params: byId, body: RescheduleInput, response: Scheduled }, async ({ db, actor, params: { id }, body: { at } }) => {
    const runAt = await moment(db, at);
    if (!(await db.exec(sql`UPDATE scheduled SET local_time = ${at.local}::timestamp, zone = ${at.zone}, run_at = ${runAt}, problem = NULL WHERE ${mine(actor)} AND id = ${id}`))) throw new AppError('not_found');
    await plan(db, actor, id, runAt);
    await tellUser(db, actor, actor.userId, 'scheduled');
    return read(db, actor, id);
  });
  route.workspace('DELETE', '/scheduled/:id', { params: byId, response: Ok }, async ({ db, actor, params: { id } }) => {
    if (!(await db.exec(sql`DELETE FROM scheduled WHERE ${mine(actor)} AND id = ${id}`))) throw new AppError('not_found');
    await tellUser(db, actor, actor.userId, 'scheduled');
    return OK;
  });

  // The conversations with something new, with the last few messages of each.
  route.workspace('GET', '/unread', { response: UnreadRooms }, async ({ db, actor }) => {
    const rows = await db.rows<{ roomId: string; ids: string[] }>(sql`
      SELECT rm.room_id AS "roomId", n.ids FROM room_members rm JOIN rooms r ON r.id = rm.room_id
      CROSS JOIN LATERAL (SELECT array_agg(x.id ORDER BY x.created_seq) AS ids, max(x.created_at) AS newest FROM (
        SELECT m.id, m.created_seq, m.created_at FROM messages m WHERE m.workspace_id = rm.workspace_id AND m.room_id = rm.room_id AND m.root_id IS NULL AND m.created_seq > rm.last_read_seq
          AND m.sender_id <> rm.user_id AND m.deleted_at IS NULL ORDER BY m.created_seq DESC LIMIT 5) AS x) AS n
      WHERE rm.workspace_id = ${actor.workspaceId} AND rm.user_id = ${actor.userId} AND NOT rm.muted AND r.archived_at IS NULL AND n.ids IS NOT NULL
      ORDER BY (r.kind = 'dm') DESC, n.newest DESC LIMIT 40`);
    const messages = await messagesById(db, actor, rows.flatMap((row) => row.ids));
    return { rooms: rows.map(({ roomId, ids }) => ({ roomId, messages: ids.flatMap((id) => messages.get(id) ?? []) })) };
  });
}
