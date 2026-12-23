import { InviteToken, PASSWORD_MAX, PASSWORD_MIN } from '@threadbuz/contracts';
import { withoutTenant } from '@threadbuz/db';
import { betterAuth } from 'better-auth';
import { addOAuthServerContext, APIError, createAuthMiddleware, getOAuthState } from 'better-auth/api';
import { twoFactor } from 'better-auth/plugins/two-factor';
import type { FastifyBaseLogger } from 'fastify';
import type pg from 'pg';
import type { Config } from '../config.ts';
import { digest, fingerprint, type Sealer } from '../lib/crypto.ts';
import { enqueue } from '../lib/outbox.ts';

export interface StaffAuthDeps {
  config: Config;
  /** Ordinary application pool. */
  pool: pg.Pool;
  /** Same role with `auth` as its schema. The library writes unqualified table names. */
  authPool: pg.Pool;
  sealer: Sealer;
  log: FastifyBaseLogger;
  background: (task: Promise<unknown>) => void;
}

export const CLIENT_IP_HEADER = 'x-tb-client-ip';
export const INVITE_HEADER = 'x-tb-invite';

/** Library messages can quote an address or a link. Neither belongs in a log. */
export const redact = (text: string) => text.replace(/[^\s@"'<>]+@[^\s@"'<>]+/g, '[email]').replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1');

export function createStaffAuth({ config, pool, authPool, sealer, log, background }: StaffAuthDeps) {
  /** While registration is closed, an account needs an open invitation sent to that same address, or is the owner's. */
  const mayRegister = async (tokenDigest: string | null, email: string | undefined): Promise<boolean> => {
    if (config.ALLOW_PUBLIC_SIGNUP) return true;
    if (!email) return false;
    // The owner registers once. Later attempts are answered like anyone else's, so they do not confirm the address.
    if (config.mayCreateWorkspace(email) && !(await authPool.query('SELECT 1 FROM "user" WHERE email = $1', [email.toLowerCase()])).rowCount) return true;
    if (!tokenDigest) return false;
    const { rows } = await pool.query<{ email: string; state: string }>('SELECT email, state FROM authz.peek_invite($1)', [Buffer.from(tokenDigest, 'hex')]);
    return rows[0]?.state === 'open' && rows[0].email === email.toLowerCase();
  };
  const mail = (kind: string, unique: string, email: string, name: string, secret?: string) =>
    withoutTenant(pool, (db) => enqueue(db, sealer, { queue: 'auth', kind, dedupeKey: `${kind}:${fingerprint(unique)}`, data: { email, name }, ...(secret === undefined ? {} : { secret }) }));

  return betterAuth({
    appName: 'ThreadBuz',
    baseURL: config.APP_ORIGIN,
    basePath: '/api/auth',
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: [config.APP_ORIGIN],
    database: authPool,
    telemetry: { enabled: false },
    logger: {
      level: 'warn',
      disableColors: true,
      log: (level, message) => log[level === 'debug' ? 'debug' : level === 'info' ? 'info' : level === 'error' ? 'error' : 'warn']({ source: 'auth' }, redact(String(message))),
    },
    onAPIError: { errorURL: `${config.APP_ORIGIN}/signin` },
    emailAndPassword: {
      enabled: config.MAIL_DRIVER !== 'none',
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
      requireEmailVerification: true,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      sendResetPassword: ({ user, token }) => mail('auth.reset', token, user.email, user.name, token),
      onExistingUserSignUp: ({ user }) => mail('auth.exists', `${user.id}:${Math.floor(Date.now() / 600_000)}`, user.email, user.name),
      // The reset link proved the mailbox, so an account that was never confirmed is confirmed now.
      // Whoever registered it first has just lost their password and every session.
      onPasswordReset: async ({ user }) => {
        if (!user.emailVerified) await authPool.query('UPDATE "user" SET "emailVerified" = true, "updatedAt" = now() WHERE id = $1', [user.id]);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      expiresIn: 24 * 3600,
      sendVerificationEmail: ({ user, token }) => mail('auth.verify', token, user.email, user.name, token),
    },
    ...(config.google
      ? {
          socialProviders: {
            google: {
              ...config.google,
              prompt: 'select_account' as const,
              includeGrantedScopes: false,
              // A Google account whose own address is unconfirmed gets a confirmation mail like anyone else.
              requireEmailVerification: true,
              // Profile pictures stay on Google. Loading one would tell Google who reads which message.
              mapProfileToUser: () => ({ image: null as unknown as string }),
            },
          },
        }
      : {}),
    account: {
      // Google joins an existing account only when that account's address was already confirmed here.
      accountLinking: { enabled: true, requireLocalEmailVerified: true, allowDifferentEmails: false },
    },
    user: {
      validateUserInfo: async ({ user, source }) => {
        if (source.method !== 'oauth' || source.action !== 'create-user') return undefined;
        // Without mail nobody could ever confirm it, and it would block whoever really has that address.
        if (!user.emailVerified && config.MAIL_DRIVER === 'none') return { error: 'email_not_verified' };
        const context = (await getOAuthState())?.serverContext as { inviteDigest?: unknown } | undefined;
        const tokenDigest = typeof context?.inviteDigest === 'string' ? context.inviteDigest : null;
        return (await mayRegister(tokenDigest, user.email)) ? undefined : { error: 'invite_required' };
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-up/email' && ctx.path !== '/sign-in/social') return;
        const token = InviteToken.safeParse(ctx.headers?.get(INVITE_HEADER));
        const tokenDigest = token.success ? digest(token.data).toString('hex') : null;
        if (ctx.path === '/sign-in/social') {
          // Kept on the server until Google sends the person back.
          if (tokenDigest) await addOAuthServerContext({ inviteDigest: tokenDigest });
          return;
        }
        const email = (ctx.body as { email?: string } | undefined)?.email;
        if (!(await mayRegister(tokenDigest, email))) throw new APIError('FORBIDDEN', { code: 'invite_required', message: 'invite_required' });
      }),
    },
    databaseHooks: {
      account: {
        // Sign-in needs Google's answer once. Tokens that could be used again are never stored.
        create: { before: async (account) => ({ data: withoutTokens(account) }) },
        update: { before: async (account) => ({ data: withoutTokens(account) }) },
      },
    },
    session: { expiresIn: 30 * 24 * 3600, updateAge: 24 * 3600, freshAge: 15 * 60, cookieCache: { enabled: false } },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 200,
      // Per address. High enough for one office behind one connection; accounts have their own limits.
      customRules: {
        '/sign-in/email': { window: 60, max: config.AUTH_ATTEMPTS_PER_MINUTE },
        '/sign-in/social': { window: 60, max: config.AUTH_ATTEMPTS_PER_MINUTE },
        '/sign-up/email': { window: 60, max: config.AUTH_ATTEMPTS_PER_MINUTE },
        '/request-password-reset': { window: 60, max: config.AUTH_ATTEMPTS_PER_MINUTE },
        '/send-verification-email': { window: 60, max: config.AUTH_ATTEMPTS_PER_MINUTE },
        '/two-factor/*': { window: 60, max: config.AUTH_ATTEMPTS_PER_MINUTE },
        '/change-password': { window: 60, max: config.AUTH_ATTEMPTS_PER_MINUTE },
      },
    },
    advanced: {
      cookiePrefix: 'tb',
      useSecureCookies: config.secureCookies,
      database: { generateId: 'uuid' },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      backgroundTasks: { handler: background },
    },
    plugins: [twoFactor({ issuer: 'ThreadBuz', allowPasswordless: true })],
  });
}

const withoutTokens = <T extends Record<string, unknown>>(account: T): T => {
  const next: Record<string, unknown> = { ...account };
  for (const key of ['accessToken', 'refreshToken', 'idToken', 'accessTokenExpiresAt', 'refreshTokenExpiresAt']) if (key in next) next[key] = null;
  return next as T;
};

export type StaffAuth = ReturnType<typeof createStaffAuth>;
