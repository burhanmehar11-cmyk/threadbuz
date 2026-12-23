import { AccessRules, AuditReport, AuditReportQuery, OK, Ok, PushInput, PushState, SignOnChange, SignOnInput, SignOnStart, StartSignOn } from '@threadbuz/contracts';
import { sql, uuidv7, withTenant, withUser } from '@threadbuz/db';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { authorizeUrl, discover, redeem } from '../auth/company.ts';
import type { Sessions } from '../auth/session.ts';
import type { Config } from '../config.ts';
import { requireManager, type Actor, type Router } from '../http/route.ts';
import { audit } from '../lib/audit.ts';
import { digest, newToken, type Sealer } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import type { Limiter } from '../lib/limits.ts';
import { badAddress } from '../lib/outgoing.ts';
import { pushKeys } from '../lib/push.ts';

const RETURN_PATH = '/api/auth/callback/company';
const REPORT_ROWS = 20_000;
/** Where anybody gets an address, it says nothing about a company. */
const MAILBOXES = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|gmx|web|mail|proton|protonmail|pm|zoho|yandex|fastmail|tutanota|hey)\.[a-z.]+$/;
const requireOwner = (actor: Actor) => {
  requireManager(actor);
  if (actor.role !== 'owner') throw new AppError('forbidden');
};

export function accessRoutes(route: Router, { app, pool, config, limiter, sealer, sessions }: { app: FastifyInstance; pool: pg.Pool; config: Config; limiter: Limiter; sealer: Sealer; sessions: Sessions }): void {
  const redirect = `${config.APP_ORIGIN}${RETURN_PATH}`;
  const context = (workspaceId: string) => `sign-on:${workspaceId}`;

  /* Notifications on this device */
  const key = config.ENABLE_WEB_PUSH ? pushKeys(config.OUTBOX_SECRET).publicKey : null;
  route.user('GET', '/api/v1/push', { response: PushState }, async ({ me }) => ({
    key,
    on: Boolean(key && (await withUser(pool, me.userId, (db) => db.maybe(sql`SELECT 1 FROM push_devices WHERE session_id = ${me.sessionId}`), { readOnly: true }))),
  }));
  route.user('PUT', '/api/v1/push', { body: PushInput, response: Ok }, async ({ me, body }) => {
    limiter.take(`push:${me.userId}`, 30, 60_000);
    if (!key || badAddress(body.endpoint, config.HOOKS_ALLOW_LOCAL)) throw new AppError('not_found');
    await withUser(pool, me.userId, (db) => db.exec(sql`
      SELECT authz.add_device(${uuidv7()}, ${me.sessionId}, ${body.endpoint}, ${Buffer.from(body.p256dh, 'base64url')}, ${Buffer.from(body.auth, 'base64url')}, ${body.names}, ${body.quiet?.from ?? null}::time, ${body.quiet?.to ?? null}::time, ${body.quietDays}::integer[], ${body.zone})`));
    return OK;
  });
  route.user('DELETE', '/api/v1/push', { response: Ok }, async ({ me }) => {
    await withUser(pool, me.userId, (db) => db.exec(sql`DELETE FROM push_devices WHERE session_id = ${me.sessionId}`));
    return OK;
  });

  /* Rules of the workspace */
  route.workspace('GET', '/access', { response: AccessRules }, async ({ db, actor, me }) => {
    requireManager(actor);
    const rules = await db.one<{ requireTwoStep: boolean; exportsByOwners: boolean }>(sql`SELECT require_two_step AS "requireTwoStep", exports_by_owners AS "exportsByOwners" FROM workspaces WHERE id = ${actor.workspaceId}`);
    const signOn = actor.role === 'owner'
      ? await db.maybe<NonNullable<AccessRules['signOn']>>(sql`SELECT issuer, client_id AS "clientId", required, provision, domain, hours, authz.passed_company(${me.sessionId}) AS passed FROM company_sign_on WHERE workspace_id = ${actor.workspaceId}`)
      : null;
    return { ...rules, redirect, signOn: signOn ?? null };
  });
  route.workspace('PATCH', '/access', { body: z.object({ requireTwoStep: z.boolean().optional(), exportsByOwners: z.boolean().optional() }), response: Ok }, async ({ db, actor, body, me }) => {
    requireOwner(actor);
    // Whoever asks it of everybody goes first. Otherwise they would lock themselves out with this very request.
    if (body.requireTwoStep && !me.mfaEnabled && (await db.one<{ own: boolean }>(sql`SELECT authz.has_password() AS own`)).own) throw new AppError('conflict', { message: 'Switch on two-step sign-in for yourself first.' });
    await db.exec(sql`UPDATE workspaces SET require_two_step = coalesce(${body.requireTwoStep ?? null}, require_two_step), exports_by_owners = coalesce(${body.exportsByOwners ?? null}, exports_by_owners) WHERE id = ${actor.workspaceId}`);
    await audit(db, actor, 'access.changed', 'workspace', actor.workspaceId, body as Record<string, boolean>);
    await db.exec(sql`SELECT authz.notify_workspace(${actor.workspaceId}, 'workspace')`);
    return OK;
  });
  // New settings start from nothing: every proof and every link to a person came from the service before.
  route.workspace('PUT', '/access/sign-on', { body: SignOnInput, response: Ok, before: (me) => limiter.take(`sign-on:${me.userId}`, 10, 60_000) }, async ({ db, actor, body }) => {
    requireOwner(actor);
    const wrong = badAddress(body.issuer, config.HOOKS_ALLOW_LOCAL);
    if (wrong) throw new AppError('validation_failed', { fields: { issuer: wrong } });
    await db.exec(sql`DELETE FROM company_sign_on WHERE workspace_id = ${actor.workspaceId}`);
    await db.exec(sql`INSERT INTO company_sign_on (workspace_id, issuer, client_id, secret) VALUES (${actor.workspaceId}, ${body.issuer}, ${body.clientId}, ${sealer.seal(body.secret, context(actor.workspaceId))})`);
    await audit(db, actor, 'access.sign_on', 'workspace', actor.workspaceId, { issuer: new URL(body.issuer).hostname });
    return OK;
  });
  route.workspace('PATCH', '/access/sign-on', { body: SignOnChange, response: Ok }, async ({ db, actor, body, me }) => {
    requireOwner(actor);
    if (body.required && !(await db.one<{ passed: boolean }>(sql`SELECT authz.passed_company(${me.sessionId}) AS passed`)).passed) throw new AppError('conflict', { message: 'Sign in with your company once yourself first. Then you know that it works.' });
    const domain = me.email.toLowerCase().split('@')[1]!;
    if (body.provision && MAILBOXES.test(domain)) throw new AppError('conflict', { message: `Everybody can have an address at ${domain}. Use an account with an address of your company.` });
    if (!(await db.exec(sql`UPDATE company_sign_on SET domain = CASE WHEN ${body.provision ?? null}::boolean THEN ${domain} ELSE domain END, required = coalesce(${body.required ?? null}, required), provision = coalesce(${body.provision ?? null}, provision), hours = coalesce(${body.hours ?? null}, hours), updated_at = now() WHERE workspace_id = ${actor.workspaceId}`))) throw new AppError('not_found');
    await audit(db, actor, 'access.changed', 'workspace', actor.workspaceId, body as Record<string, boolean | number>);
    await db.exec(sql`SELECT authz.notify_workspace(${actor.workspaceId}, 'workspace')`);
    return OK;
  });
  route.workspace('DELETE', '/access/sign-on', { response: Ok }, async ({ db, actor }) => {
    requireOwner(actor);
    await db.exec(sql`DELETE FROM company_sign_on WHERE workspace_id = ${actor.workspaceId}`);
    await audit(db, actor, 'access.sign_on_removed', 'workspace', actor.workspaceId);
    return OK;
  });
  route.workspace('GET', '/audit/report', { query: AuditReportQuery, response: AuditReport }, async ({ db, actor, query }) => {
    requireManager(actor);
    // The same knowledge as in the list on the page: what happened in a conversation they can't read has no name here.
    const rows = await db.rows<AuditReport['rows'][number]>(sql`
      SELECT a.created_at AS at, CASE a.actor_kind WHEN 'staff' THEN coalesce(p.display_name, 'Somebody') WHEN 'reviewer' THEN 'A client' WHEN 'operator' THEN 'Operator' ELSE 'ThreadBuz' END AS who, a.action, a.resource_type AS what,
        CASE WHEN a.resource_type IN ('member', 'user') THEN coalesce((SELECT q.display_name FROM memberships q WHERE q.workspace_id = a.workspace_id AND q.user_id::text = a.resource_id), '') ELSE '' END AS whom
      FROM audit_events a LEFT JOIN memberships p ON p.workspace_id = a.workspace_id AND p.user_id = a.actor_id
      WHERE a.workspace_id = ${actor.workspaceId} AND a.created_at >= ${query.from}::date AND a.created_at < ${query.to}::date + 1 ORDER BY a.created_at, a.id LIMIT ${REPORT_ROWS + 1}`);
    return { rows: rows.slice(0, REPORT_ROWS), complete: rows.length <= REPORT_ROWS };
  });

  /* Signing in with the company */
  route.user('POST', '/api/v1/company-sign-in', { body: StartSignOn, response: SignOnStart }, async ({ me, body }) => {
    limiter.take(`company:${me.userId}`, 20, 60_000);
    const [state, nonce, verifier] = [newToken(), newToken(), newToken()];
    const found = await withUser(pool, me.userId, (db) => db.one<{ issuer: string; client_id: string }>(sql`SELECT * FROM authz.begin_company(${body.workspaceId}, ${me.sessionId}, ${digest(state)}, ${nonce}, ${verifier})`));
    try {
      return { url: authorizeUrl(await discover(found.issuer, config.HOOKS_ALLOW_LOCAL), { clientId: found.client_id, redirect, state, nonce, verifier, email: me.email }) };
    } catch (error) {
      app.log.warn({ failure: (error as Error).message.slice(0, 60) }, 'a company sign-in service did not answer as expected');
      throw new AppError('unavailable', { message: 'Your company’s sign-in doesn’t answer. Try again later, or ask a workspace owner.' });
    }
  });
  // The service sends people here. It is no request of our pages, so it proves itself by `state` and the session.
  app.get(RETURN_PATH, async (request, reply) => {
    const { code, state } = request.query as { code?: unknown; state?: unknown };
    const me = await sessions.find(request.headers);
    const back = (workspaceId: string | null, problem?: string) => reply.redirect(workspaceId ? `/w/${workspaceId}${problem ? `?company=${problem}` : ''}` : '/open', 302);
    if (!me?.emailVerified || typeof state !== 'string') return back(null);
    limiter.take(`company:${me.userId}`, 20, 60_000);
    const attempt = await withUser(pool, me.userId, (db) => db.maybe<{ workspace_id: string; nonce: string; verifier: string; issuer: string; client_id: string; secret: Buffer }>(sql`SELECT * FROM authz.end_attempt(${digest(state)}, ${me.sessionId})`));
    if (!attempt) return back(null);
    const { workspace_id: workspaceId } = attempt;
    if (typeof code !== 'string') return back(workspaceId, 'cancelled');
    try {
      const local = config.HOOKS_ALLOW_LOCAL;
      const person = await redeem(await discover(attempt.issuer, local), { code, clientId: attempt.client_id, secret: sealer.open(attempt.secret, context(workspaceId)), redirect, nonce: attempt.nonce, verifier: attempt.verifier }, local);
      const { problem } = await withTenant(pool, { workspaceId, userId: me.userId }, (db) => db.one<{ problem: string | null }>(sql`SELECT authz.give_pass(${workspaceId}, ${me.sessionId}, ${person.subject}, ${person.email}, ${person.name}) AS problem`));
      return back(workspaceId, problem ?? undefined);
    } catch (error) {
      // Kinds only. A message can hold an address or a part of a token.
      app.log.warn({ failure: ((error as { code?: string }).code ?? (error as Error).message).slice(0, 60) }, 'a company sign-in failed');
      return back(workspaceId, 'failed');
    }
  });
}
