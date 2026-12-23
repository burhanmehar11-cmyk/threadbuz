import { AuditPage, DeleteWorkspaceInput, DeleteWorkspaceResult, ExportInput, ExportResult, FirstSteps, Id, Measures, OK, Ok, PlanPage, PlanRequestInput, Usage } from '@threadbuz/contracts';
import { sql } from '@threadbuz/db';
import { Readable } from 'node:stream';
import { z } from 'zod';
import type { Confirmation } from '../auth/confirm.ts';
import type { Config } from '../config.ts';
import type { FileStore } from '../files/store.ts';
import { Bytes, SENT, type Router } from '../http/route.ts';
import { zip } from '../lib/zip.ts';
import { contents, findExport, readAudit, readFirstSteps, readMeasures, readPlan, readUsage, requestDeletion, requestExport, requestPlan } from '../services/data.ts';

/** What a workspace uses, what was done in it, and how it is taken along or given up. */
export function dataRoutes(route: Router, { config, confirm, files }: { config: Config; confirm: Confirmation; files: FileStore }): void {
  route.workspace('GET', '/usage', { response: Usage }, ({ db, actor }) => readUsage(db, actor));
  route.workspace('GET', '/measures', { response: Measures }, ({ db, actor }) => readMeasures(db, actor));
  route.workspace('GET', '/first-steps', { response: FirstSteps }, ({ db, actor }) => readFirstSteps(db, actor));
  route.workspace('GET', '/plan', { response: PlanPage }, ({ db, actor }) => readPlan(db, actor));
  // Nothing can be paid here yet. The operator sees the wish and grants the plan by hand.
  route.workspace('POST', '/plan/requests', { body: PlanRequestInput, response: Ok }, async ({ db, actor, body }) => {
    await requestPlan(db, actor, body.tier);
    return OK;
  });
  route.workspace('GET', '/audit', { query: z.object({ before: Id.optional() }), response: AuditPage }, ({ db, actor, query }) => readAudit(db, actor, query.before));

  route.transfer('POST', '/exports', { body: ExportInput, response: ExportResult, status: 201 }, async ({ me, body, within }) => {
    await confirm(me, body.password);
    return within('write', (db, actor) => requestExport(db, actor, body.pictures));
  });
  route.transfer('GET', '/exports/:id', { params: z.object({ id: Id }), response: Bytes }, async ({ reply, params, within, request }) => {
    const { pictures, slug } = await within('read', (db, actor) => findExport(db, actor, params.id));
    const pieces = async function* () {
      yield* zip(contents(within, files, pictures));
      await within('write', (db) => db.exec(sql`UPDATE export_jobs SET finished_at = now() WHERE id = ${params.id}`));
    };
    const body = Readable.from(pieces(), { objectMode: false });
    body.once('error', (error) => request.log.warn({ name: error.name, code: (error as { code?: string }).code }, 'an export ended early'));
    reply.headers({ 'content-type': 'application/zip', 'content-disposition': `attachment; filename="threadbuz-${slug}-${new Date().toISOString().slice(0, 10)}.zip"` }).send(body);
    return SENT;
  });

  route.transfer('POST', '/deletion', { body: DeleteWorkspaceInput, response: DeleteWorkspaceResult }, async ({ me, body, within }) => {
    await confirm(me, body.password);
    return within('write', (db, actor) => requestDeletion(db, actor, body.name, config.DELETION_DAYS));
  });
}
