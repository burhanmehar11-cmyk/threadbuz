import { Id, ImportMessagesInput, ImportRoomInput, ImportRun, OK, Ok } from '@threadbuz/contracts';
import { sql, uuidv7 } from '@threadbuz/db';
import { z } from 'zod';
import type { Router } from '../http/route.ts';
import { requireManager } from '../http/route.ts';
import { audit } from '../lib/audit.ts';
import { takeWithin } from '../lib/limits.ts';

const RUN = sql`id, state, added, duplicates, created_at AS "createdAt"`;
/** Conversations from another chat. The file is read in the owner's browser. What arrives here is only what they chose. */
export function importRoutes(route: Router): void {
  const params = z.object({ id: Id });
  route.workspace('GET', '/imports', { response: z.object({ imports: z.array(ImportRun) }) }, async ({ db, actor }) => {
    requireManager(actor);
    return { imports: await db.rows<ImportRun>(sql`SELECT ${RUN} FROM imports WHERE workspace_id = ${actor.workspaceId} ORDER BY created_at DESC LIMIT 10`) };
  });
  route.workspace('POST', '/imports', { response: z.object({ id: Id }), status: 201 }, async ({ db, actor }) => {
    requireManager(actor);
    await takeWithin(db, `import:${actor.workspaceId}`, 20, 86_400);
    const id = uuidv7();
    await db.exec(sql`SELECT authz.start_import(${id})`);
    await audit(db, actor, 'import.started', 'import', id);
    return { id };
  });
  route.workspace('POST', '/imports/:id/rooms', { params, body: ImportRoomInput, response: z.object({ roomId: Id }) }, ({ db, params: { id }, body }) =>
    db.one(sql`SELECT authz.import_room(${id}, ${body.source}, ${uuidv7()}, ${body.name}, ${body.topic}, ${body.memberIds}::uuid[]) AS "roomId"`));
  route.workspace('POST', '/imports/:id/messages', { params, body: ImportMessagesInput, response: z.object({ added: z.number().int() }), bodyLimit: 4_000_000 }, ({ db, params: { id }, body }) =>
    db.one(sql`SELECT authz.import_messages(${id}, ${body.roomId}, ${JSON.stringify(body.messages)}::jsonb) AS added`));
  route.workspace('POST', '/imports/:id/finish', { params, response: Ok }, async ({ db, params: { id } }) => {
    await db.exec(sql`SELECT authz.finish_import(${id})`);
    return OK;
  });
  route.workspace('POST', '/imports/:id/undo', { params, response: z.object({ kept: z.number().int() }) }, async ({ db, actor, params: { id } }) => {
    const result = await db.one<{ kept: number }>(sql`SELECT authz.undo_import(${id}) AS kept`);
    await audit(db, actor, 'import.undone', 'import', id);
    return result;
  });
}
