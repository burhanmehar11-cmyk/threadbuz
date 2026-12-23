import {
  AppChange, AppDeliveries, AppInput, AppKeys, AppList, CommandInput, CommandResult, HookInput, HookResult, Id, OK, Ok, RoomApps, RotateInput, WorkflowInput, type App, type AppDelivery, type RoomApp,
} from '@threadbuz/contracts';
import { pgConstraint, sql, uuidv7, withoutTenant, type Db } from '@threadbuz/db';
import type pg from 'pg';
import { z } from 'zod';
import type { Config } from '../config.ts';
import { requireManager, type Actor, type Router } from '../http/route.ts';
import { audit } from '../lib/audit.ts';
import { digest, newToken, type Sealer } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import type { Limiter } from '../lib/limits.ts';
import { badAddress } from '../lib/outgoing.ts';
import { enqueue } from '../lib/outbox.ts';
import { secretContext } from '../worker/apps.ts';

const MOST = 30;
const MANAGED = sql`a.id, a.kind, a.name, a.scopes, a.command, a.hint, a.url, a.trigger, a.steps, a.state, a.failures, a.created_by AS "createdBy", a.created_at AS "createdAt",
  CASE WHEN a.old_until > now() THEN a.old_until END AS "oldUntil", ARRAY(SELECT r.room_id FROM app_rooms r WHERE r.app_id = a.id ORDER BY r.room_id) AS "roomIds"`;

/** The same words always give the same id, so a repeated request finds the message it already made. */
function keyOf(token: string, key: string): string {
  const hex = digest(`${token}\n${key}`).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function appRoutes(route: Router, { pool, config, limiter, sealer }: { pool: pg.Pool; config: Config; limiter: Limiter; sealer: Sealer }): void {
  const byId = z.object({ id: Id });
  const own = (actor: Actor, id: string) => sql`a.workspace_id = ${actor.workspaceId} AND a.id = ${id}`;
  const letIn = async (db: Db, actor: Actor, id: string, roomIds: readonly string[]) => {
    const { count } = await db.one<{ count: number }>(sql`SELECT count(*)::int AS count FROM rooms WHERE workspace_id = ${actor.workspaceId} AND id = ANY (${roomIds}::uuid[]) AND kind <> 'dm' AND archived_at IS NULL`);
    if (count !== new Set(roomIds).size) throw new AppError('not_found');
    await db.exec(sql`DELETE FROM app_rooms WHERE app_id = ${id} AND room_id <> ALL (${roomIds}::uuid[])`);
    await db.exec(sql`INSERT INTO app_rooms (workspace_id, app_id, room_id) SELECT ${actor.workspaceId}, ${id}, x FROM unnest(${[...new Set(roomIds)]}::uuid[]) AS x ON CONFLICT DO NOTHING`);
  };
  const free = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (pgConstraint(error) === 'apps_command') throw new AppError('validation_failed', { fields: { command: 'Another app uses this word.' } });
      throw error;
    }
  };
  const check = (app: z.output<typeof AppInput>) => {
    const wrong = app.url ? badAddress(app.url, config.HOOKS_ALLOW_LOCAL) : null;
    if (wrong) throw new AppError('validation_failed', { fields: { url: wrong } });
  };
  const room = async (db: Db, actor: Actor) => {
    requireManager(actor);
    const { count } = await db.one<{ count: number }>(sql`SELECT count(*)::int AS count FROM apps WHERE workspace_id = ${actor.workspaceId}`);
    if (count >= MOST) throw new AppError('conflict', { message: `A workspace can have ${MOST} apps and workflows.` });
  };
  const seal = (id: string, secret: string) => sealer.seal(secret, secretContext(id));

  route.workspace('GET', '/apps', { response: AppList }, async ({ db, actor }) => {
    requireManager(actor);
    return { apps: await db.rows<App>(sql`SELECT ${MANAGED} FROM apps a WHERE a.workspace_id = ${actor.workspaceId} ORDER BY lower(a.name), a.id`) };
  });

  // Whoever installs an app sees what it may do and where, and confirms it with this request.
  route.workspace('POST', '/apps', { body: AppInput, response: AppKeys, status: 201 }, async ({ db, actor, body }) => {
    await room(db, actor);
    check(body);
    const [id, token, secret] = [uuidv7(), newToken(), newToken()];
    const writes = body.scopes.includes('write');
    await free(() => db.exec(sql`
      INSERT INTO apps (id, workspace_id, kind, name, scopes, command, hint, url, token_digest, secret, created_by)
      VALUES (${id}, ${actor.workspaceId}, 'app', ${body.name}, ${[...new Set(body.scopes)]}, ${body.scopes.includes('command') ? body.command : null}, ${body.hint}, ${body.url},
        ${writes ? digest(token) : null}, ${body.url ? seal(id, secret) : null}, ${actor.userId})`));
    await letIn(db, actor, id, body.roomIds);
    await audit(db, actor, 'app.installed', 'app', id, { scopes: body.scopes.join(','), channels: body.roomIds.length });
    return { id, ...(writes ? { token } : {}), ...(body.url ? { secret } : {}) };
  });
  route.workspace('PUT', '/apps/:id', { params: byId, body: AppInput, response: AppKeys }, async ({ db, actor, params, body }) => {
    requireManager(actor);
    check(body);
    const before = await db.maybe<{ hasToken: boolean; hasSecret: boolean }>(sql`SELECT token_digest IS NOT NULL AS "hasToken", secret IS NOT NULL AS "hasSecret" FROM apps a WHERE ${own(actor, params.id)} AND a.kind = 'app' FOR UPDATE`);
    if (!before) throw new AppError('not_found');
    const [token, secret] = [body.scopes.includes('write') && !before.hasToken ? newToken() : null, body.url && !before.hasSecret ? newToken() : null];
    await free(() => db.exec(sql`
      UPDATE apps a SET name = ${body.name}, scopes = ${[...new Set(body.scopes)]}, command = ${body.scopes.includes('command') ? body.command : null}, hint = ${body.hint}, url = ${body.url},
        token_digest = ${!body.scopes.includes('write') ? null : token ? digest(token) : sql`token_digest`}, secret = ${secret ? seal(params.id, secret) : sql`secret`} WHERE ${own(actor, params.id)}`));
    await letIn(db, actor, params.id, body.roomIds);
    await audit(db, actor, 'app.changed', 'app', params.id, { scopes: body.scopes.join(','), channels: body.roomIds.length });
    return { id: params.id, ...(token ? { token } : {}), ...(secret ? { secret } : {}) };
  });
  route.workspace('POST', '/workflows', { body: WorkflowInput, response: AppKeys, status: 201 }, async ({ db, actor, body }) => {
    await room(db, actor);
    const id = uuidv7();
    await db.exec(sql`INSERT INTO apps (id, workspace_id, kind, name, trigger, steps, created_by) VALUES (${id}, ${actor.workspaceId}, 'workflow', ${body.name}, ${JSON.stringify(body.trigger)}, ${JSON.stringify(body.steps)}, ${actor.userId})`);
    await letIn(db, actor, id, body.roomIds);
    await audit(db, actor, 'app.installed', 'app', id, { workflow: true, channels: body.roomIds.length });
    return { id };
  });
  route.workspace('PUT', '/workflows/:id', { params: byId, body: WorkflowInput, response: AppKeys }, async ({ db, actor, params, body }) => {
    requireManager(actor);
    if (!(await db.exec(sql`UPDATE apps a SET name = ${body.name}, trigger = ${JSON.stringify(body.trigger)}, steps = ${JSON.stringify(body.steps)} WHERE ${own(actor, params.id)} AND a.kind = 'workflow'`))) throw new AppError('not_found');
    await letIn(db, actor, params.id, body.roomIds);
    await audit(db, actor, 'app.changed', 'app', params.id, { workflow: true, channels: body.roomIds.length });
    return { id: params.id };
  });
  route.workspace('PATCH', '/apps/:id', { params: byId, body: AppChange, response: Ok }, async ({ db, actor, params, body }) => {
    requireManager(actor);
    if (!(await db.exec(sql`UPDATE apps a SET state = ${body.state}, failures = 0 WHERE ${own(actor, params.id)}`))) throw new AppError('not_found');
    await audit(db, actor, body.state === 'on' ? 'app.started' : 'app.stopped', 'app', params.id);
    return OK;
  });
  route.workspace('DELETE', '/apps/:id', { params: byId, response: Ok }, async ({ db, actor, params }) => {
    requireManager(actor);
    if (!(await db.exec(sql`DELETE FROM apps a WHERE ${own(actor, params.id)}`))) throw new AppError('not_found');
    await audit(db, actor, 'app.removed', 'app', params.id);
    return OK;
  });
  route.workspace('POST', '/apps/:id/rotate', { params: byId, body: RotateInput, response: AppKeys }, async ({ db, actor, params, body }) => {
    requireManager(actor);
    const fresh = newToken();
    // A token stops at once: whoever has it can write. A secret overlaps for a day, so that nothing gets lost meanwhile.
    const changed = await db.exec(
      body.what === 'token'
        ? sql`UPDATE apps a SET token_digest = ${digest(fresh)} WHERE ${own(actor, params.id)} AND a.token_digest IS NOT NULL`
        : sql`UPDATE apps a SET old_secret = secret, old_until = now() + interval '24 hours', secret = ${seal(params.id, fresh)} WHERE ${own(actor, params.id)} AND a.secret IS NOT NULL`,
    );
    if (!changed) throw new AppError('not_found');
    await audit(db, actor, 'app.key_replaced', 'app', params.id, { what: body.what });
    return { id: params.id, [body.what]: fresh };
  });
  route.workspace('POST', '/apps/:id/test', { params: byId, response: Ok, before: (me) => limiter.take(`app-test:${me.userId}`, 10, 60_000) }, async ({ db, actor, params }) => {
    requireManager(actor);
    if (!(await db.maybe(sql`SELECT 1 FROM apps a WHERE ${own(actor, params.id)} AND a.url IS NOT NULL`))) throw new AppError('not_found');
    const id = uuidv7();
    await db.exec(sql`INSERT INTO app_deliveries (id, workspace_id, app_id, event, user_id) VALUES (${id}, ${actor.workspaceId}, ${params.id}, 'test', ${actor.userId})`);
    await enqueue(db, sealer, { queue: 'notify', kind: 'app.deliver', dedupeKey: `app:${id}`, workspaceId: actor.workspaceId, data: { id } });
    return OK;
  });
  route.workspace('GET', '/apps/:id/deliveries', { params: byId, response: AppDeliveries }, async ({ db, actor, params }) => {
    requireManager(actor);
    return {
      deliveries: await db.rows<AppDelivery>(sql`
        SELECT id, event, state, attempts, status, problem, created_at AS "createdAt" FROM app_deliveries WHERE workspace_id = ${actor.workspaceId} AND app_id = ${params.id} ORDER BY created_at DESC, id DESC LIMIT 50`),
    };
  });

  route.workspace('GET', '/rooms/:id/apps', { params: byId, response: RoomApps }, async ({ db, params }) => ({ apps: await db.rows<RoomApp>(sql`SELECT * FROM authz.room_apps(${params.id})`) }));
  route.workspace('POST', '/rooms/:id/commands', { params: byId, body: CommandInput, response: CommandResult, status: 202, before: (me) => limiter.take(`commands:${me.userId}`, 20, 60_000) }, async ({ db, actor, params, body }) => {
    const id = uuidv7();
    const { app } = await db.one<{ app: string }>(sql`SELECT authz.call_command(${params.id}, ${body.command}, ${id}) AS app`);
    await enqueue(db, sealer, { queue: 'notify', kind: 'app.deliver', dedupeKey: `app:${id}`, workspaceId: actor.workspaceId, data: { id }, secret: body.text });
    return { app };
  });

  // The door for apps. No cookie counts here, only the token, which travels in a header and never in an address.
  route.open('POST', '/api/v1/hooks/messages', { body: HookInput, response: HookResult, status: 201, fromApps: true }, async ({ request, body }) => {
    limiter.take(`hooks-address:${request.ip}`, 300, 60_000);
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1];
    if (!token) throw new AppError('unauthenticated');
    limiter.take(`hooks:${digest(token).toString('hex')}`, 60, 60_000);
    const answer = await withoutTenant(pool, (db) => db.one<{ message_id: string | null; problem: 'unauthenticated' | 'forbidden' | 'not_found' | null }>(sql`
      SELECT message_id, problem FROM authz.hook_post(${digest(token)}, ${body.room ?? null}, ${body.text}, ${body.key ? keyOf(token, body.key) : uuidv7()})`));
    if (!answer.message_id) throw new AppError(answer.problem ?? 'not_found');
    return { messageId: answer.message_id };
  });
}
