import { hkdfSync } from 'node:crypto';
import { LOGIN_ROLES, type LoginRole } from '@threadbuz/db';
import { ConfigError, loadConfig, type Config } from '../config.ts';

type Env = Record<string, string | undefined>;

const isLocal = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
/** A setting as its owner meant it. Values copied from .env.example describe a development machine and mean nothing on Vercel. */
const real = (env: Env, key: string): string | undefined => {
  const value = env[key]?.trim().replace(/^(["'])(.*)\1$/, '$2');
  if (!value || /^(generate_|dev_only$|changeme$|secret$)/.test(value)) return undefined;
  const url = URL.parse(value);
  return env.VERCEL && url?.hostname && isLocal(url.hostname) ? undefined : value;
};
/** These settings are typed by hand or named by an integration. If only one value has the right form, its name does not matter. */
const byForm = (env: Env, form: RegExp): string | undefined => {
  const found = new Set(Object.keys(env).map((key) => real(env, key)).filter((value) => value !== undefined && form.test(value)));
  return found.size === 1 ? [...found][0] : undefined;
};

/** Independent values from one root, so nobody has to create, copy and keep each of them. */
export const derive = (root: string, label: string): string => Buffer.from(hkdfSync('sha256', root, 'threadbuz', label, 32)).toString('base64url');

/** The one address people use. Requests from any other origin are refused, so previews get their own. */
export function originOn(env: Env): string | undefined {
  const own = env.VERCEL_ENV === 'production' ? (real(env, 'APP_ORIGIN') ?? env.VERCEL_PROJECT_PRODUCTION_URL) : (env.VERCEL_BRANCH_URL ?? env.VERCEL_URL);
  return own ? (own.startsWith('https://') ? own : `https://${own}`) : undefined;
}

export interface ConnectedDatabase {
  adminUrl: string;
  urls: Record<LoginRole, string>;
}
const DATABASE = /^postgres(ql)?:\/\/[^/@:]+:[^/@]+@[^/]+\/[^/?]+/;
/** Direct connections first: signals between people and session settings do not pass through a pooler. */
const DATABASE_NAMES = ['ADMIN_DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL', 'POSTGRES_URL'];
/** Neon's pooled address differs from the direct one by this ending alone. */
const directHost = (host: string) => host.replace(/^(ep-[a-z0-9-]+)-pooler\./, '$1.');

function connectionString(env: Env): string | undefined {
  const usable = (key: string) => {
    const value = real(env, key);
    return value && DATABASE.test(value) && URL.canParse(value) ? value : undefined;
  };
  for (const key of DATABASE_NAMES) if (usable(key)) return usable(key);
  // An integration can put a prefix of the owner's choice before its names.
  const others = Object.keys(env).filter((key) => usable(key)).sort((a, b) => Number(/UNPOOLED|NON_POOLING|DIRECT/.test(b)) - Number(/UNPOOLED|NON_POOLING|DIRECT/.test(a)));
  const hosts = new Set(others.map((key) => directHost(new URL(usable(key)!).hostname)));
  return hosts.size === 1 ? usable(others[0]!) : undefined;
}

/**
 * The database an integration such as Neon connected, with one login per role derived from the login it provides.
 * Null when there is none, or when the owner set a login for every role by hand.
 */
export function databaseOn(env: Env): ConnectedDatabase | null {
  if (URL.parse(real(env, 'DATABASE_URL') ?? '')?.username === 'app') return null;
  const given = connectionString(env);
  if (!given) return null;
  const admin = new URL(given);
  admin.hostname = directHost(admin.hostname);
  const mode = admin.searchParams.get('sslmode');
  // Encrypted, and only to the server the certificate names. What else a provider adds is for other drivers.
  admin.search = `sslmode=${mode === 'disable' || mode === 'no-verify' ? mode : 'verify-full'}`;
  const password = decodeURIComponent(admin.password);
  const loginAs = (role: LoginRole) => {
    const url = new URL(admin);
    url.username = role;
    url.password = derive(password, `database:${role}`);
    return url.toString();
  };
  return { adminUrl: admin.toString(), urls: Object.fromEntries(LOGIN_ROLES.map((role) => [role, loginAs(role)])) as ConnectedDatabase['urls'] };
}

/** Letters need a service and a sender it has confirmed. With one of the two alone every letter would be refused, and invitations would no longer offer a link to copy. */
const mail = (env: Env) => ({ key: Boolean(real(env, 'RESEND_API_KEY')), from: /@(?!(.*\.)?localhost>?$)/i.test(real(env, 'MAIL_FROM') ?? '') });
/** For the build's log, when email was meant to be on and isn't. */
export function mailHint(env: Env): string | null {
  const { key, from } = mail(env);
  return key === from ? null : `Email stays off, because ${key ? 'MAIL_FROM' : 'RESEND_API_KEY'} is missing. Set both: the key of a Resend account, and a sender address that it has confirmed, such as ThreadBuz <hello@example.com>.`;
}

/**
 * Turns what Vercel and its database integrations provide into this server's settings.
 * Anything set on purpose wins. Development values are ignored rather than trusted.
 */
export function fromVercel(env: Env): Env {
  const database = databaseOn(env);
  const { key, from } = mail(env);
  const root = real(env, 'BETTER_AUTH_SECRET') ?? (database ? derive(decodeURIComponent(new URL(database.adminUrl).password), 'staff-auth') : undefined);
  return {
    ...env,
    APP_ENV: env.VERCEL_ENV === 'production' ? 'production' : 'staging',
    APP_ORIGIN: originOn(env),
    // Vercel replaces X-Forwarded-For on every request, so nobody outside can forge it.
    TRUST_PROXY: 'all',
    DATABASE_URL: database?.urls.app ?? real(env, 'DATABASE_URL'),
    WORKER_DATABASE_URL: database?.urls.worker ?? real(env, 'WORKER_DATABASE_URL'),
    REVIEW_DATABASE_URL: database?.urls.review_portal ?? real(env, 'REVIEW_DATABASE_URL'),
    OPS_DATABASE_URL: database?.urls.ops_reader ?? real(env, 'OPS_DATABASE_URL'),
    DATABASE_POOL_MAX: env.DATABASE_POOL_MAX || '5',
    BETTER_AUTH_SECRET: root,
    REVIEW_AUTH_SECRET: real(env, 'REVIEW_AUTH_SECRET') ?? (root && derive(root, 'review-auth')),
    OUTBOX_SECRET: real(env, 'OUTBOX_SECRET') ?? (root && derive(root, 'outbox')),
    OWNER_EMAIL: real(env, 'OWNER_EMAIL'),
    GOOGLE_CLIENT_ID: real(env, 'GOOGLE_CLIENT_ID') ?? byForm(env, /^[\w-]+\.apps\.googleusercontent\.com$/),
    GOOGLE_CLIENT_SECRET: real(env, 'GOOGLE_CLIENT_SECRET') ?? byForm(env, /^GOCSPX-[\w-]+$/),
    MAIL_DRIVER: key && from ? 'resend' : 'none',
    MAIL_FROM: real(env, 'MAIL_FROM'),
    // A function has no disk that lasts, takes requests of up to 4.5 MB, and a free database holds half a gigabyte.
    // A bucket of one's own takes over as soon as its four settings are there.
    FILE_DRIVER: ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].every((name) => real(env, name)) ? 's3' : 'database',
    MAX_UPLOAD_BYTES: real(env, 'MAX_UPLOAD_BYTES') ?? '4194304',
    // Browsers talk to each other directly, so this costs nothing. The free address service only tells them how they are reached.
    ENABLE_WEB_PUSH: real(env, 'ENABLE_WEB_PUSH') ?? 'true',
    ENABLE_MEDIA_CALLS: real(env, 'ENABLE_MEDIA_CALLS') ?? 'true',
    CALL_STUN_URLS: real(env, 'CALL_STUN_URLS') ?? 'stun:stun.cloudflare.com:3478',
    STORAGE_LIMIT_BYTES: real(env, 'STORAGE_LIMIT_BYTES') ?? '300000000',
  };
}

/** What the owner still has to do, by topic. Names and rules only, never a value: anyone who opens the site can read it. */
export type Steps = Partial<Record<'database' | 'signin' | 'owner' | 'settings', string>>;

/** The settings of this deployment, or what is missing in them. */
export function configOn(env: Env): { config: Config | null; steps: Steps } {
  const settings = fromVercel(env);
  const steps: Steps = {};
  if (!settings.DATABASE_URL) {
    const several = Object.keys(env).some((key) => DATABASE.test(real(env, key) ?? ''));
    steps.database = several
      ? 'More than one PostgreSQL database is connected. Set DATABASE_URL to the one ThreadBuz should use.'
      : 'Connect an empty PostgreSQL database for the Production environment. In Vercel, open this project, then Storage, then Create Database, and choose Neon.';
  }
  if (!settings.GOOGLE_CLIENT_ID && !settings.GOOGLE_CLIENT_SECRET && settings.MAIL_DRIVER === 'none') {
    steps.signin = `Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET for the Production environment.${settings.APP_ORIGIN ? ` In Google Cloud, allow the redirect address ${settings.APP_ORIGIN}/api/auth/callback/google.` : ''}`;
  }
  if (Object.keys(steps).length) return { config: null, steps };
  try {
    return { config: loadConfig(settings), steps };
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return { config: null, steps: { settings: `${error.problems.join('. ')}.` } };
  }
}

/**
 * What the public pages of this deployment may offer. Signing in is offered as soon as it works and never before. Search
 * engines may list the finished pages of production, under the address people use, unless the owner says no.
 */
export function siteOn(env: Env): Env {
  const { config } = configOn(env);
  const live = config !== null && env.VERCEL_ENV === 'production';
  return {
    APP_ORIGIN: originOn(env),
    PUBLIC_SITE_ORIGIN: real(env, 'PUBLIC_SITE_ORIGIN') ?? (live ? originOn(env) : undefined),
    SITE_MODE: config ? (real(env, 'SITE_MODE') ?? 'pilot') : 'preview',
    MARKETING_INDEXABLE: live ? (real(env, 'MARKETING_INDEXABLE') ?? 'true') : 'false',
  };
}

/** Until someone has an account, registration is closed to everybody, so the first person has to be named. */
export const ownerStep = (env: Env): Steps =>
  real(env, 'OWNER_EMAIL') || env.ALLOW_PUBLIC_SIGNUP === 'true' ? {} : { owner: 'Set OWNER_EMAIL to the address you will sign in with. Only that address can create the first workspace.' };
