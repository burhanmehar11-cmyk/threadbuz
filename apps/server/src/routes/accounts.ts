import {
  ChangePasswordInput,
  EmailInput,
  GoogleInput,
  GoogleResult,
  Id,
  Me,
  OK,
  Ok,
  OPEN_PATH,
  PublicConfig,
  ResetPasswordInput,
  SessionList,
  SignInInput,
  SignInResult,
  SignUpInput,
  SiteSession,
  VerifyEmailInput,
} from '@threadbuz/contracts';
import { PasswordInput, TwoStepCodes, TwoStepInput, TwoStepSetup, TwoStepStartInput } from '@threadbuz/contracts';
import { sql, withUser } from '@threadbuz/db';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import type { Bridge } from '../auth/bridge.ts';
import type { Confirmation } from '../auth/confirm.ts';
import type { Sessions } from '../auth/session.ts';
import type { Config } from '../config.ts';
import type { Router } from '../http/route.ts';
import { fingerprint } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { takeShared } from '../lib/limits.ts';
import { listWorkspaces } from '../services/workspaces.ts';

export function accountRoutes(app: FastifyInstance, route: Router, { config, pool, bridge, confirm, sessions }: { config: Config; pool: pg.Pool; bridge: Bridge; confirm: Confirmation; sessions: Sessions }): void {
  const mailEnabled = config.MAIL_DRIVER !== 'none';
  const needMail = () => {
    if (!mailEnabled) throw new AppError('not_found');
  };
  /** One address can only be written to a few times an hour, whoever asks and whether or not it has an account. */
  const takeMail = (email: string) => takeShared(pool, `mail:${fingerprint(email)}`, 6, 3600);

  // Once someone has registered this stays false, so the table is not read again.
  let setup = !config.ALLOW_PUBLIC_SIGNUP && config.OWNER_EMAIL !== undefined;
  route.open('GET', '/api/v1/config', { response: PublicConfig }, async () => {
    if (setup) setup = !(await pool.query('SELECT 1 FROM auth."user" LIMIT 1')).rowCount;
    return { origin: config.APP_ORIGIN, google: config.google !== null, email: mailEnabled, publicSignup: config.ALLOW_PUBLIC_SIGNUP, setup };
  });

  // For the buttons on the public pages. Being signed out is an ordinary answer there, not an error.
  route.open('GET', '/api/v1/session', { response: SiteSession }, async ({ request }) => {
    const me = await sessions.find(request.headers);
    if (!me?.emailVerified) return { signedIn: false, workspace: false };
    const workspaces = await withUser(pool, me.userId, (db) => listWorkspaces(db, me.userId), { readOnly: true });
    return { signedIn: true, workspace: workspaces.length > 0 };
  });

  // Asked when a page opens and whenever somebody returns to it, so this is where a session in use is extended.
  route.user('GET', '/api/v1/me', { response: Me, renews: true }, async ({ me }) => ({
    user: { id: me.userId, email: me.email, name: me.name, emailVerified: me.emailVerified, mfaEnabled: me.mfaEnabled },
    workspaces: await withUser(pool, me.userId, (db) => listWorkspaces(db, me.userId), { readOnly: true }),
    canCreateWorkspace: config.mayCreateWorkspace(me.email),
    ...(config.OWNER_EMAIL !== undefined && me.email.toLowerCase() === config.OWNER_EMAIL ? { operator: true } : {}),
    ...(config.OWNER_EMAIL !== undefined && me.email.toLowerCase() === config.OWNER_EMAIL ? { operator: true } : {}),
  }));

  route.open('POST', '/api/v1/auth/sign-in', { body: SignInInput, response: SignInResult }, async ({ request, reply, body }) => {
    needMail();
    // Slows guessing against one account from many addresses. High enough that a person never meets it.
    await takeShared(pool, `signin:${fingerprint(body.email)}`, 30, 900);
    const result = await bridge.call<{ twoFactorRedirect?: boolean }>(request, reply, 'POST', '/sign-in/email', {
      body: { email: body.email, password: body.password, rememberMe: body.remember },
    });
    return { next: result.twoFactorRedirect ? ('two_factor' as const) : ('done' as const) };
  });

  const code = (body: { code: string }) => body.code.replace(/[\s-]/g, '');
  // The second step. Which account it is about stands in a short-lived cookie that the first step set.
  route.open('POST', '/api/v1/auth/two-step', { body: TwoStepInput, response: Ok }, async ({ request, reply, body }) => {
    if (body.recovery) await bridge.call(request, reply, 'POST', '/two-factor/verify-backup-code', { body: { code: body.code.trim() } });
    else await bridge.call(request, reply, 'POST', '/two-factor/verify-totp', { body: { code: code(body) } });
    return OK;
  });
  route.user('POST', '/api/v1/auth/two-step/start', { body: TwoStepStartInput, response: TwoStepSetup }, async ({ request, reply, body, me }) => {
    await confirm(me, body.password);
    const { totpURI, backupCodes } = await bridge.call<{ totpURI: string; backupCodes: string[] }>(request, reply, 'POST', '/two-factor/enable', { body: body.password ? { password: body.password } : {} });
    return { uri: totpURI, secret: new URL(totpURI).searchParams.get('secret') ?? '', codes: backupCodes };
  });
  route.user('POST', '/api/v1/auth/two-step/confirm', { body: TwoStepInput, response: Ok }, async ({ request, reply, body, me }) => {
    await takeShared(pool, `code:${me.userId}`, 20, 900);
    await bridge.call(request, reply, 'POST', '/two-factor/verify-totp', { body: { code: code(body) } });
    return OK;
  });
  route.user('POST', '/api/v1/auth/two-step/codes', { body: PasswordInput, response: TwoStepCodes }, async ({ request, reply, body, me }) => {
    await confirm(me, body.password);
    const { backupCodes } = await bridge.call<{ backupCodes: string[] }>(request, reply, 'POST', '/two-factor/generate-backup-codes', { body: { password: body.password } });
    return { codes: backupCodes };
  });
  route.user('POST', '/api/v1/auth/two-step/off', { body: PasswordInput, response: Ok }, async ({ request, reply, body, me }) => {
    await confirm(me, body.password);
    await bridge.call(request, reply, 'POST', '/two-factor/disable', { body: { password: body.password } });
    return OK;
  });

  // The answer never says whether the address already has an account. Its owner is told by mail.
  route.open('POST', '/api/v1/auth/sign-up', { body: SignUpInput, response: Ok }, async ({ request, reply, body }) => {
    needMail();
    await takeMail(body.email);
    await bridge.call(request, reply, 'POST', '/sign-up/email', { body: { name: body.name, email: body.email, password: body.password }, invite: body.inviteToken });
    return OK;
  });

  route.open('POST', '/api/v1/auth/verification', { body: EmailInput, response: Ok }, async ({ request, reply, body }) => {
    needMail();
    await takeMail(body.email);
    await bridge.call(request, reply, 'POST', '/send-verification-email', { body: { email: body.email } });
    return OK;
  });

  route.open('POST', '/api/v1/auth/verify', { body: VerifyEmailInput, response: Ok }, async ({ request, reply, body }) => {
    await bridge.call(request, reply, 'GET', `/verify-email?token=${encodeURIComponent(body.token)}`);
    return OK;
  });

  route.open('POST', '/api/v1/auth/recovery', { body: EmailInput, response: Ok }, async ({ request, reply, body }) => {
    needMail();
    await takeMail(body.email);
    await bridge.call(request, reply, 'POST', '/request-password-reset', { body: { email: body.email } });
    return OK;
  });

  route.open('POST', '/api/v1/auth/reset', { body: ResetPasswordInput, response: Ok }, async ({ request, reply, body }) => {
    await bridge.call(request, reply, 'POST', '/reset-password', { body: { token: body.token, newPassword: body.password } });
    return OK;
  });

  route.open('POST', '/api/v1/auth/google', { body: GoogleInput, response: GoogleResult }, async ({ request, reply, body }) => {
    if (!config.google) throw new AppError('not_found');
    const { url } = await bridge.call<{ url: string }>(request, reply, 'POST', '/sign-in/social', {
      body: { provider: 'google', callbackURL: OPEN_PATH, errorCallbackURL: '/signin', disableRedirect: true },
      invite: body.inviteToken,
    });
    return { url };
  });

  // The one address of the sign-in library that is reachable from outside, because Google sends people to it.
  if (config.google) {
    app.get('/api/auth/callback/google', async (request, reply) => {
      const query = request.url.includes('?') ? request.url.slice(request.url.indexOf('?')) : '';
      const response = await bridge.send(request, 'GET', `/callback/google${query}`);
      const location = response.headers.get('location');
      const cookies = response.headers.getSetCookie();
      if (cookies.length) reply.header('set-cookie', cookies);
      return reply.redirect(location && new URL(location, config.APP_ORIGIN).origin === config.APP_ORIGIN ? location : '/signin?error=google_failed', 302);
    });
  }

  // Needs the page's own session, so a tab from an earlier account cannot sign out the person who came after.
  route.user('POST', '/api/v1/auth/sign-out', { response: Ok }, async ({ request, reply }) => {
    await bridge.call(request, reply, 'POST', '/sign-out');
    return OK;
  });

  route.user('POST', '/api/v1/auth/password', { body: ChangePasswordInput, response: Ok }, async ({ request, reply, body, me }) => {
    await takeShared(pool, `password:${me.userId}`, 10, 900);
    await bridge.call(request, reply, 'POST', '/change-password', { body: { currentPassword: body.current, newPassword: body.password, revokeOtherSessions: true } });
    return OK;
  });

  // Whoever is the only owner of a workspace hands it over or deletes it first.
  route.user('POST', '/api/v1/auth/close', { body: TwoStepStartInput, response: Ok }, async ({ me, body }) => {
    await confirm(me, body.password);
    await withUser(pool, me.userId, (db) => db.exec(sql`SELECT authz.close_account()`));
    return OK;
  });

  route.user('GET', '/api/v1/auth/sessions', { response: SessionList }, async ({ me }) => {
    const sessions = await pool.query<{ id: string; createdAt: string; lastActiveAt: string; userAgent: string | null }>(
      `SELECT id, "createdAt", "updatedAt" AS "lastActiveAt", "userAgent" FROM auth.session WHERE "userId" = $1 AND "expiresAt" > now() ORDER BY "updatedAt" DESC LIMIT 100`,
      [me.userId],
    );
    const accounts = await pool.query<{ provider: string }>(`SELECT "providerId" AS provider FROM auth.account WHERE "userId" = $1`, [me.userId]);
    const has = (provider: string) => accounts.rows.some((row) => row.provider === provider);
    return { sessions: sessions.rows.map((row) => ({ ...row, current: row.id === me.sessionId })), hasPassword: has('credential'), google: has('google') };
  });

  route.user('DELETE', '/api/v1/auth/sessions/:id', { params: z.object({ id: Id }), response: Ok }, async ({ me, params }) => {
    const { rowCount } = await pool.query(`DELETE FROM auth.session WHERE id = $1 AND "userId" = $2`, [params.id, me.userId]);
    if (!rowCount) throw new AppError('not_found');
    return OK;
  });

  route.user('POST', '/api/v1/auth/sessions/end-others', { response: Ok }, async ({ me }) => {
    await pool.query(`DELETE FROM auth.session WHERE "userId" = $1 AND id <> $2`, [me.userId, me.sessionId]);
    return OK;
  });
}
