import { randomBytes } from 'node:crypto';
import { normalizeRoomName, type Bootstrap, type CreateWorkspaceInput as CreateInput, type ManagedMember, type Member, type UpdateMemberInput, type UpdateProfileInput, type WorkspaceSummary } from '@threadbuz/contracts';
import { join, pgConstraint, sql, uuidv7, withUser, type Db } from '@threadbuz/db';
import type pg from 'pg';
import type { z } from 'zod';
import type { Config } from '../config.ts';
import { requireManager, type Actor } from '../http/route.ts';
import { audit } from '../lib/audit.ts';
import { digest } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { activityCount } from './inbox.ts';
import { reviewStatus } from './reviews.ts';
import { listRooms } from './rooms.ts';

export const listWorkspaces = (db: Db, userId: string): Promise<WorkspaceSummary[]> =>
  db.rows(sql`
    SELECT w.id, w.name, w.slug, w.status, m.role FROM workspaces w
    JOIN memberships m ON m.workspace_id = w.id AND m.user_id = ${userId} ORDER BY lower(w.name), w.id`);

const slugify = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '') || 'team';

/** Workspace, owner seat, plan and first channels in one transaction. */
export async function createWorkspace(pool: pg.Pool, userId: string, input: z.output<typeof CreateInput>, withoutInvite: boolean): Promise<{ workspaceId: string; roomId: string }> {
  const workspaceId = uuidv7();
  const generalId = uuidv7();
  const channel = normalizeRoomName(input.channelName ?? '');
  const slug = slugify(input.name);
  for (let attempt = 0; ; attempt++) {
    // A taken address gets a random ending. The person is not told, since that would reveal another team's name.
    const candidate = attempt === 0 ? slug : `${slug}-${randomBytes(3).toString('hex')}`;
    try {
      return await withUser(pool, userId, async (db) => {
        await db.exec(sql`
          SELECT authz.create_workspace(${workspaceId}, ${input.name}, ${candidate}, ${input.timezone}, ${input.displayName}, ${generalId}, 'general',
            ${input.inviteToken ? digest(input.inviteToken) : null}, ${withoutInvite})`);
        if (!channel || channel === 'general') return { workspaceId, roomId: generalId };
        await db.exec(sql`SELECT set_config('app.workspace_id', ${workspaceId}, true)`);
        const roomId = uuidv7();
        await db.exec(sql`SELECT authz.create_room(${roomId}, 'public', ${channel}, '', ${[]}::uuid[])`);
        return { workspaceId, roomId };
      });
    } catch (error) {
      if (attempt < 4 && pgConstraint(error) === 'workspaces_slug_key') continue;
      throw error;
    }
  }
}

const MEMBER = sql`
  m.user_id AS "userId", m.display_name AS "displayName", m.title, m.role, m.status, m.joined_at AS "joinedAt", m.time_zone AS "timeZone", m.guest_of AS company, m.guest_until AS "guestUntil",
  (SELECT '/api/v1/workspaces/' || a.workspace_id || '/members/' || a.user_id || '/avatar?v=' || a.version FROM avatars a WHERE a.workspace_id = m.workspace_id AND a.user_id = m.user_id) AS avatar,
  CASE WHEN m.status_until IS NULL OR m.status_until > now() THEN m.status_emoji END AS "statusEmoji",
  CASE WHEN m.status_until IS NULL OR m.status_until > now() THEN m.status_text END AS "statusText",
  CASE WHEN m.status_until > now() THEN m.status_until END AS "statusUntil"`;

/** Owners and admins always may, whatever their own switch says. */
const MAY_SHARE = sql`(m.can_share OR m.role IN ('owner', 'admin'))`;

/** Everything the shell needs, read at one point in time. */
export async function bootstrap(db: Db, actor: Actor, config: Config): Promise<Bootstrap> {
  const workspace = await db.one<Bootstrap['workspace']>(sql`
    SELECT id, name, slug, status, timezone, sharing_enabled AS "sharingEnabled", calls_enabled AS "callsEnabled", assist_enabled AS "assistEnabled", ${actor.role} AS role FROM workspaces WHERE id = ${actor.workspaceId}`);
  // People who left stay in the list, so their earlier messages keep a name.
  const members = await db.rows<Member & { canShare: boolean }>(sql`
    SELECT ${MEMBER}, ${MAY_SHARE} AS "canShare" FROM memberships m WHERE m.workspace_id = ${actor.workspaceId} ORDER BY lower(m.display_name), m.user_id`);
  const me = members.find((member) => member.userId === actor.userId);
  if (!me) throw new AppError('not_found');
  // Guests do not learn anything about the plan. Nothing in the app shows them this.
  const plan = me.company ? { tier: 'trial' as const, state: 'active' as const, until: null, graceUntil: null, ending: false } : await db.one<Bootstrap['plan']>(sql`
    SELECT tier, state, period_end AS until, grace_until AS "graceUntil", ends_at_period_end AS ending FROM entitlements WHERE workspace_id = ${actor.workspaceId}`);
  return { workspace, plan, me, members, rooms: await listRooms(db, actor), limits: { uploadBytes: config.MAX_UPLOAD_BYTES, callPeople: config.ENABLE_MEDIA_CALLS ? config.CALL_PEOPLE : 0, assist: config.ASSIST_DRIVER !== 'none' }, reviews: await reviewStatus(db, actor, config), activity: await activityCount(db, actor) };
}

export async function updateWorkspace(db: Db, actor: Actor, input: { name?: string | undefined; timezone?: string | undefined; sharingEnabled?: boolean | undefined; measuresShared?: boolean | undefined; callsEnabled?: boolean | undefined; assistEnabled?: boolean | undefined }): Promise<void> {
  requireManager(actor);
  if (input.measuresShared !== undefined && actor.role !== 'owner') throw new AppError('forbidden');
  const changed = await db.exec(sql`
    UPDATE workspaces SET name = coalesce(${input.name ?? null}, name), timezone = coalesce(${input.timezone ?? null}, timezone),
      sharing_enabled = coalesce(${input.sharingEnabled ?? null}, sharing_enabled), measures_shared = coalesce(${input.measuresShared ?? null}, measures_shared), calls_enabled = coalesce(${input.callsEnabled ?? null}, calls_enabled), assist_enabled = coalesce(${input.assistEnabled ?? null}, assist_enabled) WHERE id = ${actor.workspaceId}`);
  if (!changed) throw new AppError('forbidden');
  await audit(db, actor, 'workspace.updated', 'workspace', actor.workspaceId, { fields: Object.keys(input).filter((key) => input[key as keyof typeof input] !== undefined).join(','), ...(input.sharingEnabled === undefined ? {} : { sharingEnabled: input.sharingEnabled }) });
  await db.exec(sql`SELECT authz.notify_workspace(${actor.workspaceId}, 'workspace')`);
}

export const managedMembers = async (db: Db, actor: Actor): Promise<ManagedMember[]> => {
  requireManager(actor);
  return db.rows(sql`
    SELECT ${MEMBER}, ${MAY_SHARE} AS "canShare", u.email, coalesce(u."twoFactorEnabled", false) AS "mfaEnabled"
    FROM memberships m JOIN auth."user" u ON u.id = m.user_id
    WHERE m.workspace_id = ${actor.workspaceId} AND m.status <> 'removed'
    ORDER BY array_position(ARRAY['owner', 'admin', 'member'], m.role), lower(m.display_name)`);
};

export async function updateProfile(db: Db, actor: Actor, input: z.output<typeof UpdateProfileInput>): Promise<void> {
  const sets = [
    ...(input.displayName === undefined ? [] : [sql`display_name = ${input.displayName}`]),
    ...(input.title === undefined ? [] : [sql`title = ${input.title}`]),
    ...(input.timeZone === undefined ? [] : [sql`time_zone = ${input.timeZone}`]),
    ...(input.status === undefined ? [] : [sql`status_emoji = ${input.status?.emoji ?? null}`, sql`status_text = ${input.status?.text ?? null}`, sql`status_until = ${input.status?.until ?? null}`]),
  ];
  if (!sets.length) return;
  await db.exec(sql`UPDATE memberships SET ${join(sets)} WHERE workspace_id = ${actor.workspaceId} AND user_id = ${actor.userId}`);
  await db.exec(sql`SELECT authz.notify_workspace(${actor.workspaceId}, 'members')`);
}

export async function setAvatar(db: Db, actor: Actor, body: Buffer | null): Promise<void> {
  if (body) {
    const version = digest(body).toString('hex').slice(0, 16);
    await db.exec(sql`
      INSERT INTO avatars (workspace_id, user_id, version, body) VALUES (${actor.workspaceId}, ${actor.userId}, ${version}, ${body})
      ON CONFLICT (workspace_id, user_id) DO UPDATE SET version = excluded.version, body = excluded.body, updated_at = now()`);
  } else await db.exec(sql`DELETE FROM avatars WHERE workspace_id = ${actor.workspaceId} AND user_id = ${actor.userId}`);
  await db.exec(sql`SELECT authz.notify_workspace(${actor.workspaceId}, 'members')`);
}
export async function readAvatar(db: Db, actor: Actor, userId: string): Promise<Buffer> {
  const found = await db.maybe<{ body: string }>(sql`SELECT encode(body, 'base64') AS body FROM avatars WHERE workspace_id = ${actor.workspaceId} AND user_id = ${userId}`);
  if (!found) throw new AppError('not_found');
  return Buffer.from(found.body, 'base64');
}

export async function changeMember(db: Db, actor: Actor, target: string, input: UpdateMemberInput | { status: 'removed' }): Promise<void> {
  const role = 'role' in input ? (input.role ?? null) : null;
  if ('guestUntil' in input && input.guestUntil !== undefined) await db.exec(sql`SELECT authz.set_guest_end(${target}, ${input.guestUntil})`);
  if ('guestUntil' in input && role === null && !input.status && input.canShare === undefined) {
    await audit(db, actor, 'member.changed', 'member', target, { guestUntil: input.guestUntil ?? 'none' });
    return;
  }
  const canShare = 'canShare' in input ? (input.canShare ?? null) : null;
  await db.exec(sql`SELECT authz.change_member(${target}, ${role}, ${input.status ?? null}, ${canShare})`);
  // Someone who just removed themselves can no longer write to this workspace, not even its audit log.
  if (input.status === 'removed') {
    // Open invitations sent to that address would otherwise let the person straight back in.
    if (target !== actor.userId) {
      await db.exec(sql`
        UPDATE invites SET revoked_at = now() WHERE workspace_id = ${actor.workspaceId} AND consumed_at IS NULL AND revoked_at IS NULL
          AND email = (SELECT lower(email) FROM auth."user" WHERE id = ${target})`);
    }
  }
  await audit(db, actor, input.status === 'removed' ? 'member.removed' : 'member.changed', 'member', target, {
    ...(role ? { role } : {}),
    ...(input.status && input.status !== 'removed' ? { status: input.status } : {}),
    ...(canShare === null ? {} : { canShare }),
  });
}

/** Everybody of one other company, at once and everywhere. */
export async function disconnectCompany(db: Db, actor: Actor, company: string): Promise<number> {
  requireManager(actor);
  const { count } = await db.one<{ count: number }>(sql`SELECT authz.disconnect_company(${company}) AS count`);
  await audit(db, actor, 'company.disconnected', 'workspace', actor.workspaceId, { company, people: count });
  return count;
}
