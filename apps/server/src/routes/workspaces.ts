import {
  AcceptInviteInput,
  AcceptInviteResult,
  AvatarInput, CompanyInput,
  Bootstrap,
  CreateWorkspaceInput,
  CreateWorkspaceResult,
  Id,
  Invite,
  InviteInput,
  InvitePeek,
  InviteResult,
  InviteToken,
  ManagedMember,
  OK,
  Ok,
  UpdateMemberInput,
  UpdateProfileInput,
  UpdateWorkspaceInput,
} from '@threadbuz/contracts';
import type pg from 'pg';
import { z } from 'zod';
import type { Identity } from '../auth/session.ts';
import type { Config } from '../config.ts';
import { facePicture } from '../files/pictures.ts';
import { Bytes, SENT, type Router } from '../http/route.ts';
import type { Sealer } from '../lib/crypto.ts';
import { takeShared, type Limiter } from '../lib/limits.ts';
import { reportOutcome } from '../lib/outcomes.ts';
import { acceptInvite, createInvites, listInvites, peekInvite, resendInvite, revokeInvite } from '../services/invites.ts';
import { bootstrap, changeMember, disconnectCompany, createWorkspace, managedMembers, readAvatar, setAvatar, updateProfile, updateWorkspace } from '../services/workspaces.ts';

export function workspaceRoutes(route: Router, { config, pool, sealer, limiter }: { config: Config; pool: pg.Pool; sealer: Sealer; limiter: Limiter }): void {
  const byId = z.object({ id: Id });
  const deps = { config, sealer };

  route.user('POST', '/api/v1/workspaces', { body: CreateWorkspaceInput, response: CreateWorkspaceResult, status: 201 }, async ({ request, me, body }) => {
    await takeShared(pool, `workspace:${me.userId}`, 10, 86_400);
    const created = await createWorkspace(pool, me.userId, body, config.mayCreateWorkspace(me.email));
    reportOutcome(request.log, { name: 'workspace_created' });
    return created;
  });

  // Invitation tokens travel in the body, never in an address.
  route.open('POST', '/api/v1/invites/peek', { body: z.object({ token: InviteToken }), response: InvitePeek }, async ({ request, body }) => {
    limiter.take(`peek:${request.ip}`, 2 * config.AUTH_ATTEMPTS_PER_MINUTE, 60_000);
    return peekInvite(pool, body.token);
  });
  route.user('POST', '/api/v1/invites/accept', { body: AcceptInviteInput, response: AcceptInviteResult }, async ({ me, body }) => {
    limiter.take(`accept:${me.userId}`, 20, 60_000);
    return acceptInvite(pool, me.userId, body.token, body.displayName);
  });

  route.workspace('GET', '/bootstrap', { response: Bootstrap, tx: 'snapshot' }, ({ db, actor }) => bootstrap(db, actor, config));
  route.workspace('PATCH', '', { body: UpdateWorkspaceInput, response: Ok }, async ({ db, actor, body }) => {
    await updateWorkspace(db, actor, body);
    return OK;
  });
  route.workspace('PATCH', '/me', { body: UpdateProfileInput, response: Ok }, async ({ db, actor, body }) => {
    await updateProfile(db, actor, body);
    return OK;
  });

  const mayChange = (me: Identity) => limiter.take(`profile:${me.userId}`, 30, 60_000);
  route.workspace('PUT', '/me/avatar', { body: AvatarInput, response: Ok, before: mayChange }, async ({ db, actor, body }) => {
    await setAvatar(db, actor, await facePicture(Buffer.from(body.image, 'base64')));
    return OK;
  });
  route.workspace('DELETE', '/me/avatar', { response: Ok, before: mayChange }, async ({ db, actor }) => {
    await setAvatar(db, actor, null);
    return OK;
  });
  route.transfer('GET', '/members/:id/avatar', { params: byId, query: z.object({ v: z.string().max(40).optional() }), response: Bytes }, async ({ reply, params, within }) => {
    const body = await within('read', (db, actor) => readAvatar(db, actor, params.id));
    reply.headers({ 'content-type': 'image/webp', 'cache-control': 'private, max-age=86400', 'content-security-policy': "default-src 'none'; sandbox" }).send(body);
    return SENT;
  });

  route.workspace('GET', '/members', { response: z.object({ members: z.array(ManagedMember) }) }, async ({ db, actor }) => ({ members: await managedMembers(db, actor) }));
  route.workspace('PATCH', '/members/:id', { params: byId, body: UpdateMemberInput, response: Ok }, async ({ db, actor, params, body }) => {
    await changeMember(db, actor, params.id, body);
    return OK;
  });
  route.workspace('DELETE', '/members/:id', { params: byId, response: Ok }, async ({ db, actor, params }) => {
    await changeMember(db, actor, params.id, { status: 'removed' });
    return OK;
  });

  route.workspace('POST', '/companies/disconnect', { body: CompanyInput, response: z.object({ count: z.number().int() }) }, async ({ db, actor, body }) => ({ count: await disconnectCompany(db, actor, body.company) }));

  // Invitations are mail sent in someone's name, so a workspace gets a daily allowance.
  const inviteLimit = (_me: unknown, workspaceId: string) => takeShared(pool, `invites:${workspaceId}`, 60, 86_400);
  route.workspace('GET', '/invites', { response: z.object({ invites: z.array(Invite) }) }, async ({ db, actor }) => ({ invites: await listInvites(db, actor) }));
  route.workspace('POST', '/invites', { body: InviteInput, response: InviteResult, before: inviteLimit }, ({ db, actor, body }) => createInvites(db, actor, deps, body));
  route.workspace('POST', '/invites/:id/resend', { params: byId, response: InviteResult, before: inviteLimit }, ({ db, actor, params }) => resendInvite(db, actor, deps, params.id));
  route.workspace('DELETE', '/invites/:id', { params: byId, response: Ok }, async ({ db, actor, params }) => {
    await revokeInvite(db, actor, params.id);
    return OK;
  });
}
