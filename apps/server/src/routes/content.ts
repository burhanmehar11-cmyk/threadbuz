import { Bookmark, BookmarkInput, BookmarkList, CreateNoteInput, CreateTaskInput, FoundContent, Id, Note, NoteList, NoteVersions, OK, Ok, searchTerms, Task, TaskList, UpdateNoteInput, UpdateTaskInput, type NoteSummary } from '@threadbuz/contracts';
import { sql, uuidv7, type Db } from '@threadbuz/db';
import { z } from 'zod';
import type { Actor, Router } from '../http/route.ts';
import { AppError } from '../lib/errors.ts';
import type { Limiter } from '../lib/limits.ts';

const MOST = { notes: 200, tasks: 1000, bookmarks: 30 } as const;
const SUMMARY = sql`n.id, n.room_id AS "roomId", n.title, n.revision, n.created_by AS "createdBy", n.updated_by AS "updatedBy", n.updated_at AS "updatedAt"`;
const TASK = sql`t.id, t.room_id AS "roomId", t.list, t.title, t.owner_id AS "ownerId", t.due_on::text AS "dueOn", t.created_by AS "createdBy", t.created_at AS "createdAt", t.done_at AS "doneAt", t.done_by AS "doneBy",
  CASE WHEN t.message_id IS NOT NULL THEN json_build_object('id', t.message_id, 'rootId', (SELECT m.root_id FROM messages m WHERE m.workspace_id = t.workspace_id AND m.id = t.message_id),
    'gone', NOT EXISTS (SELECT 1 FROM messages m WHERE m.workspace_id = t.workspace_id AND m.id = t.message_id AND m.deleted_at IS NULL)) END AS message`;

/** Notes, tasks and links of a conversation. Whoever reads the conversation reads them, and whoever writes there changes them. */
export function contentRoutes(route: Router, { limiter }: { limiter: Limiter }): void {
  const byId = z.object({ id: Id });
  const often = (me: { userId: string }) => limiter.take(`content:${me.userId}`, 120, 60_000);
  const tell = (db: Db, room: string) => db.exec(sql`SELECT authz.tell_content(${room})`);
  /** A conversation this person may write in, with room for one more. */
  const writable = async (db: Db, actor: Actor, room: string, kind: keyof typeof MOST) => {
    const found = await db.maybe<{ open: boolean; count: number }>(sql`
      SELECT id IN (SELECT authz.postable_rooms()) AS open, (SELECT count(*)::int FROM ${kind === 'notes' ? sql`notes` : kind === 'tasks' ? sql`tasks` : sql`bookmarks`} c WHERE c.workspace_id = ${actor.workspaceId} AND c.room_id = ${room}) AS count
      FROM rooms WHERE workspace_id = ${actor.workspaceId} AND id = ${room}`);
    if (!found) throw new AppError('not_found');
    if (!found.open) throw new AppError('forbidden');
    if (found.count >= MOST[kind]) throw new AppError('conflict', { message: `There is no room for more ${kind} here. Remove some first.` });
  };
  /** The room of something that was changed. Without one, either it isn't there or writing isn't allowed. */
  const changed = async (db: Db, actor: Actor, kind: 'notes' | 'tasks' | 'bookmarks', id: string, room: { roomId: string } | null): Promise<string> => {
    if (room) return room.roomId;
    const table = kind === 'notes' ? sql`notes` : kind === 'tasks' ? sql`tasks` : sql`bookmarks`;
    throw new AppError((await db.maybe(sql`SELECT 1 FROM ${table} WHERE workspace_id = ${actor.workspaceId} AND id = ${id}`)) ? 'forbidden' : 'not_found');
  };

  const readNote = async (db: Db, actor: Actor, id: string): Promise<Note> => {
    const found = await db.maybe<Note>(sql`SELECT ${SUMMARY}, n.body FROM notes n WHERE n.workspace_id = ${actor.workspaceId} AND n.id = ${id}`);
    if (!found) throw new AppError('not_found');
    return found;
  };
  route.workspace('GET', '/rooms/:id/notes', { params: byId, response: NoteList }, async ({ db, actor, params }) => ({
    notes: await db.rows<NoteSummary>(sql`SELECT ${SUMMARY} FROM notes n WHERE n.workspace_id = ${actor.workspaceId} AND n.room_id = ${params.id} ORDER BY n.updated_at DESC, n.id`),
  }));
  route.workspace('POST', '/rooms/:id/notes', { params: byId, body: CreateNoteInput, response: Note, status: 201, before: often }, async ({ db, actor, params, body }) => {
    await writable(db, actor, params.id, 'notes');
    const id = uuidv7();
    await db.exec(sql`INSERT INTO notes (id, workspace_id, room_id, title, body, created_by, updated_by) VALUES (${id}, ${actor.workspaceId}, ${params.id}, ${body.title}, ${body.body}, ${actor.userId}, ${actor.userId})`);
    await tell(db, params.id);
    return readNote(db, actor, id);
  });
  route.workspace('GET', '/notes/:id', { params: byId, response: Note }, ({ db, actor, params }) => readNote(db, actor, params.id));
  route.workspace('PUT', '/notes/:id', { params: byId, body: UpdateNoteInput, response: Note, before: often }, async ({ db, actor, params, body }) => {
    const saved = await db.maybe<{ roomId: string }>(sql`
      UPDATE notes SET title = ${body.title}, body = ${body.body}, revision = revision + 1, updated_by = ${actor.userId}, updated_at = now()
      WHERE workspace_id = ${actor.workspaceId} AND id = ${params.id} AND revision = ${body.revision} RETURNING room_id AS "roomId"`);
    if (!saved && (await db.maybe(sql`SELECT 1 FROM notes n WHERE n.workspace_id = ${actor.workspaceId} AND n.id = ${params.id} AND n.revision <> ${body.revision}`))) throw new AppError('stale_version');
    await tell(db, await changed(db, actor, 'notes', params.id, saved));
    return readNote(db, actor, params.id);
  });
  route.workspace('DELETE', '/notes/:id', { params: byId, response: Ok }, async ({ db, actor, params }) => {
    const note = await readNote(db, actor, params.id);
    if (note.createdBy !== actor.userId && actor.role === 'member') throw new AppError('forbidden', { message: 'Only its author, an owner or an admin can delete a note.' });
    await tell(db, await changed(db, actor, 'notes', params.id, await db.maybe(sql`DELETE FROM notes WHERE workspace_id = ${actor.workspaceId} AND id = ${params.id} RETURNING room_id AS "roomId"`)));
    return OK;
  });
  route.workspace('GET', '/notes/:id/versions', { params: byId, response: NoteVersions }, async ({ db, actor, params }) => ({
    versions: await db.rows<NoteVersions['versions'][number]>(sql`
      SELECT revision, title, author_id AS "authorId", created_at AS "createdAt" FROM note_versions WHERE workspace_id = ${actor.workspaceId} AND note_id = ${params.id} ORDER BY revision DESC`),
  }));
  route.workspace('GET', '/notes/:id/versions/:revision', { params: z.object({ id: Id, revision: z.coerce.number().int().min(1).max(2_000_000_000) }), response: z.object({ title: z.string(), body: z.string() }) }, async ({ db, actor, params }) => {
    const found = await db.maybe<{ title: string; body: string }>(sql`SELECT title, body FROM note_versions WHERE workspace_id = ${actor.workspaceId} AND note_id = ${params.id} AND revision = ${params.revision}`);
    if (!found) throw new AppError('not_found');
    return found;
  });

  const readTask = async (db: Db, actor: Actor, id: string): Promise<Task> => {
    const found = await db.maybe<Task>(sql`SELECT ${TASK} FROM tasks t WHERE t.workspace_id = ${actor.workspaceId} AND t.id = ${id}`);
    if (!found) throw new AppError('not_found');
    return found;
  };
  route.workspace('GET', '/rooms/:id/tasks', { params: byId, response: TaskList }, async ({ db, actor, params }) => ({
    tasks: await db.rows<Task>(sql`SELECT ${TASK} FROM tasks t WHERE t.workspace_id = ${actor.workspaceId} AND t.room_id = ${params.id} ORDER BY t.done_at DESC NULLS FIRST, t.due_on NULLS LAST, t.created_at, t.id`),
  }));
  route.workspace('POST', '/rooms/:id/tasks', { params: byId, body: CreateTaskInput, response: Task, status: 201, before: often }, async ({ db, actor, params, body }) => {
    await writable(db, actor, params.id, 'tasks');
    if (body.messageId && !(await db.maybe(sql`SELECT 1 FROM messages WHERE workspace_id = ${actor.workspaceId} AND room_id = ${params.id} AND id = ${body.messageId} AND deleted_at IS NULL`))) throw new AppError('not_found');
    const id = uuidv7();
    await db.exec(sql`
      INSERT INTO tasks (id, workspace_id, room_id, list, title, owner_id, due_on, message_id, created_by)
      VALUES (${id}, ${actor.workspaceId}, ${params.id}, ${body.list}, ${body.title}, ${body.ownerId}, ${body.dueOn}::date, ${body.messageId}, ${actor.userId})`);
    await tell(db, params.id);
    return readTask(db, actor, id);
  });
  route.workspace('PATCH', '/tasks/:id', { params: byId, body: UpdateTaskInput, response: Task, before: often }, async ({ db, actor, params, body }) => {
    const has = (key: keyof typeof body) => body[key] !== undefined;
    const saved = await db.maybe<{ roomId: string }>(sql`
      UPDATE tasks SET title = coalesce(${body.title ?? null}, title), list = coalesce(${body.list ?? null}, list),
        owner_id = CASE WHEN ${has('ownerId')} THEN ${body.ownerId ?? null}::uuid ELSE owner_id END, due_on = CASE WHEN ${has('dueOn')} THEN ${body.dueOn ?? null}::date ELSE due_on END,
        done_at = CASE WHEN ${has('done')} THEN CASE WHEN ${body.done ?? false} THEN coalesce(done_at, now()) END ELSE done_at END,
        done_by = CASE WHEN ${has('done')} THEN CASE WHEN ${body.done ?? false} THEN coalesce(done_by, ${actor.userId}::uuid) END ELSE done_by END
      WHERE workspace_id = ${actor.workspaceId} AND id = ${params.id} RETURNING room_id AS "roomId"`);
    await tell(db, await changed(db, actor, 'tasks', params.id, saved));
    return readTask(db, actor, params.id);
  });
  route.workspace('DELETE', '/tasks/:id', { params: byId, response: Ok, before: often }, async ({ db, actor, params }) => {
    await tell(db, await changed(db, actor, 'tasks', params.id, await db.maybe(sql`DELETE FROM tasks WHERE workspace_id = ${actor.workspaceId} AND id = ${params.id} RETURNING room_id AS "roomId"`)));
    return OK;
  });
  // What one has to do, from all conversations.
  route.workspace('GET', '/tasks', { response: TaskList }, async ({ db, actor }) => ({
    tasks: await db.rows<Task>(sql`
      SELECT ${TASK} FROM tasks t JOIN rooms r ON r.id = t.room_id WHERE t.workspace_id = ${actor.workspaceId} AND t.owner_id = ${actor.userId} AND t.done_at IS NULL AND r.archived_at IS NULL
      ORDER BY t.due_on NULLS LAST, t.created_at, t.id LIMIT 500`),
  }));

  route.workspace('GET', '/rooms/:id/bookmarks', { params: byId, response: BookmarkList }, async ({ db, actor, params }) => ({
    bookmarks: await db.rows<Bookmark>(sql`SELECT id, title, url, created_by AS "createdBy" FROM bookmarks WHERE workspace_id = ${actor.workspaceId} AND room_id = ${params.id} ORDER BY created_at, id`),
  }));
  route.workspace('POST', '/rooms/:id/bookmarks', { params: byId, body: BookmarkInput, response: Bookmark, status: 201, before: often }, async ({ db, actor, params, body }) => {
    await writable(db, actor, params.id, 'bookmarks');
    const id = uuidv7();
    await db.exec(sql`INSERT INTO bookmarks (id, workspace_id, room_id, title, url, created_by) VALUES (${id}, ${actor.workspaceId}, ${params.id}, ${body.title}, ${body.url}, ${actor.userId})`);
    await tell(db, params.id);
    return { id, ...body, createdBy: actor.userId };
  });
  route.workspace('DELETE', '/bookmarks/:id', { params: byId, response: Ok, before: often }, async ({ db, actor, params }) => {
    await tell(db, await changed(db, actor, 'bookmarks', params.id, await db.maybe(sql`DELETE FROM bookmarks WHERE workspace_id = ${actor.workspaceId} AND id = ${params.id} RETURNING room_id AS "roomId"`)));
    return OK;
  });

  // Row security decides what can be found before anything is compared, counted or shown.
  route.workspace('GET', '/found', { query: z.object({ q: z.string().trim().min(1).max(200), room: Id.optional() }), response: FoundContent }, async ({ db, actor, query }) => {
    const terms = searchTerms(query.q);
    const among = (alias: 'n' | 't') => sql`${alias === 'n' ? sql`n` : sql`t`}.workspace_id = ${actor.workspaceId} AND (${query.room ?? null}::uuid IS NULL OR ${alias === 'n' ? sql`n` : sql`t`}.room_id = ${query.room ?? null}) AND ${alias === 'n' ? sql`n` : sql`t`}.search @@ authz.word_query(${terms}::text[])`;
    return {
      notes: await db.rows<FoundContent['notes'][number]>(sql`SELECT ${SUMMARY}, left(n.body, 300) AS excerpt FROM notes n WHERE ${among('n')} ORDER BY n.updated_at DESC LIMIT 50`),
      tasks: await db.rows<Task>(sql`SELECT ${TASK} FROM tasks t WHERE ${among('t')} ORDER BY t.created_at DESC LIMIT 50`),
    };
  });
}
