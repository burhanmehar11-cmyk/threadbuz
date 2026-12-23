import { OK, Ok, OperatorAction, OperatorHistory, OperatorOverview, OperatorState, OperatorWorkspaces, UnlockInput } from '@threadbuz/contracts';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { z } from 'zod';
import type { Bridge } from '../auth/bridge.ts';
import type { Identity } from '../auth/session.ts';
import { REPO_ROOT, type Config } from '../config.ts';
import type { Router } from '../http/route.ts';
import { AppError } from '../lib/errors.ts';
import { takeShared } from '../lib/limits.ts';

/** One browser may act this long after a code from the authenticator app. */
const UNLOCK_MINUTES = 30;

/**
 * The page of whoever runs this server. For everyone else it doesn't exist. Its database login can call a handful of
 * functions and read no table, so nothing here could show a conversation, not even by mistake.
 */
export function operatorRoutes(route: Router, { config, pool, opsPool, bridge }: { config: Config; pool: pg.Pool; opsPool: pg.Pool; bridge: Bridge }): void {
  const mayBe = (me: Identity) => {
    if (!config.OWNER_EMAIL || me.email.toLowerCase() !== config.OWNER_EMAIL) throw new AppError('not_found');
  };
  const query = <T extends object>(text: string, values: unknown[] = []) => opsPool.query<T>(text, values).then(({ rows }) => rows);
  const unlocked = async (me: Identity) => (await query<{ ok: boolean }>('SELECT authz.ops_unlocked($1, $2) AS ok', [me.sessionId, me.userId]))[0]!.ok;
  const require = async (me: Identity) => {
    mayBe(me);
    if (!me.mfaEnabled || !(await unlocked(me))) throw new AppError('mfa_required');
  };

  route.user('GET', '/api/v1/operator', { response: OperatorState }, async ({ me }) => {
    mayBe(me);
    // A page only needs to know whether to ask for a code. When it runs out is told when it is entered.
    return { twoStep: me.mfaEnabled, until: me.mfaEnabled && (await unlocked(me)) ? new Date(Date.now() + 60_000).toISOString() : null };
  });
  route.user('POST', '/api/v1/operator/unlock', { body: UnlockInput, response: OperatorState }, async ({ request, reply, me, body }) => {
    mayBe(me);
    if (!me.mfaEnabled) throw new AppError('mfa_required');
    await takeShared(pool, `operator:${me.userId}`, 10, 900);
    await bridge.call(request, reply, 'POST', '/two-factor/verify-totp', { body: { code: body.code.replace(/\s/g, '') } });
    const [row] = await query<{ until: Date }>('SELECT authz.ops_unlock($1, $2, $3) AS until', [me.sessionId, me.userId, UNLOCK_MINUTES]);
    return { twoStep: true, until: row!.until.toISOString() };
  });
  route.user('GET', '/api/v1/operator/overview', { response: OperatorOverview }, async ({ me }) => {
    await require(me);
    const [row] = await query<{ now: Omit<OperatorOverview, 'mailLimit' | 'backupAt'> }>('SELECT authz.ops_overview() AS now');
    const latest = await readFile(path.join(path.resolve(REPO_ROOT, process.env.BACKUP_ROOT || 'var/backups'), 'latest.json'), 'utf8').then((text) => JSON.parse(text) as { finishedAt: string }, () => null);
    return { ...row!.now, mailLimit: config.MAIL_DAILY_LIMIT, backupAt: latest?.finishedAt ?? null };
  });
  route.user('GET', '/api/v1/operator/workspaces', { query: z.object({ q: z.string().trim().max(80).default(''), after: z.string().max(60).optional() }), response: OperatorWorkspaces }, async ({ me, query: { q, after } }) => {
    await require(me);
    const rows = await query<{ slug: string }>('SELECT * FROM authz.ops_workspaces($1, $2)', [q, after ?? null]);
    const items = rows.slice(0, 50).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, (value as unknown) instanceof Date ? (value as unknown as Date).toISOString() : BIG.has(key) ? Number(value) : value]))) as OperatorWorkspaces['items'];
    return { items, next: rows.length > 50 ? items.at(-1)!.slug : null };
  });
  route.user('GET', '/api/v1/operator/history', { response: OperatorHistory }, async ({ me }) => {
    await require(me);
    const rows = await query<{ id: string; at: Date; action: string; workspace: string | null; reason: string | null }>('SELECT id, at, action, workspace, reason FROM authz.ops_history()');
    return { items: rows.map((row) => ({ ...row, at: row.at.toISOString() })) };
  });
  route.user('POST', '/api/v1/operator/actions', { body: OperatorAction, response: Ok }, async ({ me, body }) => {
    await require(me);
    await query('SELECT authz.ops_act($1, $2, $3, $4, $5, $6)', [me.userId, 'workspaceId' in body ? body.workspaceId : null, body.action, 'tier' in body ? body.tier : null, 'until' in body ? body.until : null, body.reason]);
    return OK;
  });
}
/** Counts arrive as text, because they could be larger than a JavaScript number. */
const BIG = new Set(['seats', 'storageBytes', 'messages']);
