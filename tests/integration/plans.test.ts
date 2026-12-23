import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drain } from '@threadbuz/server';
import { signFixture } from '../../apps/server/src/billing/provider.ts';
import type { AuditPage, Bootstrap, FirstSteps, Measures, OperatorHistory, OperatorOverview, OperatorWorkspaces, PlanPage, TwoStepSetup, Usage } from '@threadbuz/contracts';
import { totp } from '@threadbuz/testkit/totp';
import { desk, forgetCounters } from './review-support.ts';
import { createWorkspace, PASSWORD, startServer, type TestServer, type Workspace } from './support.ts';

const SECRET = 'a-secret-only-this-test-knows-0123456789';
let server: TestServer;
beforeAll(async () => {
  server = await startServer({ OWNER_EMAIL: 'boss@example.com', BILLING_DRIVER: 'fixture', BILLING_WEBHOOK_SECRET: SECRET });
});
afterAll(() => server.close());
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => server.db.pool('migrator', 2).query<T>(text, values).then(({ rows }) => rows);
const planOf = async (studio: Workspace) => {
  const { plan, workspace } = (await studio.owner.get<Bootstrap>(`${studio.url}/bootstrap`)).body;
  return `${plan.tier} ${plan.state}, ${workspace.status}`;
};
const say = async (studio: Workspace, text: string) => expect((await studio.send(studio.owner, studio.generalId, text)).status).toBe(200);
const DAY = 86_400_000;
const hourly = async () => {
  await sql(`INSERT INTO outbox_jobs (id, queue, kind, dedupe_key) VALUES ($1::uuid, 'maintenance', 'maintenance.hourly', $1::text)`, [randomUUID()]);
  await drain(server.worker);
};

/** A payment provider that says one thing after the other. */
function payments(studio: Workspace, subscription = `sub_${randomUUID()}`) {
  let clock = Date.now() - DAY;
  return {
    message: (type: string, more: object = {}, own: object = {}) => JSON.stringify({ id: `evt_${randomUUID()}`, type, created: new Date((clock += 1000)).toISOString(), data: { workspace: studio.id, customer: 'cus_1', subscription, ...more }, ...own }),
    send: async (raw: string, signature = signFixture(SECRET, raw)) => {
      const answer = await server.app.inject({ method: 'POST', url: '/api/billing/webhook', payload: raw, headers: { 'content-type': 'application/json', 'x-billing-signature': signature } });
      return answer.statusCode === 200 ? answer.json<{ outcome: string }>().outcome : answer.statusCode;
    },
  };
}
const month = (price = 'price_studio_test') => ({ price, period_end: new Date(Date.now() + 30 * DAY).toISOString() });

describe('payments', () => {
  it('change a plan once, in the right order, and only with the provider’s signature', async () => {
    const studio = await createWorkspace(server, 'Payers', 'trial');
    const pay = payments(studio);
    expect(await planOf(studio)).toBe('trial trialing, active');

    const paid = pay.message('payment.succeeded', month());
    expect(await pay.send(paid, 'nothing')).toBe(400);
    expect(await pay.send(paid, signFixture('another-secret-of-the-same-length-0000000', paid))).toBe(400);
    expect(await pay.send(paid.replace('price_studio_test', 'price_agency_test'), signFixture(SECRET, paid))).toBe(400);
    expect(await pay.send(paid, signFixture(SECRET, paid, Math.floor(Date.now() / 1000) - 600))).toBe(400);
    expect(await planOf(studio)).toBe('trial trialing, active');

    // The same message many times at once counts once.
    expect((await Promise.all([1, 2, 3, 4].map(() => pay.send(paid)))).sort()).toEqual(['applied', 'duplicate', 'duplicate', 'duplicate']);
    expect(await planOf(studio)).toBe('studio active, active');
    expect((await studio.owner.get<Usage>(`${studio.url}/usage`)).body).toMatchObject({ seats: { limit: 5 }, projects: { limit: 5 }, reviews: { limit: 100 } });

    // Failed first, paid after it. The failure arrives last and is old news.
    const failed = pay.message('payment.failed');
    const again = pay.message('payment.succeeded', month());
    expect(await pay.send(again)).toBe('applied');
    expect(await pay.send(failed)).toBe('stale');
    expect(await planOf(studio)).toBe('studio active, active');

    // What a message calls itself gives nothing: only a known price does.
    expect(await pay.send(pay.message('payment.succeeded', { ...month('price_of_something'), tier: 'agency' }))).toBe('unknown');
    expect(await pay.send(pay.message('something.new'))).toBe('ignored');
    // Another subscription ends, or one of a workspace that isn't there.
    expect(await pay.send(payments(studio, 'sub_other').message('subscription.canceled', {}, { created: new Date().toISOString() }))).toBe('stale');
    expect(await pay.send(payments({ ...studio, id: randomUUID() }).message('payment.succeeded', month()))).toBe('unknown');
    expect(await planOf(studio)).toBe('studio active, active');
    expect(JSON.stringify(await sql('SELECT * FROM billing_events'))).not.toContain('example.com');
  });

  it('leave a week after a failed renewal, then stop new work and delete nothing', async () => {
    const studio = await createWorkspace(server, 'Late', 'trial');
    const pay = payments(studio);
    const nora = await sentWork(studio);
    await pay.send(pay.message('payment.succeeded', month('price_agency_test')));
    await pay.send(pay.message('payment.failed'));
    const [first] = await sql<{ grace_until: Date }>('SELECT grace_until FROM entitlements WHERE workspace_id = $1', [studio.id]);
    // The provider tries again and fails again. The week doesn't start over.
    await pay.send(pay.message('payment.failed'));
    expect(await sql('SELECT grace_until FROM entitlements WHERE workspace_id = $1', [studio.id])).toEqual([first]);
    await hourly();
    expect(await planOf(studio)).toBe('agency past_due, active');
    await say(studio, 'Still working');

    await sql(`UPDATE entitlements SET grace_until = now() - interval '1 minute' WHERE workspace_id = $1`, [studio.id]);
    await hourly();
    expect(await planOf(studio)).toBe('agency read_only, read_only');
    const { owner, url } = studio;
    const { rooms } = (await owner.get<Bootstrap>(`${url}/bootstrap`)).body;
    const refused = async (answer: Promise<{ status: number }>) => expect((await answer).status).toBeGreaterThanOrEqual(400);
    await refused(owner.post(`${url}/rooms/${rooms[0]!.id}/messages`, { clientMessageId: randomUUID(), body: 'One more' }));
    await refused(owner.post(`${url}/rooms`, { kind: 'public', name: 'more-room' }));
    await refused(owner.post(`${url}/invites`, { emails: ['somebody@example.com'] }));
    // Everything can still be read, answered by the client, and taken along.
    expect((await owner.get(`${url}/rooms/${rooms[0]!.id}/messages`)).status).toBe(200);
    expect((await nora.decide(await nora.open(), 'approved')).status).toBe(200);
    expect((await owner.post(`${url}/exports`, { password: PASSWORD })).status).toBe(201);
    expect((await owner.get<PlanPage>(`${url}/plan`)).body.exportUntil).toBeTruthy();

    expect(await pay.send(pay.message('payment.succeeded', month('price_agency_test')))).toBe('applied');
    expect(await planOf(studio)).toBe('agency active, active');
    await say(studio, 'Back again');
  });

  it('end a canceled plan with the time that was paid, and notice a renewal nobody told us about', async () => {
    const studio = await createWorkspace(server, 'Leaving', 'trial');
    const pay = payments(studio);
    await pay.send(pay.message('payment.succeeded', month()));
    await pay.send(pay.message('subscription.canceling'));
    expect((await studio.owner.get<Bootstrap>(`${studio.url}/bootstrap`)).body.plan).toMatchObject({ state: 'active', ending: true });
    await sql(`UPDATE entitlements SET period_end = now() - interval '1 minute' WHERE workspace_id = $1`, [studio.id]);
    await hourly();
    expect(await planOf(studio)).toBe('studio canceled, read_only');

    const silent = await createWorkspace(server, 'Silent', 'trial');
    await payments(silent).send(payments(silent).message('payment.succeeded', month()));
    await sql(`UPDATE entitlements SET period_end = now() - interval '2 days' WHERE workspace_id = $1`, [silent.id]);
    await hourly();
    expect(await planOf(silent)).toBe('studio active, active');
    await sql(`UPDATE entitlements SET period_end = now() - interval '4 days' WHERE workspace_id = $1`, [silent.id]);
    await hourly();
    expect(await planOf(silent)).toBe('studio past_due, active');
  });

  it('move to a smaller plan without losing anybody, and let nobody new in until there is room', async () => {
    const studio = await createWorkspace(server, 'Shrinking');
    for (const name of ['Ada', 'Ben', 'Cleo', 'Dan', 'Eve']) await studio.add(name);
    const pay = payments(studio);
    await pay.send(pay.message('payment.succeeded', month()));
    expect((await studio.owner.get<Usage>(`${studio.url}/usage`)).body.seats).toEqual({ used: 6, limit: 5 });
    await expect(studio.add('Finn')).rejects.toThrow('seat_limit');
    await say(studio, 'All of us are still here');
  });

  it('end a trial after its time, except for the operator’s own workspace', async () => {
    const trial = await createWorkspace(server, 'Trial', 'trial');
    const own = await createWorkspace(server, 'Own', 'trial');
    await sql(`UPDATE auth."user" SET email = 'boss@example.com' WHERE id = $1`, [own.owner.userId]);
    await sql(`UPDATE entitlements SET period_end = now() - interval '1 minute' WHERE workspace_id = ANY($1)`, [[trial.id, own.id]]);
    await hourly();
    expect(await planOf(trial)).toBe('trial read_only, read_only');
    expect(await planOf(own)).toBe('agency active, active');
    await sql(`UPDATE auth."user" SET email = 'not-the-boss@example.com' WHERE id = $1`, [own.owner.userId]);
  });
});

async function sentWork(studio: Workspace) {
  await forgetCounters(server);
  return (await desk(server, studio).ask(studio.owner, studio.generalId)).client;
}

describe('measures', () => {
  it('count what happened, and reach the operator only when an owner agrees', async () => {
    const studio = await createWorkspace(server, 'Measured');
    const steps = async () => (await studio.owner.get<FirstSteps>(`${studio.url}/first-steps`)).body;
    expect(await steps()).toEqual({ people: false, message: false, client: false, review: false });
    const nora = await sentWork(studio);
    expect(await steps()).toEqual({ people: false, message: true, client: true, review: true });
    expect((await nora.decide(await nora.open(), 'approved')).status).toBe(200);
    const { body } = await studio.owner.get<Measures>(`${studio.url}/measures`);
    expect(body).toMatchObject({ shared: false, sent: 1, decided: 1, approved: 1, unanswered: 0, activeWeeks: 1, reviewWeeks: 1 });
    expect(body.firstDecisionHours).toBeGreaterThan(0);

    const member = await studio.add('Mia');
    expect((await member.get(`${studio.url}/measures`)).status).toBe(403);
    const shared = async () => (await sql<{ n: number }>(`SELECT (authz.ops_overview()->'measures'->>'workspaces')::int AS n`))[0]!.n;
    const before = await shared();
    expect((await member.patch(studio.url, { measuresShared: true })).status).toBe(403);
    expect(await shared()).toBe(before);
    expect((await studio.owner.patch(studio.url, { measuresShared: true })).status).toBe(200);
    expect(await shared()).toBe(before + 1);
  });
});

describe('the operator’s page', () => {
  it('opens for one person with a second step, and shows no word anybody wrote', async () => {
    const studio = await createWorkspace(server, 'Observed', 'trial');
    await say(studio, 'A very private sentence');
    await studio.owner.post(`${studio.url}/plan/requests`, { tier: 'studio' });
    expect((await studio.owner.get<PlanPage>(`${studio.url}/plan`)).body.wanted).toBe('studio');

    const api = '/api/v1/operator';
    expect((await studio.owner.get(api)).status).toBe(404);
    expect((await studio.owner.get(`${api}/overview`)).status).toBe(404);
    expect((await studio.owner.post(`${api}/actions`, { action: 'workspace.suspend', workspaceId: studio.id, reason: 'Because I can' })).status).toBe(404);

    const boss = await server.person('Boss');
    await sql(`UPDATE auth."user" SET email = 'boss@example.com' WHERE id = $1`, [boss.userId]);
    expect((await boss.get(api)).body).toEqual({ twoStep: false, until: null });
    expect((await boss.get(`${api}/overview`)).code).toBe('mfa_required');
    expect((await boss.post(`${api}/unlock`, { code: '123456' })).code).toBe('mfa_required');
    const { body: setup } = await boss.post<TwoStepSetup>('/api/v1/auth/two-step/start', { password: PASSWORD });
    await boss.post('/api/v1/auth/two-step/confirm', { code: totp(setup.secret) });
    // Being signed in isn't enough. A code is needed now.
    expect((await boss.get(`${api}/workspaces`)).code).toBe('mfa_required');
    expect((await boss.post(`${api}/unlock`, { code: '000000' })).code).toBe('code_invalid');
    expect((await boss.post(`${api}/unlock`, { code: totp(setup.secret, Date.now() + 30_000) })).status).toBe(200);

    const overview = await boss.get<OperatorOverview>(`${api}/overview`);
    expect(overview.status).toBe(200);
    expect(overview.body.messages).toBeGreaterThan(0);
    const list = await boss.get<OperatorWorkspaces>(`${api}/workspaces?q=observed`);
    expect(list.body.items).toEqual([expect.objectContaining({ id: studio.id, tier: 'trial', wanted: 'studio', messages: 1, seats: 1 })]);
    expect(JSON.stringify([overview.body, list.body])).not.toMatch(/private sentence|@/);

    const act = (body: object) => boss.post(`${api}/actions`, { workspaceId: studio.id, reason: 'Agreed by phone', ...body });
    expect((await act({ action: 'plan.grant', tier: 'studio', until: null, reason: ' ' })).status).toBe(422);
    const until = new Date(Date.now() + 30 * DAY).toISOString();
    expect((await act({ action: 'plan.grant', tier: 'studio', until })).status).toBe(200);
    expect(await planOf(studio)).toBe('studio active, active');
    expect((await studio.owner.get<PlanPage>(`${studio.url}/plan`)).body.wanted).toBeNull();

    expect((await act({ action: 'workspace.suspend' })).status).toBe(200);
    expect((await studio.owner.get(`${studio.url}/bootstrap`)).status).toBe(404);
    expect((await act({ action: 'workspace.suspend' })).status).toBe(409);
    expect((await act({ action: 'workspace.reopen' })).status).toBe(200);
    expect(await planOf(studio)).toBe('studio active, active');
    // Nobody's data goes while they pay, nor in the thirty days after.
    expect((await act({ action: 'workspace.close' })).status).toBe(409);
    await sql(`UPDATE entitlements SET period_end = now() - interval '1 minute' WHERE workspace_id = $1`, [studio.id]);
    await hourly();
    expect(await planOf(studio)).toBe('studio read_only, read_only');
    expect((await act({ action: 'workspace.close' })).status).toBe(409);
    await sql(`UPDATE entitlements SET ended_at = now() - interval '31 days' WHERE workspace_id = $1`, [studio.id]);
    expect((await act({ action: 'workspace.close' })).status).toBe(200);
    expect((await act({ action: 'workspace.reopen' })).status).toBe(200);
    expect(await planOf(studio)).toBe('studio read_only, read_only');

    const history = (await boss.get<OperatorHistory>(`${api}/history`)).body.items;
    expect(history.map((item) => item.action)).toEqual(['workspace.reopen', 'workspace.close', 'workspace.reopen', 'workspace.suspend', 'plan.grant']);
    expect(history.every((item) => item.reason === 'Agreed by phone' && item.workspace === 'Observed')).toBe(true);
    expect((await studio.owner.get<AuditPage>(`${studio.url}/audit`)).body.entries.some((entry) => entry.actorKind === 'operator' && entry.action === 'plan.grant')).toBe(true);
    // Another browser of the same person needs its own code, and a code lasts for a while only.
    await sql('UPDATE operator_sessions SET until = now()');
    expect((await boss.get(`${api}/overview`)).code).toBe('mfa_required');
  });

  it('has a login that reads no table and a chat login that changes no plan', async () => {
    const ops = server.db.pool('ops_reader', 1);
    for (const table of ['messages', 'files', 'review_versions', 'decisions', 'workspaces', 'operator_sessions', 'auth."user"']) await expect(ops.query(`SELECT * FROM ${table}`)).rejects.toThrow(/permission denied/);
    const app = server.db.pool('app', 1);
    await expect(app.query(`SELECT authz.set_plan($1, 'agency', 'active', NULL, 'manual')`, [randomUUID()])).rejects.toThrow(/permission denied/);
    await expect(app.query(`UPDATE entitlements SET tier = 'agency'`)).rejects.toThrow(/permission denied/);
    await expect(app.query('SELECT * FROM billing_events')).rejects.toThrow(/permission denied/);
  });
});
