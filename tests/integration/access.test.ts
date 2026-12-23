import type { AccessRules, AuditReport, Bootstrap, SignOnStart } from '@threadbuz/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { company, type Employee } from '../company.ts';
import { createWorkspace, PASSWORD, startServer, type Browser, type TestServer } from './support.ts';

let server: TestServer;
let acme: Awaited<ReturnType<typeof company>>;
beforeAll(async () => {
  [server, acme] = await Promise.all([startServer({ HOOKS_ALLOW_LOCAL: 'true', LOG_LEVEL: 'info' }), company()]);
});
afterAll(async () => {
  acme.close();
  await server.close();
});
const sql = async (text: string, values: unknown[] = []) => (await server.db.pool('migrator').query(text, values)).rows;
type Place = Awaited<ReturnType<typeof createWorkspace>>;

const as = (who: Browser, claims?: Record<string, unknown>): Employee => ({ sub: `sub-${who.userId}`, email: who.email, name: 'From the company', ...(claims ? { claims } : {}) });
/** The whole way there and back. Returns where it ends. */
async function pass(who: Browser, place: { id: string }, employee: Employee | null = as(who)) {
  const start = await who.post<SignOnStart>('/api/v1/company-sign-in', { workspaceId: place.id });
  if (start.status !== 200) return start.code;
  return who.get(acme.visit(start.body.url, employee).replace(server.config.APP_ORIGIN, '')).then(({ headers }) => String(headers.location));
}
const connect = (place: Place, input: object = {}) => place.owner.put(`${place.url}/access/sign-on`, { issuer: acme.issuer, clientId: acme.clientId, secret: acme.secret, ...input });
const change = (place: Place, input: object, who = place.owner) => who.patch(`${place.url}/access/sign-on`, input);
const enter = async (who: Browser, place: { url: string }) => {
  const { status, code } = await who.get<Bootstrap>(`${place.url}/bootstrap`);
  return code ?? status;
};
async function strict(name: string) {
  const place = await createWorkspace(server, name);
  const [maya, zoe] = [await place.add('Maya'), await place.add('Zoe')];
  expect((await connect(place)).status).toBe(200);
  expect(await pass(place.owner, place)).toBe(`/w/${place.id}`);
  expect((await change(place, { required: true })).status).toBe(200);
  return { place, maya, zoe };
}

describe('company sign-in', () => {
  it('closes the workspace until somebody came through it, and only for that session', async () => {
    const { place, maya, zoe } = await strict('Acme');
    expect([await enter(maya, place), await enter(place.owner, place)]).toEqual(['sso_required', 200]);
    // Every other door is closed as well.
    for (const [method, path] of [['GET', '/rooms'], ['GET', `/rooms/${place.generalId}/messages`], ['GET', '/search?q=x'], ['POST', '/exports'], ['GET', '/calls']] as const) expect((await maya.request(method, place.url + path, method === 'POST' ? { pictures: false, password: PASSWORD } : undefined)).code, path).toBe('sso_required');
    expect(await pass(maya, place)).toBe(`/w/${place.id}`);
    expect(await enter(maya, place)).toBe(200);
    const phone = await server.browser().signIn(maya.email);
    expect([await enter(phone, place), await enter(zoe, place)]).toEqual(['sso_required', 'sso_required']);
    // The proof ends by itself, so whoever leaves the company is out within that time.
    await sql(`UPDATE company_passes SET expires_at = now() WHERE workspace_id = $1`, [place.id]);
    expect(await enter(maya, place)).toBe('sso_required');
    // Their other workspaces are none of the company's business.
    const own = await createWorkspace(server, 'Private life');
    expect(await enter(own.owner, own)).toBe(200);
  });

  it('believes only a person whose confirmed address is the same on both sides', async () => {
    const { place, maya, zoe } = await strict('Two sides');
    expect(await pass(maya, place, as(zoe))).toBe(`/w/${place.id}?company=other_person`);
    expect(await pass(maya, place)).toBe(`/w/${place.id}`);
    // From now on it is this person of the company, even if somebody else gets the address one day.
    expect(await pass(maya, place, { ...as(maya), sub: 'somebody-new' })).toContain('other_person');
    expect(await pass(zoe, place, { ...as(zoe), sub: `sub-${maya.userId}` })).toContain('other_person');
    expect(await pass(zoe, place, as(zoe, { email_verified: false }))).toContain('failed');
    expect(await enter(zoe, place)).toBe('sso_required');
  });

  it('refuses a wrong signature, audience, issuer or nonce, an old answer and a used one', async () => {
    const { place, maya, zoe } = await strict('Forgers');
    for (const claims of [{ aud: 'another-app' }, { iss: 'https://evil.example' }, { nonce: 'other' }, { exp: 1 }, { iat: 1 }, { aud: ['threadbuz', 'x'] }]) expect(await pass(maya, place, as(maya, claims)), JSON.stringify(claims)).toContain('failed');
    acme.state.forge = true;
    expect(await pass(maya, place)).toContain('failed');
    acme.state.forge = false;
    expect(await pass(maya, place, null)).toContain('cancelled');
    // The way back works once, and only in the session that set out.
    const { url } = (await maya.post<SignOnStart>('/api/v1/company-sign-in', { workspaceId: place.id })).body;
    const back = acme.visit(url, as(maya)).replace(server.config.APP_ORIGIN, '');
    expect((await zoe.get(back)).headers.location).toBe('/open');
    expect((await maya.get(back)).headers.location).toBe(`/w/${place.id}`);
    expect((await maya.get(back)).headers.location).toBe('/open');
    expect(server.logs.join('')).not.toContain(acme.secret);
    expect(server.logs.join('')).not.toContain(new URL(back, 'http://x').searchParams.get('state')!);
  });

  it('makes colleagues members where that is wanted, and never brings back somebody who was removed', async () => {
    const { place, maya } = await strict('Newcomers');
    const leo = await server.person('Leo New', 'leo.new@example.com');
    expect(await pass(leo, place)).toBe('not_found');
    await change(place, { provision: true });
    expect(await pass(leo, place)).toBe(`/w/${place.id}`);
    expect(await enter(leo, place)).toBe(200);
    expect((await place.bootstrap(leo)).me).toMatchObject({ displayName: 'From the company', role: 'member' });
    // A service such as Google vouches for everybody. Only the owner's own domain joins.
    expect(await pass(await server.person('Eve Else', 'eve@another-company.example'), place)).toContain('not_member');
    await sql(`UPDATE auth."user" SET email = 'somebody@gmail.com' WHERE id = $1`, [place.owner.userId]);
    expect((await change(place, { provision: true })).status).toBe(409);
    await place.owner.del(`${place.url}/members/${maya.userId}`);
    expect(await pass(maya, place)).toBe('not_found');
    // No seat, no member.
    await sql('UPDATE entitlements SET seat_limit = 1 WHERE workspace_id = $1', [place.id]);
    expect(await pass(await server.person('Ada New', 'ada.new@example.com'), place)).toContain('full');
  });

  it('is set up by owners only, after they came through themselves, and starts anew with new settings', async () => {
    const place = await createWorkspace(server, 'Set up');
    const maya = await place.add('Maya', 'admin');
    expect((await maya.put(`${place.url}/access/sign-on`, { issuer: acme.issuer, clientId: 'x', secret: 'y' })).status).toBe(403);
    expect((await connect(place)).status).toBe(200);
    expect(await change(place, { required: true })).toMatchObject({ status: 409 });
    await pass(place.owner, place);
    expect((await change(place, { required: true, hours: 8 })).status).toBe(200);
    const rules = async (who = place.owner) => (await who.get<AccessRules>(`${place.url}/access`)).body;
    expect((await rules()).signOn).toEqual({ issuer: acme.issuer, clientId: 'threadbuz', required: true, provision: false, domain: null, hours: 8, passed: true });
    expect(JSON.stringify([await rules(), await sql('SELECT * FROM company_sign_on')])).not.toContain(acme.secret);
    // Admins don't see it, and the wrong secret lets nobody through.
    expect(await enter(maya, place)).toBe('sso_required');
    await connect(place, { secret: 'wrong' });
    expect((await rules(maya)).signOn).toBeNull();
    expect((await rules()).signOn).toMatchObject({ required: false, passed: false });
    expect(await pass(place.owner, place)).toContain('failed');
    expect((await place.owner.del(`${place.url}/access/sign-on`)).status).toBe(200);
    expect(await pass(place.owner, place)).toBe('not_found');
  });
});

describe('rules of a workspace', () => {
  it('can ask everybody for two-step sign-in, but not before the owner has it', async () => {
    const place = await createWorkspace(server, 'Two steps');
    const maya = await place.add('Maya');
    expect(await place.owner.patch(`${place.url}/access`, { requireTwoStep: true })).toMatchObject({ status: 409 });
    await sql(`UPDATE auth."user" SET "twoFactorEnabled" = true WHERE id = $1`, [place.owner.userId]);
    expect((await maya.patch(`${place.url}/access`, { requireTwoStep: true })).status).toBe(403);
    expect((await place.owner.patch(`${place.url}/access`, { requireTwoStep: true })).status).toBe(200);
    expect([await enter(maya, place), await enter(place.owner, place)]).toEqual(['two_step_required', 200]);
    await sql(`UPDATE auth."user" SET "twoFactorEnabled" = true WHERE id = $1`, [maya.userId]);
    expect(await enter(maya, place)).toBe(200);
  });

  it('can leave exports to owners', async () => {
    const place = await createWorkspace(server, 'Exports');
    const maya = await place.add('Maya', 'admin');
    const ask = (who: Browser) => who.post(`${place.url}/exports`, { pictures: false, password: PASSWORD });
    expect((await ask(maya)).status).toBe(201);
    await place.owner.patch(`${place.url}/access`, { exportsByOwners: true });
    expect([(await ask(maya)).status, (await ask(place.owner)).status]).toEqual([403, 201]);
  });

  it('hand over the record of what was done, without what was said', async () => {
    const place = await createWorkspace(server, 'Record');
    const maya = await place.add('Maya');
    await place.send(maya, place.generalId, 'A confidential sentence');
    await place.owner.patch(`${place.url}/members/${maya.userId}`, { role: 'admin' });
    const day = new Date().toISOString().slice(0, 10);
    const report = async (who: Browser, from = day) => who.get<AuditReport>(`${place.url}/audit/report?from=${from}&to=${day}`);
    const { body } = await report(place.owner);
    expect(body.complete).toBe(true);
    expect(body.rows).toContainEqual(expect.objectContaining({ who: expect.any(String), action: 'member.changed', whom: 'Maya' }));
    expect(JSON.stringify(body)).not.toMatch(/confidential|@example/);
    expect((await report(place.owner, '2999-01-01')).body.rows).toEqual([]);
    const zoe = await place.add('Zoe');
    expect((await report(zoe)).status).toBe(403);
  });
});
