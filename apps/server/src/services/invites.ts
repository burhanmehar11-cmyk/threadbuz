import type { Invite, InviteInput, InvitePeek, InviteResult } from '@threadbuz/contracts';
import { LIMITS } from '@threadbuz/contracts';
import { sql, uuidv7, withoutTenant, withUser, type Db } from '@threadbuz/db';
import type pg from 'pg';
import type { z } from 'zod';
import type { Config } from '../config.ts';
import { requireManager, type Actor } from '../http/route.ts';
import { audit } from '../lib/audit.ts';
import { digest, newToken, type Sealer } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { enqueue } from '../lib/outbox.ts';

/** After the `#`, so the token never reaches a server log, a proxy or a referrer. */
export const joinLink = (config: Config, token: string) => `${config.APP_ORIGIN}/join#${token}`;

export async function listInvites(db: Db, actor: Actor): Promise<Invite[]> {
  requireManager(actor);
  return db.rows(sql`
    SELECT i.id, i.email, i.role, CASE WHEN i.expires_at <= now() THEN 'expired' ELSE 'open' END AS state, i.expires_at AS "expiresAt", i.created_at AS "createdAt",
      coalesce(m.display_name, '') AS "inviterName", i.guest_of AS company
    FROM invites i LEFT JOIN memberships m ON m.workspace_id = i.workspace_id AND m.user_id = i.inviter_id
    WHERE i.workspace_id = ${actor.workspaceId} AND i.consumed_at IS NULL AND i.revoked_at IS NULL ORDER BY i.created_at DESC, i.id`);
}

type Guest = NonNullable<z.output<typeof InviteInput>['guest']>;

async function issue(db: Db, actor: Actor, { config, sealer }: { config: Config; sealer: Sealer }, email: string, role: 'admin' | 'member', guest?: Guest): Promise<InviteResult['results'][number]> {
  const token = newToken();
  const id = uuidv7();
  // A new invitation replaces the previous one, so at most one link per address works.
  await db.exec(sql`
    UPDATE invites SET revoked_at = now() WHERE workspace_id = ${actor.workspaceId} AND email = ${email} AND consumed_at IS NULL AND revoked_at IS NULL`);
  await db.exec(sql`
    INSERT INTO invites (id, workspace_id, email, role, token_digest, inviter_id, guest_of, guest_until, guest_rooms, expires_at)
    VALUES (${id}, ${actor.workspaceId}, ${email}, ${role}, ${digest(token)}, ${actor.userId}, ${guest?.company ?? null}, ${guest?.until ?? null}, ${guest?.roomIds ?? []}::uuid[], now() + make_interval(days => ${LIMITS.inviteDays}))`);
  await audit(db, actor, 'invite.created', 'invite', id, { role, ...(guest ? { company: guest.company } : {}) });
  if (config.MAIL_DRIVER === 'none') return { email, outcome: 'link', link: joinLink(config, token) };
  await enqueue(db, sealer, { queue: 'auth', kind: 'invite.member', dedupeKey: `invite:${id}`, workspaceId: actor.workspaceId, data: { inviteId: id }, secret: token });
  return { email, outcome: 'sent' };
}

export async function createInvites(db: Db, actor: Actor, deps: { config: Config; sealer: Sealer }, input: z.output<typeof InviteInput>): Promise<InviteResult> {
  requireManager(actor);
  // Admins look after regular staff. Admin seats are the owner's decision.
  if (input.role === 'admin' && actor.role !== 'owner') throw new AppError('forbidden');
  const { status } = await db.one<{ status: string }>(sql`SELECT status FROM workspaces WHERE id = ${actor.workspaceId}`);
  if (status !== 'active') throw new AppError('workspace_read_only');
  if (input.guest) {
    if (input.guest.until && Date.parse(input.guest.until) <= Date.now()) throw new AppError('validation_failed', { fields: { 'guest.until': 'Choose a day that is still to come.' } });
    // Only channels the inviter knows. For them nothing else exists.
    const { count } = await db.one<{ count: number }>(sql`
      SELECT count(*)::int AS count FROM rooms WHERE workspace_id = ${actor.workspaceId} AND id = ANY (${input.guest.roomIds}::uuid[]) AND kind <> 'dm' AND archived_at IS NULL`);
    if (count !== new Set(input.guest.roomIds).size) throw new AppError('not_found');
  }
  const results: InviteResult['results'] = [];
  // Sorted, so two requests with overlapping addresses take their locks in the same order.
  for (const email of [...new Set(input.emails)].sort()) {
    const member = await db.maybe(sql`
      SELECT 1 FROM memberships m JOIN auth."user" u ON u.id = m.user_id
      WHERE m.workspace_id = ${actor.workspaceId} AND m.status = 'active' AND lower(u.email) = ${email}`);
    results.push(member ? { email, outcome: 'already_member' } : await issue(db, actor, deps, email, input.role, input.guest));
  }
  return { results };
}

export async function resendInvite(db: Db, actor: Actor, deps: { config: Config; sealer: Sealer }, id: string): Promise<InviteResult> {
  requireManager(actor);
  const invite = await db.maybe<{ email: string; role: 'admin' | 'member' } & ({ company: null } | Guest)>(sql`
    SELECT email, role, guest_of AS company, guest_until AS until, guest_rooms AS "roomIds" FROM invites WHERE workspace_id = ${actor.workspaceId} AND id = ${id} AND consumed_at IS NULL AND revoked_at IS NULL FOR UPDATE`);
  if (!invite) throw new AppError('not_found');
  if (invite.role === 'admin' && actor.role !== 'owner') throw new AppError('forbidden');
  return { results: [await issue(db, actor, deps, invite.email, invite.role, invite.company === null ? undefined : invite)] };
}

export async function revokeInvite(db: Db, actor: Actor, id: string): Promise<void> {
  requireManager(actor);
  const changed = await db.exec(sql`
    UPDATE invites SET revoked_at = now() WHERE workspace_id = ${actor.workspaceId} AND id = ${id} AND consumed_at IS NULL AND revoked_at IS NULL`);
  if (!changed) throw new AppError('not_found');
  await audit(db, actor, 'invite.revoked', 'invite', id);
}

/** What the holder of a link may learn before signing in. */
export async function peekInvite(pool: pg.Pool, token: string): Promise<InvitePeek> {
  return withoutTenant(pool, async (db) => {
    const invite = await db.maybe<Omit<InvitePeek, 'hasAccount'>>(sql`
      SELECT kind, state, workspace_name AS "workspaceName", role, email,
        CASE WHEN guest_of IS NOT NULL AND state = 'open' THEN json_build_object('company', guest_of, 'rooms', guest_rooms, 'until', to_char(guest_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) END AS guest FROM authz.peek_invite(${digest(token)})`);
    if (!invite) throw new AppError('invite_invalid');
    const account = await db.maybe(sql`SELECT 1 FROM auth."user" WHERE email = ${invite.email}`);
    return { ...invite, hasAccount: account !== null };
  });
}

export const acceptInvite = async (pool: pg.Pool, userId: string, token: string, displayName: string): Promise<{ workspaceId: string }> =>
  withUser(pool, userId, (db) => db.one<{ workspaceId: string }>(sql`SELECT authz.accept_invite(${digest(token)}, ${displayName}) AS "workspaceId"`));
