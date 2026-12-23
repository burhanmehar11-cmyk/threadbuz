import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Me, SiteSession } from '@threadbuz/contracts';
import { createPool } from '@threadbuz/db';
import { getMigrations } from 'better-auth/db/migration';
import { createWorkspace, ORIGIN, PASSWORD, startServer, type TestServer } from './support.ts';

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server.close());

const signUp = (email: string, extra: object = {}) => server.browser().post('/api/v1/auth/sign-up', { name: 'New Person', email, password: PASSWORD, ...extra });
const count = async (query: string, values: unknown[] = []) => (await server.db.pool('migrator', 1).query<{ n: number }>(query, values)).rows[0]!.n;

describe('account schema', () => {
  it('is exactly what the installed library expects', async () => {
    const pool = createPool(server.db.urls.migrator, { searchPath: 'auth', max: 1, dates: true });
    const { twoFactor } = await import('better-auth/plugins/two-factor');
    const plan = await getMigrations({ database: pool, advanced: { database: { generateId: 'uuid' } }, rateLimit: { storage: 'database' }, plugins: [twoFactor()] });
    expect(plan.toBeCreated.map((table) => table.table)).toEqual([]);
    expect(plan.toBeAdded.map((table) => table.table)).toEqual([]);
    await pool.end();
  });
});

describe('sign-up with a confirmed address', () => {
  it('needs the mailed link before anyone can sign in, and never returns a session token', async () => {
    const email = 'maya@example.com';
    const answer = await signUp(email);
    expect([answer.status, answer.body, answer.headers['set-cookie']]).toEqual([200, { ok: true }, undefined]);

    const browser = server.browser();
    const early = await browser.post('/api/v1/auth/sign-in', { email, password: PASSWORD });
    expect([early.status, early.code]).toEqual([403, 'unverified']);
    expect(browser.cookies.size).toBe(0);

    const { mail, token } = await server.mailTo(email, /Confirm/);
    // Behind the hash, so neither a server log nor a proxy ever sees it.
    expect(mail.text).toContain(`${ORIGIN}/verify#${token}`);
    expect((await browser.post('/api/v1/auth/verify', { token: `${token}x` })).code).toBe('link_invalid');
    expect((await browser.post('/api/v1/auth/verify', { token })).body).toEqual({ ok: true });
    // Opening the link confirms the address. It does not sign anyone in.
    expect((await browser.get('/api/v1/me')).status).toBe(401);

    const signedIn = await browser.post('/api/v1/auth/sign-in', { email: 'MAYA@Example.com ', password: PASSWORD });
    expect(signedIn.body).toEqual({ next: 'done' });
    expect(String(signedIn.headers['set-cookie'])).toMatch(/HttpOnly/);
    expect(String(signedIn.headers['set-cookie'])).toMatch(/SameSite=Lax/);
    const me = await browser.get<Me>('/api/v1/me');
    expect(me.body).toEqual({ user: { id: expect.any(String), email, name: 'New Person', emailVerified: true, mfaEnabled: false }, workspaces: [], canCreateWorkspace: true });
  });

  it('answers the same for an address that already has an account, and tells its owner by mail', async () => {
    const owner = await server.person('Zoe', 'zoe@example.com');
    const answer = await signUp('zoe@example.com', { password: 'someone else entirely' });
    expect([answer.status, answer.body]).toEqual([200, { ok: true }]);
    const { mail } = await server.mailTo('zoe@example.com');
    expect(mail.subject).toBe('You already have a ThreadBuz account');
    expect(await count(`SELECT count(*)::int AS n FROM auth."user" WHERE email = 'zoe@example.com'`)).toBe(1);
    expect((await server.browser().post('/api/v1/auth/sign-in', { email: 'zoe@example.com', password: 'someone else entirely' })).code).toBe('invalid_credentials');
    expect((await owner.get('/api/v1/me')).status).toBe(200);
  });

  it('stores only a password hash, and clears one-time values once the mail is out', async () => {
    await signUp('hash@example.com');
    await server.mailTo('hash@example.com');
    const owner = server.db.pool('migrator', 1);
    const account = await owner.query(`SELECT a.password FROM auth.account a JOIN auth."user" u ON u.id = a."userId" WHERE u.email = 'hash@example.com'`);
    expect(account.rows[0].password).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    const jobs = await owner.query(`SELECT state, sealed, data::text FROM outbox_jobs WHERE data->>'email' = 'hash@example.com'`);
    expect(jobs.rows).toEqual([{ state: 'done', sealed: null, data: expect.not.stringMatching(/token|eyJ/) }]);
  });

  it('explains what is wrong with the form', async () => {
    const answer = await server.browser().post<{ error: { fields: Record<string, string> } }>('/api/v1/auth/sign-up', { name: ' ', email: 'nope', password: 'short' });
    expect([answer.status, answer.code]).toEqual([422, 'validation_failed']);
    expect(answer.body.error.fields).toEqual({ name: 'Enter your name.', email: 'Enter a valid email address.', password: 'Use at least 10 characters.' });
  });
});

describe('sign-in', () => {
  it('gives one answer for a wrong password and for an unknown address', async () => {
    await server.person('Leo', 'leo@example.com');
    const wrong = await server.browser().post<{ error: { message: string } }>('/api/v1/auth/sign-in', { email: 'leo@example.com', password: 'not the password' });
    const unknown = await server.browser().post<{ error: { message: string } }>('/api/v1/auth/sign-in', { email: 'nobody@example.com', password: 'not the password' });
    expect([wrong.status, wrong.code, wrong.body.error.message]).toEqual([unknown.status, unknown.code, unknown.body.error.message]);
    expect(wrong.code).toBe('invalid_credentials');
  });

  it('ends the session on the server at sign-out, so a copied cookie is worthless', async () => {
    const browser = await server.person('Ivy');
    const copied = browser.cookie;
    expect((await browser.post('/api/v1/auth/sign-out')).status).toBe(200);
    expect(browser.cookies.size).toBe(0);
    expect((await browser.request('GET', '/api/v1/me', undefined, { cookie: copied })).code).toBe('unauthenticated');
  });

  it('rejects a cookie that was changed or made up', async () => {
    const browser = await server.person('Tim');
    const [name, value] = [...browser.cookies][0]!;
    for (const forged of [value.replace(/^./, (char) => (char === 'a' ? 'b' : 'a')), value.split('.')[0]!, 'nonsense']) {
      expect((await browser.request('GET', '/api/v1/me', undefined, { cookie: `${name}=${forged}` })).status).toBe(401);
    }
  });

  it('lists devices and ends one of them, but never someone else’s', async () => {
    const laptop = await server.person('Mia');
    const phone = await server.browser().signIn('mia@example.com');
    const list = await laptop.get<{ sessions: { id: string; current: boolean }[]; hasPassword: boolean; google: boolean }>('/api/v1/auth/sessions');
    expect([list.body.sessions.length, list.body.hasPassword, list.body.google]).toEqual([2, true, false]);
    expect(JSON.stringify(list.body)).not.toMatch(/token/i);
    const other = list.body.sessions.find((session) => !session.current)!;
    const stranger = await server.person('Stranger');
    expect((await stranger.del(`/api/v1/auth/sessions/${other.id}`)).status).toBe(404);
    expect((await phone.get('/api/v1/me')).status).toBe(200);
    expect((await laptop.del(`/api/v1/auth/sessions/${other.id}`)).status).toBe(200);
    expect((await phone.get('/api/v1/me')).status).toBe(401);
    expect((await laptop.get('/api/v1/me')).status).toBe(200);
  });

  it('changes a password only with the current one, and signs out other devices', async () => {
    const laptop = await server.person('Ana');
    const phone = await server.browser().signIn('ana@example.com');
    expect((await laptop.post('/api/v1/auth/password', { current: 'wrong password', password: 'a brand new one' })).code).toBe('invalid_credentials');
    expect((await laptop.post('/api/v1/auth/password', { current: PASSWORD, password: 'a brand new one' })).status).toBe(200);
    expect((await phone.get('/api/v1/me')).status).toBe(401);
    expect((await laptop.get('/api/v1/me')).status).toBe(200);
    await server.browser().signIn('ana@example.com', 'a brand new one');
  });

  it('never takes the new cookie away with a late answer to an old request', async () => {
    const laptop = await server.person('Lou');
    const before = laptop.cookie;
    expect((await laptop.post('/api/v1/auth/password', { current: PASSWORD, password: 'a brand new one' })).status).toBe(200);
    expect(laptop.cookie).not.toBe(before);
    for (const path of ['/me', '/session', '/auth/sessions', '/notifications']) {
      const late = await laptop.request('GET', `/api/v1${path}`, undefined, { cookie: before });
      expect([path, late.headers['set-cookie']]).toEqual([path, undefined]);
    }
    expect((await laptop.get('/api/v1/me')).status).toBe(200);
  });

  it('extends a session in use where a browser asks who is signed in, and nowhere else', async () => {
    const laptop = await server.person('Mio');
    const days = async () => {
      const { rows } = await server.db.pool('migrator', 1).query<{ days: number }>(`SELECT round(extract(epoch FROM "expiresAt" - now()) / 86400)::int AS days FROM auth.session WHERE "userId" = $1`, [laptop.userId]);
      return rows[0]!.days;
    };
    await server.db.pool('migrator', 1).query(`UPDATE auth.session SET "expiresAt" = now() + interval '12 days' WHERE "userId" = $1`, [laptop.userId]);
    expect((await laptop.get('/api/v1/auth/sessions')).headers['set-cookie']).toBeUndefined();
    expect(await days()).toBe(12);
    expect(String((await laptop.get('/api/v1/me')).headers['set-cookie'])).toMatch(/session_token=[^;]+.*Max-Age=2592000/);
    expect(await days()).toBe(30);
    expect((await laptop.get('/api/v1/me')).headers['set-cookie']).toBeUndefined();
  });
});

describe('recovery', () => {
  it('replaces the password once, and ends every session', async () => {
    const browser = await server.person('Omar');
    expect((await server.browser().post('/api/v1/auth/recovery', { email: 'omar@example.com' })).body).toEqual({ ok: true });
    const { token } = await server.mailTo('omar@example.com', /Reset/);
    expect((await browser.get('/api/v1/me')).status).toBe(200);
    expect((await server.browser().post('/api/v1/auth/reset', { token, password: 'short' })).code).toBe('validation_failed');
    expect((await server.browser().post('/api/v1/auth/reset', { token, password: 'the next password' })).body).toEqual({ ok: true });
    expect((await browser.get('/api/v1/me')).status).toBe(401);
    expect((await server.browser().post('/api/v1/auth/reset', { token, password: 'and another one' })).code).toBe('link_invalid');
    expect((await server.browser().post('/api/v1/auth/sign-in', { email: 'omar@example.com', password: PASSWORD })).code).toBe('invalid_credentials');
    await server.browser().signIn('omar@example.com', 'the next password');
  });

  it('says nothing about addresses without an account, and sends them nothing', async () => {
    const before = server.sent.length;
    expect((await server.browser().post('/api/v1/auth/recovery', { email: 'ghost@example.com' })).body).toEqual({ ok: true });
    await server.flush();
    expect(server.sent.length).toBe(before);
  });

  it('confirms the address too, because the link proved the mailbox', async () => {
    await signUp('late@example.com', { password: 'chosen by a squatter' });
    await server.browser().post('/api/v1/auth/recovery', { email: 'late@example.com' });
    const { token } = await server.mailTo('late@example.com', /Reset/);
    expect((await server.browser().post('/api/v1/auth/reset', { token, password: 'chosen by the owner' })).status).toBe(200);
    expect((await server.browser().post('/api/v1/auth/sign-in', { email: 'late@example.com', password: 'chosen by a squatter' })).code).toBe('invalid_credentials');
    await server.browser().signIn('late@example.com', 'chosen by the owner');
  });
});

describe('request protection', () => {
  it('refuses changes from another site, without an origin, or as a plain form', async () => {
    const browser = await server.person('Guard');
    for (const origin of ['https://evil.example', 'http://localhost:3001', 'null', undefined]) {
      expect((await browser.request('POST', '/api/v1/auth/sign-out', {}, { origin })).code).toBe('origin_rejected');
    }
    const form = await server.app.inject({ method: 'POST', url: '/api/v1/auth/sign-in', headers: { origin: ORIGIN, 'content-type': 'text/plain' }, payload: '{"email":"a@b.co","password":"x"}' });
    expect(form.statusCode).toBeGreaterThanOrEqual(400);
    expect((await browser.get('/api/v1/me')).status).toBe(200);
  });

  it('keeps the sign-in library’s own endpoints unreachable', async () => {
    const browser = await server.person('Probe');
    for (const path of ['get-session', 'list-sessions', 'ok', 'error', 'reference', 'callback/google']) expect((await browser.get(`/api/auth/${path}`)).status).toBe(404);
    for (const path of ['sign-in/email', 'sign-up/email', 'update-user', 'delete-user', 'change-email', 'two-factor/enable', 'sign-in/social']) expect((await browser.post(`/api/auth/${path}`)).status).toBe(404);
  });

  it('slows repeated attempts and says how long to wait', async () => {
    const strict = await startServer({ AUTH_ATTEMPTS_PER_MINUTE: '3' });
    try {
      const attacker = strict.browser();
      const codes: (string | undefined)[] = [];
      for (let i = 0; i < 5; i++) codes.push((await attacker.post('/api/v1/auth/sign-in', { email: `guess${i}@example.com`, password: 'guess guess' })).code);
      expect(codes).toEqual(['invalid_credentials', 'invalid_credentials', 'invalid_credentials', 'rate_limited', 'rate_limited']);
      const blocked = await attacker.post('/api/v1/auth/sign-in', { email: 'again@example.com', password: 'guess guess' });
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      // A client cannot pick its own address to escape the limit.
      expect((await attacker.request('POST', '/api/v1/auth/sign-in', { email: 'x@example.com', password: 'guess guess' }, { 'x-tb-client-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9' })).code).toBe('rate_limited');
      // Somebody else is not affected.
      expect((await strict.browser().post('/api/v1/auth/sign-in', { email: 'fine@example.com', password: 'guess guess' })).code).toBe('invalid_credentials');
    } finally {
      await strict.close();
    }
  });

  it('writes to one mailbox only a few times an hour, whether or not it has an account', async () => {
    const results: number[] = [];
    for (let i = 0; i < 8; i++) results.push((await server.browser().post('/api/v1/auth/recovery', { email: 'busy@example.com' })).status);
    expect(results).toEqual([200, 200, 200, 200, 200, 200, 429, 429]);
  });
});

describe('registration by invitation only', () => {
  let closed: TestServer;
  beforeAll(async () => {
    closed = await startServer({ ALLOW_PUBLIC_SIGNUP: 'false' });
  });
  afterAll(() => closed.close());

  const operatorInvite = async (email: string) => {
    const { digest, newToken } = await import('../../apps/server/src/lib/crypto.ts');
    const token = newToken();
    await closed.db.pool('migrator', 1).query(`INSERT INTO operator_invites (id, email, token_digest, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`, [randomUUID(), email, digest(token)]);
    return token;
  };

  it('creates an account only for the invited address', async () => {
    const token = await operatorInvite('owner@example.com');
    const attempt = (email: string, inviteToken?: string) => closed.browser().post('/api/v1/auth/sign-up', { name: 'Someone', email, password: PASSWORD, inviteToken });
    expect((await attempt('owner@example.com')).code).toBe('invite_required');
    expect((await attempt('other@example.com', token)).code).toBe('invite_required');
    expect((await attempt('owner@example.com', 'A'.repeat(43))).code).toBe('invite_required');
    expect((await closed.db.pool('migrator', 1).query('SELECT 1 FROM auth."user"')).rowCount).toBe(0);
    expect((await attempt('owner@example.com', token)).status).toBe(200);
    const browser = closed.browser();
    await browser.post('/api/v1/auth/verify', { token: (await closed.mailTo('owner@example.com')).token });
    await browser.signIn('owner@example.com');

    expect((await browser.get<Me>('/api/v1/me')).body.canCreateWorkspace).toBe(false);
    expect((await browser.post('/api/v1/workspaces', { name: 'Mine', displayName: 'Owner' })).code).toBe('invite_required');
    const made = await browser.post('/api/v1/workspaces', { name: 'Mine', displayName: 'Owner', inviteToken: token });
    expect(made.status).toBe(201);
    expect((await browser.post('/api/v1/workspaces', { name: 'Again', displayName: 'Owner', inviteToken: token })).code).toBe('invite_used');
  });

  it('lets the owner named in the settings go first, and nobody else', async () => {
    const fresh = await startServer({ ALLOW_PUBLIC_SIGNUP: 'false', OWNER_EMAIL: ' Boss@Example.com ' });
    try {
      const setup = async () => (await fresh.browser().get<{ setup: boolean }>('/api/v1/config')).body.setup;
      const attempt = (email: string) => fresh.browser().post('/api/v1/auth/sign-up', { name: 'Someone', email, password: PASSWORD });
      expect(await setup()).toBe(true);
      for (const email of ['stranger@example.com', 'boss@example.com.evil.test', 'boss+1@example.com']) expect((await attempt(email)).code).toBe('invite_required');
      expect(await setup()).toBe(true);

      expect((await attempt('BOSS@example.com')).status).toBe(200);
      const boss = fresh.browser();
      // Knowing the address is not enough. Nothing opens before the mailbox is confirmed.
      expect((await boss.post('/api/v1/auth/sign-in', { email: 'boss@example.com', password: PASSWORD })).code).toBe('unverified');
      await boss.post('/api/v1/auth/verify', { token: (await fresh.mailTo('boss@example.com')).token });
      await boss.signIn('boss@example.com');
      expect((await boss.get<Me>('/api/v1/me')).body.canCreateWorkspace).toBe(true);
      expect((await boss.post('/api/v1/workspaces', { name: 'First', displayName: 'Boss' })).status).toBe(201);

      expect(await setup()).toBe(false);
      // From here on the owner's address is answered like any other.
      expect((await attempt('boss@example.com')).code).toBe('invite_required');
      const member = await fresh.person('Member');
      expect((await member.get<Me>('/api/v1/me')).body.canCreateWorkspace).toBe(false);
      expect((await member.post('/api/v1/workspaces', { name: 'Mine', displayName: 'M' })).code).toBe('invite_required');
    } finally {
      await fresh.close();
    }
  });

  it('issues that invitation from the operator command, and stores only a digest of it', async () => {
    const { spawnSync } = await import('node:child_process');
    const run = (...args: string[]) => spawnSync(process.execPath, ['apps/server/src/cli/operator.ts', ...args], { env: { ...process.env, ...closed.db.env, MIGRATION_DATABASE_URL: closed.db.urls.migrator, APP_ORIGIN: ORIGIN }, encoding: 'utf8' });
    const good = run('invite-owner', 'Founder@Example.com', '--tier', 'studio');
    const token = /\/join#([A-Za-z0-9_-]{43})/.exec(good.stdout)?.[1];
    expect(token).toBeTruthy();
    const peek = await closed.browser().post('/api/v1/invites/peek', { token });
    expect(peek.body).toEqual({ kind: 'owner', state: 'open', workspaceName: null, role: 'owner', email: 'founder@example.com', hasAccount: false, guest: null });
    const { rows } = await closed.db.pool('migrator', 1).query(`SELECT to_jsonb(o)::text AS row FROM operator_invites o WHERE email = 'founder@example.com'`);
    expect(rows[0].row).not.toContain(token);
    expect(run('invite-owner', 'not-an-address').status).toBe(1);
    expect(run('invite-owner', 'a@example.com', '--tier', 'gold').status).toBe(1);
  });
});

describe('Google sign-in', () => {
  const CLIENT_ID = 'test-client.apps.googleusercontent.com';
  let google: TestServer;
  let closed: TestServer;
  const env = { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'not-a-real-secret' };
  beforeAll(async () => {
    [google, closed] = await Promise.all([startServer(env), startServer({ ...env, ALLOW_PUBLIC_SIGNUP: 'false', MAIL_DRIVER: 'none', OWNER_EMAIL: 'boss@example.com' })]);
  });
  afterAll(() => Promise.all([google.close(), closed.close()]));
  afterEach(() => vi.unstubAllGlobals());

  interface Profile {
    sub?: string;
    email: string;
    name?: string;
    email_verified?: boolean;
  }
  /** Stands in for Google's servers inside this test process. The application has no such switch. */
  const stubGoogle = (profile: Profile) => {
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push({ url, body: String(init?.body ?? '') });
      if (url !== 'https://oauth2.googleapis.com/token') throw new Error(`Unexpected request to ${url}`);
      const now = Math.floor(Date.now() / 1000);
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: profile.sub ?? `sub-${profile.email}`, email: profile.email, email_verified: profile.email_verified ?? true, name: profile.name ?? 'Google Person', picture: 'https://lh3.googleusercontent.com/a/picture', iat: now, exp: now + 3600 };
      return Response.json({ access_token: 'google-access', refresh_token: 'google-refresh', id_token: `${part({ alg: 'RS256', kid: 'k' })}.${part(claims)}.c2ln`, token_type: 'Bearer', expires_in: 3600, scope: 'openid email profile' });
    });
    return calls;
  };
  const start = async (target: TestServer, body: object = {}) => {
    const browser = target.browser();
    const answer = await browser.post<{ url: string }>('/api/v1/auth/google', body);
    if (answer.status !== 200) throw new Error(JSON.stringify(answer.body));
    return { browser, url: new URL(answer.body.url) };
  };
  const finish = async (target: TestServer, profile: Profile, body: object = {}) => {
    const calls = stubGoogle(profile);
    const { browser, url } = await start(target, body);
    const back = await browser.get(`/api/auth/callback/google?code=one-time&state=${url.searchParams.get('state')}`);
    return { browser, calls, back, location: String(back.headers.location) };
  };

  it('is offered only when both settings are present', async () => {
    expect((await server.browser().get('/api/v1/config')).body).toEqual({ origin: ORIGIN, google: false, email: true, publicSignup: true, setup: false });
    expect((await server.browser().post('/api/v1/auth/google')).status).toBe(404);
    expect((await google.browser().get('/api/v1/config')).body).toMatchObject({ google: true, email: true, publicSignup: true });
    expect((await closed.browser().get('/api/v1/config')).body).toMatchObject({ google: true, email: false, publicSignup: false });
  });

  it('sends people to Google with the registered address, PKCE and only the basic scopes', async () => {
    const { url } = await start(google);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: `${ORIGIN}/api/auth/callback/google`,
      response_type: 'code',
      scope: 'email profile openid',
      prompt: 'select_account',
      code_challenge_method: 'S256',
    });
    expect(url.searchParams.get('state')!.length).toBeGreaterThan(20);
    expect(url.toString()).not.toContain('not-a-real-secret');
    expect(url.searchParams.has('include_granted_scopes')).toBe(false);
  });

  it('creates an account, keeps no Google token or picture, and signs the same person in again', async () => {
    const first = await finish(google, { email: 'gina@example.com', name: 'Gina' });
    expect([first.back.status, first.location]).toEqual([302, '/open']);
    expect(first.calls.map((call) => call.url)).toEqual(['https://oauth2.googleapis.com/token']);
    expect(first.calls[0]!.body).toMatch(/code_verifier=/);
    const me = await first.browser.get<Me>('/api/v1/me');
    expect(me.body.user).toMatchObject({ email: 'gina@example.com', name: 'Gina', emailVerified: true });

    const second = await finish(google, { email: 'gina@example.com', name: 'Gina' });
    expect((await second.browser.get<Me>('/api/v1/me')).body.user.id).toBe(me.body.user.id);
    const { rows } = await google.db.pool('migrator', 1).query(`SELECT u.image, to_jsonb(a) - 'id' - 'userId' - 'createdAt' - 'updatedAt' AS account FROM auth.account a JOIN auth."user" u ON u.id = a."userId" WHERE u.email = 'gina@example.com'`);
    expect(rows).toEqual([{ image: null, account: expect.objectContaining({ providerId: 'google', accessToken: null, refreshToken: null, idToken: null, password: null }) }]);
  });

  it('joins a confirmed account with the same address, but not one that was never confirmed', async () => {
    const existing = await google.person('Hana', 'hana@example.com');
    const linked = await finish(google, { email: 'hana@example.com' });
    expect((await linked.browser.get<Me>('/api/v1/me')).body.user.id).toBe(existing.userId);

    // Someone registered this address without owning the mailbox. Google must not hand them the account.
    await google.browser().post('/api/v1/auth/sign-up', { name: 'Squatter', email: 'victim@example.com', password: PASSWORD });
    const refused = await finish(google, { email: 'victim@example.com' });
    expect(new URL(refused.location, ORIGIN).pathname + new URL(refused.location, ORIGIN).search).toMatch(/^\/signin\?.*error=account_not_linked/);
    expect((await refused.browser.get('/api/v1/me')).status).toBe(401);
  });

  it('returns to the sign-in page when the person cancels or the answer does not match the request', async () => {
    stubGoogle({ email: 'nobody@example.com' });
    const { browser, url } = await start(google);
    const cancelled = await browser.get(`/api/auth/callback/google?error=access_denied&state=${url.searchParams.get('state')}`);
    expect(String(cancelled.headers.location)).toMatch(/^\/signin\?.*error=access_denied/);
    // An answer started in someone else's browser is refused, which stops a stranger's account being planted here.
    const other = await start(google);
    const mixed = await google.browser().get(`/api/auth/callback/google?code=x&state=${other.url.searchParams.get('state')}`);
    expect(mixed.status).toBe(302);
    expect(new URL(String(mixed.headers.location), ORIGIN).origin).toBe(ORIGIN);
    expect(String(mixed.headers.location)).toMatch(/error=/);
    expect(mixed.headers['set-cookie'] ? String(mixed.headers['set-cookie']) : '').not.toMatch(/session_token=[^;]/);
    expect((await google.browser().get('/api/auth/callback/google?code=x&state=made-up')).status).toBe(302);
  });

  it('honours invitation-only registration, and cannot be talked out of it', async () => {
    const refused = await finish(closed, { email: 'uninvited@example.com' });
    expect(refused.location).toMatch(/\/signin\?.*error=invite_required/);
    expect((await closed.db.pool('migrator', 1).query('SELECT 1 FROM auth."user"')).rowCount).toBe(0);

    const { digest, newToken } = await import('../../apps/server/src/lib/crypto.ts');
    const token = newToken();
    await closed.db.pool('migrator', 1).query(`INSERT INTO operator_invites (id, email, token_digest, expires_at) VALUES ($1, 'invited@example.com', $2, now() + interval '1 day')`, [randomUUID(), digest(token)]);
    const wrongPerson = await finish(closed, { email: 'uninvited@example.com' }, { inviteToken: token });
    expect(wrongPerson.location).toMatch(/error=invite_required/);
    const welcome = await finish(closed, { email: 'invited@example.com' }, { inviteToken: token });
    expect(welcome.location).toBe('/open');
    expect((await welcome.browser.post('/api/v1/workspaces', { name: 'Hosted', displayName: 'Owner', inviteToken: token })).status).toBe(201);
  });

  it('lets the owner in with Google, but only once Google has confirmed the address', async () => {
    const unproven = await finish(closed, { sub: 'somebody-else', email: 'boss@example.com', email_verified: false });
    expect(unproven.location).toMatch(/error=email_not_verified/);
    const boss = await finish(closed, { sub: 'the-boss', email: 'Boss@Example.com' });
    expect(boss.location).toBe('/open');
    expect((await boss.browser.get<Me>('/api/v1/me')).body).toMatchObject({ user: { email: 'boss@example.com', emailVerified: true }, canCreateWorkspace: true });
    // A different Google account that later claims the same address does not get in.
    const other = await finish(closed, { sub: 'somebody-else', email: 'boss@example.com', email_verified: false });
    expect(other.location).toMatch(/error=/);
    expect((await other.browser.get('/api/v1/me')).status).toBe(401);
  });

  it('hides everything that needs mail when the server sends none', async () => {
    const browser = closed.browser();
    for (const [path, body] of [['sign-in', { email: 'a@example.com', password: PASSWORD }], ['sign-up', { name: 'A', email: 'a@example.com', password: PASSWORD }], ['recovery', { email: 'a@example.com' }], ['verification', { email: 'a@example.com' }]] as const) {
      expect((await browser.post(`/api/v1/auth/${path}`, body)).status).toBe(404);
    }
  });
});

describe('what the public pages may know about a visitor', () => {
  const ask = async (browser: ReturnType<TestServer['browser']>) => {
    const answer = await browser.get<SiteSession>('/api/v1/session');
    expect([answer.status, answer.headers['cache-control']]).toEqual([200, 'no-store']);
    return answer.body;
  };
  it('is whether they are signed in and have a workspace, and never which', async () => {
    expect(await ask(server.browser())).toEqual({ signedIn: false, workspace: false });
    const person = await server.person('Without Workspace');
    expect(await ask(person)).toEqual({ signedIn: true, workspace: false });
    const studio = await createWorkspace(server);
    expect(await ask(studio.owner)).toEqual({ signedIn: true, workspace: true });
    await studio.owner.post('/api/v1/auth/sign-out');
    expect(await ask(studio.owner)).toEqual({ signedIn: false, workspace: false });
  });
  it('changes at once when somebody loses their workspace', async () => {
    const studio = await createWorkspace(server);
    const leaver = await studio.add('Leaver');
    expect(await ask(leaver)).toEqual({ signedIn: true, workspace: true });
    await studio.owner.del(`${studio.url}/members/${leaver.userId}`);
    expect(await ask(leaver)).toEqual({ signedIn: true, workspace: false });
  });
});

describe('a tab left open from another account', () => {
  it('cannot act as the person who signed in since', async () => {
    const [first, second] = [await server.person('First Person'), await server.person('Second Person')];
    const as = (userId: string) => second.request('GET', '/api/v1/me', undefined, { 'x-tb-as': userId });
    expect((await as(second.userId)).status).toBe(200);
    expect((await as(first.userId)).code).toBe('unauthenticated');
    expect((await second.request('POST', '/api/v1/auth/sessions/end-others', {}, { 'x-tb-as': first.userId })).code).toBe('unauthenticated');
  });
});
