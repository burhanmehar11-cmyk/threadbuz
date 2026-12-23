import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Bootstrap, Invite, InvitePeek, ManagedMember, Me } from '@threadbuz/contracts';
import { drain } from '@threadbuz/server';
import { createWorkspace, startServer, type Browser, type TestServer, type Workspace } from './support.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.close());

describe('creating a workspace', () => {
  it('sets up the owner, plan and channels together', async () => {
    const owner = await server.person('Rae');
    const made = await owner.post<{ workspaceId: string; roomId: string }>('/api/v1/workspaces', { name: '  Bright & Co  ', displayName: 'Rae Kim', timezone: 'Asia/Karachi', channelName: '#Sola Launch!' });
    expect(made.status).toBe(201);
    const { body } = await owner.get<Bootstrap>(`/api/v1/workspaces/${made.body.workspaceId}/bootstrap`);
    expect(body.workspace).toEqual({ id: made.body.workspaceId, name: 'Bright & Co', slug: 'bright-co', role: 'owner', status: 'active', timezone: 'Asia/Karachi', sharingEnabled: true, callsEnabled: false, assistEnabled: false });
    expect(body.me).toMatchObject({ userId: owner.userId, displayName: 'Rae Kim', role: 'owner', canShare: true });
    expect(body.rooms.map((room) => [room.name, room.isDefault, room.joined, room.memberCount])).toEqual([['general', true, true, 1], ['sola-launch', false, true, 1]]);
    expect(body.rooms.find((room) => room.name === 'sola-launch')!.id).toBe(made.body.roomId);
    const me = await owner.get<Me>('/api/v1/me');
    expect(me.body.workspaces).toEqual([{ id: made.body.workspaceId, name: 'Bright & Co', slug: 'bright-co', role: 'owner', status: 'active' }]);
  });

  it('gives a second team with the same name its own address without a word about the first', async () => {
    const [first, second] = [await server.person('Same One'), await server.person('Same Two')];
    const slugs: string[] = [];
    for (const person of [first, second]) {
      const made = await person.post<{ workspaceId: string }>('/api/v1/workspaces', { name: 'Same Name', displayName: 'Owner' });
      expect(made.status).toBe(201);
      slugs.push((await person.get<Bootstrap>(`/api/v1/workspaces/${made.body.workspaceId}/bootstrap`)).body.workspace.slug);
    }
    expect(slugs[0]).toBe('same-name');
    expect(slugs[1]).toMatch(/^same-name-[0-9a-f]{6}$/);
  });

  it('checks the form and does not leave a half-made workspace behind', async () => {
    const owner = await server.person('Form');
    expect((await owner.post('/api/v1/workspaces', { name: '', displayName: 'X' })).code).toBe('validation_failed');
    expect((await owner.post('/api/v1/workspaces', { name: 'X', displayName: 'X', timezone: 'Mars/Base' })).code).toBe('validation_failed');
    expect((await owner.get<Me>('/api/v1/me')).body.workspaces).toEqual([]);
    expect((await server.browser().post('/api/v1/workspaces', { name: 'X', displayName: 'X' })).code).toBe('unauthenticated');
  });
});

describe('invitations', () => {
  let studio: Workspace;
  beforeAll(async () => {
    studio = await createWorkspace(server, 'Invite Studio');
  });
  const invite = async (email: string, role: 'admin' | 'member' = 'member', by: Browser = studio.owner) => by.post<{ results: { email: string; outcome: string }[] }>(`${studio.url}/invites`, { emails: [email], role });

  it('lets exactly the invited person in, once', async () => {
    const maya = await server.person('Maya', 'maya.i@example.com');
    const zoe = await server.person('Zoe', 'zoe.i@example.com');
    expect((await invite('Maya.I@example.com')).body.results).toEqual([{ email: 'maya.i@example.com', outcome: 'sent' }]);
    const { mail, token } = await server.mailTo('maya.i@example.com');
    expect(mail.subject).toBe('Owner invited you to Invite Studio on ThreadBuz');

    const peek = await server.browser().post<InvitePeek>('/api/v1/invites/peek', { token });
    expect(peek.body).toEqual({ kind: 'member', state: 'open', workspaceName: 'Invite Studio', role: 'member', email: 'maya.i@example.com', hasAccount: true, guest: null });
    expect((await zoe.post('/api/v1/invites/accept', { token, displayName: 'Zoe' })).code).toBe('invite_wrong_account');
    expect((await server.browser().post('/api/v1/invites/accept', { token, displayName: 'Nobody' })).code).toBe('unauthenticated');
    const accepted = await maya.post('/api/v1/invites/accept', { token, displayName: 'Maya Chen' });
    expect(accepted.body).toEqual({ workspaceId: studio.id });
    // Repeating the request that already worked is harmless.
    expect((await maya.post('/api/v1/invites/accept', { token, displayName: 'Maya Chen' })).status).toBe(200);
    expect((await server.browser().post<InvitePeek>('/api/v1/invites/peek', { token })).body.state).toBe('used');
    const view = await studio.bootstrap(maya);
    expect(view.me).toMatchObject({ displayName: 'Maya Chen', role: 'member', canShare: false });
    expect(view.rooms.map((room) => [room.name, room.joined])).toEqual([['general', true]]);
    expect((await invite('maya.i@example.com')).body.results[0]!.outcome).toBe('already_member');
  });

  it('replaces an earlier link, withdraws links, and refuses old ones', async () => {
    const leo = await server.person('Leo', 'leo.i@example.com');
    await invite('leo.i@example.com');
    const first = await server.mailTo('leo.i@example.com');
    const [open] = (await studio.owner.get<{ invites: Invite[] }>(`${studio.url}/invites`)).body.invites.filter((item) => item.email === 'leo.i@example.com');
    expect((await studio.owner.post(`${studio.url}/invites/${open!.id}/resend`)).status).toBe(200);
    await server.flush();
    const second = server.sent.filter((mail) => mail.to === 'leo.i@example.com').at(-1)!;
    const token = /#(\S+)/.exec(second.text)![1]!;
    expect(token).not.toBe(first.token);
    expect((await leo.post('/api/v1/invites/accept', { token: first.token, displayName: 'Leo' })).code).toBe('invite_revoked');
    const [current] = (await studio.owner.get<{ invites: Invite[] }>(`${studio.url}/invites`)).body.invites.filter((item) => item.email === 'leo.i@example.com');
    expect((await studio.owner.del(`${studio.url}/invites/${current!.id}`)).status).toBe(200);
    expect((await leo.post('/api/v1/invites/accept', { token, displayName: 'Leo' })).code).toBe('invite_revoked');
    expect((await leo.post('/api/v1/invites/accept', { token: 'B'.repeat(43), displayName: 'Leo' })).code).toBe('invite_invalid');

    await invite('leo.i@example.com');
    const third = await server.mailTo('leo.i@example.com');
    await server.db.pool('migrator', 1).query(`UPDATE invites SET expires_at = now() - interval '1 minute' WHERE email = 'leo.i@example.com' AND revoked_at IS NULL`);
    expect((await leo.post('/api/v1/invites/accept', { token: /#(\S+)/.exec(server.sent.at(-1)!.text)![1], displayName: 'Leo' })).code).toBe('invite_expired');
    expect(third.token).toBeTruthy();
  });

  it('does not mail a link that was withdrawn while it waited', async () => {
    const before = server.sent.length;
    await invite('gone@example.com');
    const [open] = (await studio.owner.get<{ invites: Invite[] }>(`${studio.url}/invites`)).body.invites.filter((item) => item.email === 'gone@example.com');
    await studio.owner.del(`${studio.url}/invites/${open!.id}`);
    await drain(server.worker);
    expect(server.sent.slice(before)).toEqual([]);
    const { rows } = await server.db.pool('migrator', 1).query(`SELECT state, failure_class, sealed FROM outbox_jobs WHERE data->>'inviteId' = $1`, [open!.id]);
    expect(rows).toEqual([{ state: 'cancelled', failure_class: 'invite_closed', sealed: null }]);
  });

  it('claims one seat when several people accept at the same moment', async () => {
    const small = await createWorkspace(server, 'Small', 'trial');
    const people = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((name) => server.person(`Seat ${name}`)));
    await small.owner.post(`${small.url}/invites`, { emails: people.map((person) => person.email) });
    const tokens: string[] = [];
    for (const person of people) tokens.push((await server.mailTo(person.email)).token);
    const results = await Promise.all(people.map((person, index) => person.post('/api/v1/invites/accept', { token: tokens[index], displayName: 'Person' })));
    expect(results.map((result) => result.code ?? 'ok').sort()).toEqual(['ok', 'ok', 'seat_limit', 'seat_limit', 'seat_limit']);
    expect((await small.bootstrap(small.owner)).members.filter((member) => member.status === 'active')).toHaveLength(3);
  });

  it('keeps names in the mail from becoming links or extra headers', async () => {
    const tricky = await createWorkspace(server, 'Win at https://bad.example/now', 'agency');
    await tricky.owner.post(`${tricky.url}/invites`, { emails: ['reader@example.com'] });
    const { mail } = await server.mailTo('reader@example.com');
    expect(mail.subject).not.toMatch(/https:\/\/bad\.example/);
    expect(mail.text.match(/https?:\/\/\S+/g)).toEqual([expect.stringMatching(/^http:\/\/localhost:3000\/join#/)]);
    expect(mail.html).not.toContain('bad.example');
  });
});

describe('roles', () => {
  let studio: Workspace;
  let admin: Browser;
  let member: Browser;
  let other: Browser;
  beforeAll(async () => {
    studio = await createWorkspace(server, 'Roles');
    [admin, member, other] = [await studio.add('Admin Amy', 'admin'), await studio.add('Member Mo'), await studio.add('Member Nia')];
  });
  const code = (answer: { status: number; code: string | undefined }) => answer.code ?? answer.status;

  it('follows the permission table', async () => {
    const { url, owner } = studio;
    // Members manage nobody and cannot see addresses.
    for (const attempt of [member.get(`${url}/members`), member.get(`${url}/invites`), member.post(`${url}/invites`, { emails: ['x@example.com'] }), member.patch(url, { name: 'Taken over' }), member.patch(`${url}/members/${other.userId}`, { role: 'admin' }), member.del(`${url}/members/${other.userId}`)]) {
      expect(code(await attempt)).toBe('forbidden');
    }
    expect(JSON.stringify(await studio.bootstrap(member))).not.toContain('@example.com');
    // Nobody promotes themselves.
    expect(code(await member.patch(`${url}/members/${member.userId}`, { role: 'owner' }))).toBe('forbidden');
    expect(code(await member.patch(`${url}/members/${member.userId}`, { canShare: true }))).toBe('forbidden');
    expect(code(await admin.patch(`${url}/members/${admin.userId}`, { role: 'owner' }))).toBe('forbidden');
    // Admins look after members, not after owners or other admins.
    expect(code(await admin.patch(`${url}/members/${member.userId}`, { role: 'admin' }))).toBe('forbidden');
    expect(code(await admin.patch(`${url}/members/${owner.userId}`, { role: 'member' }))).toBe('forbidden');
    expect(code(await admin.del(`${url}/members/${owner.userId}`))).toBe('forbidden');
    expect(code(await admin.post(`${url}/invites`, { emails: ['boss@example.com'], role: 'admin' }))).toBe('forbidden');
    expect(code(await admin.patch(`${url}/members/${member.userId}`, { canShare: true }))).toBe(200);
    expect(code(await admin.post(`${url}/invites`, { emails: ['new@example.com'] }))).toBe(200);
    const managed = await admin.get<{ members: ManagedMember[] }>(`${url}/members`);
    expect(managed.body.members.find((item) => item.userId === member.userId)).toMatchObject({ email: member.email, canShare: true, role: 'member' });
    // The owner decides about everyone, but a workspace never loses its last owner.
    expect(code(await owner.patch(`${url}/members/${owner.userId}`, { role: 'admin' }))).toBe('last_owner');
    expect(code(await owner.del(`${url}/members/${owner.userId}`))).toBe('last_owner');
    expect(code(await owner.patch(`${url}/members/${admin.userId}`, { role: 'owner' }))).toBe(200);
    expect(code(await owner.patch(`${url}/members/${admin.userId}`, { role: 'admin' }))).toBe(200);
  });

  it('records who changed what, without addresses', async () => {
    const { rows } = await server.db.pool('migrator', 1).query<{ action: string; detail: object }>('SELECT action, detail FROM audit_events WHERE workspace_id = $1 ORDER BY created_at', [studio.id]);
    expect(rows.map((row) => row.action)).toEqual(expect.arrayContaining(['invite.created', 'member.changed']));
    expect(JSON.stringify(rows)).not.toMatch(/@|token|#/);
  });

  it('cuts a removed member off at once, from every address they knew', async () => {
    const leaver = await studio.add('Leaver');
    const secret = await studio.createRoom(studio.owner, 'secret', 'private', [leaver.userId]);
    const sent = await studio.send(leaver, secret, 'I was here');
    expect(sent.status).toBe(201 - 1);
    expect((await admin.del(`${studio.url}/members/${leaver.userId}`)).status).toBe(200);
    for (const attempt of [
      leaver.get(`${studio.url}/bootstrap`),
      leaver.get(`${studio.url}/rooms`),
      leaver.get(`${studio.url}/rooms/${secret}/messages`),
      leaver.get(`${studio.url}/rooms/${secret}/events?after=0`),
      leaver.get(`${studio.url}/rooms/${studio.generalId}/messages`),
      leaver.get(`${studio.url}/messages/${sent.body.messageId}/thread`),
      studio.send(leaver, secret, 'still here?'),
      leaver.patch(`${studio.url}/messages/${sent.body.messageId}`, { body: 'edited', revision: 1 }),
      leaver.put(`${studio.url}/rooms/${studio.generalId}/read`, { seq: '1' }),
      leaver.get(`${studio.url}/members`),
    ]) {
      const answer = await attempt;
      expect([answer.status, answer.code]).toEqual([404, 'not_found']);
    }
    expect((await leaver.get<Me>('/api/v1/me')).body.workspaces).toEqual([]);
    // Their words and name stay with the team.
    const view = await studio.bootstrap(studio.owner);
    expect(view.members.find((item) => item.userId === leaver.userId)).toMatchObject({ displayName: 'Leaver', status: 'removed' });
  });

  it('suspends and restores a member, and lets people leave by themselves', async () => {
    expect((await admin.patch(`${studio.url}/members/${other.userId}`, { status: 'suspended' })).status).toBe(200);
    expect((await other.get(`${studio.url}/bootstrap`)).status).toBe(404);
    expect((await admin.patch(`${studio.url}/members/${other.userId}`, { status: 'active' })).status).toBe(200);
    expect((await other.get(`${studio.url}/bootstrap`)).status).toBe(200);
    expect((await other.del(`${studio.url}/members/${other.userId}`)).status).toBe(200);
    expect((await other.get(`${studio.url}/bootstrap`)).status).toBe(404);
  });
});

describe('two teams on one server', () => {
  it('never lets one see, name or change anything of the other', async () => {
    const [a, b] = [await createWorkspace(server, 'Team A'), await createWorkspace(server, 'Team B')];
    const both = await a.add('Both');
    await b.owner.post(`${b.url}/invites`, { emails: [both.email] });
    await both.post('/api/v1/invites/accept', { token: (await server.mailTo(both.email, /Team B/)).token, displayName: 'Both' });
    const message = await a.send(a.owner, a.generalId, 'only for A');
    const stranger = await server.person('Third');

    for (const [who, base] of [[b.owner, a.url], [stranger, a.url], [stranger, b.url]] as const) {
      for (const path of ['/bootstrap', '/rooms', '/members', '/invites', `/rooms/${a.generalId}/messages`, `/rooms/${a.generalId}/events?after=0`, `/rooms/${a.generalId}/members`, `/messages/${message.body.messageId}/thread`]) {
        const answer = await who.get(`${base}${path}`);
        expect([path, answer.status, answer.code]).toEqual([path, 404, 'not_found']);
        expect(JSON.stringify(answer.body)).not.toContain(a.id);
      }
      expect((await who.post(`${base}/rooms/${a.generalId}/messages`, { clientMessageId: randomUUID(), body: 'hi' })).status).toBe(404);
      expect((await who.patch(base, { name: 'Mine now' })).status).toBe(404);
    }
    // Someone in both teams still cannot reach A's objects through B's address.
    for (const path of [`/rooms/${a.generalId}/messages`, `/rooms/${a.generalId}/events?after=0`, `/messages/${message.body.messageId}/thread`]) expect((await both.get(`${b.url}${path}`)).status).toBe(404);
    expect((await both.post(`${b.url}/rooms/${a.generalId}/messages`, { clientMessageId: randomUUID(), body: 'crossed' })).status).toBe(404);
    expect((await both.post(`${b.url}/rooms/${b.generalId}/messages`, { clientMessageId: randomUUID(), body: 'crossed', rootId: message.body.messageId })).status).toBe(404);
    expect((await both.get<Me>('/api/v1/me')).body.workspaces.map((item) => item.name)).toEqual(['Team A', 'Team B']);
    expect((await stranger.get(`/api/v1/workspaces/not-an-id/bootstrap`)).status).toBe(404);
  });

  it('answers correctly when many people from both teams ask at the same time', async () => {
    const [a, b] = [await createWorkspace(server, 'Busy A'), await createWorkspace(server, 'Busy B')];
    await Promise.all([a.send(a.owner, a.generalId, 'secret of A'), b.send(b.owner, b.generalId, 'secret of B')]);
    const answers = await Promise.all(
      Array.from({ length: 80 }, async (_, index) => {
        const [mine, theirs] = index % 2 ? [a, b] : [b, a];
        const crossed = index % 4 > 1;
        const answer = await mine.owner.get(`${crossed ? theirs.url : mine.url}/rooms/${(crossed ? theirs : mine).generalId}/messages`);
        return { index, text: JSON.stringify(answer.body), status: answer.status };
      }),
    );
    for (const { index, text, status } of answers) {
      const crossed = index % 4 > 1;
      expect(status).toBe(crossed ? 404 : 200);
      expect(text.includes('secret of A')).toBe(!crossed && index % 2 === 1);
      expect(text.includes('secret of B')).toBe(!crossed && index % 2 === 0);
    }
  });
});
