import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Environment contract. Production rules apply unless APP_ENV says otherwise, so a server started
 * with missing settings refuses to run instead of running unsafely.
 */
const EXAMPLE_VALUES = new Set(['generate_locally', 'generate_separately', 'generate_third_value', 'dev_only', 'changeme', 'secret']);
/** The sender in .env.example. No provider sends for it. */
const LOCAL_SENDER = /[@.]localhost>?$/i;
export const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');
const addresses = (form: RegExp) =>
  z.string().default('').transform((value) => value.split(',').map((item) => item.trim()).filter(Boolean)).refine((list) => list.every((item) => form.test(item)), 'is not a list of such addresses');
const secret = z.string().min(32, 'must be at least 32 characters. Run pnpm setup:local').refine((value) => !EXAMPLE_VALUES.has(value), 'is an example value');
const dsn = (role: string) =>
  z.url({ protocol: /^postgres(ql)?$/ }).refine((value) => URL.parse(value)?.username === role, `must connect as the ${role} role`);

const Env = z.object({
  APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('production'),
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).refine((value) => URL.parse(value)?.origin === value, 'must be an origin without a path or trailing slash'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  /** Addresses or subnets of the reverse proxy whose X-Forwarded-For header can be believed. `all` when the platform always sets it. */
  TRUST_PROXY: z.string().default(''),
  LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  WEB_ROOT: z.string().default(path.join(REPO_ROOT, 'apps/web/dist')),

  DATABASE_URL: dsn('app'),
  WORKER_DATABASE_URL: dsn('worker'),
  REVIEW_DATABASE_URL: dsn('review_portal'),
  OPS_DATABASE_URL: dsn('ops_reader'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(100).default(20),

  BETTER_AUTH_SECRET: secret,
  REVIEW_AUTH_SECRET: secret,
  OUTBOX_SECRET: secret,

  /** Google sign-in is offered only when both are set. The secret is never sent to a browser. */
  GOOGLE_CLIENT_ID: z.string().regex(/\.apps\.googleusercontent\.com$/, 'must end in .apps.googleusercontent.com').optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(10).optional(),

  /** Sign-in, sign-up and recovery requests per minute from one address. */
  AUTH_ATTEMPTS_PER_MINUTE: z.coerce.number().int().min(1).default(30),
  /** Messages, edits and deletions one person can make in ten seconds. */
  MESSAGE_BURST: z.coerce.number().int().min(1).default(20),

  /** `none` turns off everything that needs a confirmation mail and leaves Google as the way in. */
  MAIL_DRIVER: z.enum(['mailpit', 'resend', 'none']),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().default(1025),
  MAIL_FROM: z.string().min(3).default('ThreadBuz <no-reply@threadbuz.localhost>'),
  RESEND_API_KEY: z.string().optional(),
  RESEND_API_URL: z.url().default('https://api.resend.com'),
  /** Messages per UTC day across all kinds. Sign-in and recovery mail keep a reserved share. */
  MAIL_DAILY_LIMIT: z.coerce.number().int().positive().default(100),
  MAIL_AUTH_RESERVE: z.coerce.number().int().min(0).default(40),

  /** `local` keeps pictures in FILE_ROOT on this machine. `database` keeps them in PostgreSQL, for hosts without a disk that lasts. */
  FILE_DRIVER: z.enum(['local', 'database', 's3']).default('local'),
  /** `s3` keeps them in a private bucket of an S3-compatible service. What was stored in the database before stays readable. */
  S3_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/).optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  FILE_ROOT: z.string().default('./var/private'),
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1).max(52_428_800).default(10_485_760),
  /** The most all workspaces together may store. Without it only each workspace's plan counts. */
  STORAGE_LIMIT_BYTES: z.coerce.number().int().positive().optional(),

  /** How long a client can answer a request. */
  REVIEW_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  /** When a client who hasn't answered is reminded, once. 0 turns reminders off. */
  REVIEW_REMINDER_HOURS: z.coerce.number().int().min(0).max(720).default(48),

  BILLING_DRIVER: z.enum(['manual', 'fixture']).default('manual'),
  BILLING_WEBHOOK_SECRET: z.string().optional(),
  ALLOW_PUBLIC_SIGNUP: flag.default(false),
  /** May register and create workspaces while registration is closed. Everyone else needs an invitation. */
  OWNER_EMAIL: z.string().trim().toLowerCase().pipe(z.email()).optional(),
  ENABLE_WEB_PUSH: flag.default(false),
  /** Calls at all. Each workspace switches them on for itself. */
  ENABLE_MEDIA_CALLS: flag.default(false),
  /** Every browser sends to every other one, so a home connection sets the limit. */
  CALL_PEOPLE: z.coerce.number().int().min(2).max(8).default(4),
  /** Tells a browser its own public address. Without it calls work only where browsers reach each other anyway. */
  CALL_STUN_URLS: addresses(/^stuns?:\S+$/),
  /** A relay for networks that let nothing else through. Its traffic costs money, so it stays off until both are set. */
  CALL_TURN_URLS: addresses(/^turns?:\S+$/),
  CALL_TURN_SECRET: z.string().min(16).optional(),
  /** What may go through the relay per workspace and month. Afterwards calls go on without one. */
  CALL_RELAY_BYTES: z.coerce.number().int().min(0).default(10_737_418_240),
  /** Who makes a short answer from what a search found. `local` picks sentences on this server and costs nothing. */
  ASSIST_DRIVER: z.enum(['none', 'local']).default('none'),
  /** What a workspace may have read for it per month. */
  ASSIST_MONTHLY_CHARACTERS: z.coerce.number().int().min(0).default(2_000_000),
  /** Lets apps live on this machine, for trying them out. Never outside development. */
  HOOKS_ALLOW_LOCAL: flag.default(false),
  REQUIRE_PRIVILEGED_MFA: flag.default(false),
  /** How long a workspace whose owner deleted it can still be brought back by the operator. Nobody can open it meanwhile. */
  DELETION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(30).max(3650).default(365),
  EVENT_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(14),
});

export type Config = ReturnType<typeof loadConfig>;

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Configuration is not valid:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export function loadConfig(source: Record<string, string | undefined> = process.env) {
  // An empty line in .env means "not set".
  const given = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined && value !== ''));
  const parsed = Env.safeParse(given);
  // Only names and rules are printed. A rejected value could be a mistyped secret.
  if (!parsed.success) throw new ConfigError(parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`));
  const env = parsed.data;
  const hosted = env.APP_ENV === 'staging' || env.APP_ENV === 'production';
  const origin = new URL(env.APP_ORIGIN);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) || origin.hostname.endsWith('.localhost');

  const problems: string[] = [];
  const secrets = [env.BETTER_AUTH_SECRET, env.REVIEW_AUTH_SECRET, env.OUTBOX_SECRET];
  if (new Set(secrets).size !== secrets.length) problems.push('BETTER_AUTH_SECRET, REVIEW_AUTH_SECRET and OUTBOX_SECRET must all be different');
  if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) problems.push('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together');
  if (env.MAIL_DRIVER === 'none' && !env.GOOGLE_CLIENT_ID) problems.push('MAIL_DRIVER=none needs Google sign-in, otherwise nobody can sign in');
  if (env.MAIL_DRIVER === 'resend' && !env.RESEND_API_KEY) problems.push('RESEND_API_KEY is required when MAIL_DRIVER=resend');
  if (env.BILLING_DRIVER === 'fixture' && (env.BILLING_WEBHOOK_SECRET?.length ?? 0) < 32) {
    problems.push('BILLING_WEBHOOK_SECRET of at least 32 characters is required when BILLING_DRIVER=fixture');
  }
  if (env.FILE_DRIVER === 's3') for (const key of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) if (!env[key]) problems.push(`${key} is required when FILE_DRIVER=s3`);
  if (Boolean(env.CALL_TURN_URLS.length) !== Boolean(env.CALL_TURN_SECRET)) problems.push('CALL_TURN_URLS and CALL_TURN_SECRET must be set together');
  if (env.MAIL_AUTH_RESERVE > env.MAIL_DAILY_LIMIT) problems.push('MAIL_AUTH_RESERVE cannot exceed MAIL_DAILY_LIMIT');
  if (hosted) {
    if (env.HOOKS_ALLOW_LOCAL) problems.push('HOOKS_ALLOW_LOCAL is for development only');
    if (origin.protocol !== 'https:') problems.push('APP_ORIGIN must use https outside development');
    if (local) problems.push('APP_ORIGIN cannot be a localhost address outside development');
    if (env.MAIL_DRIVER === 'mailpit') problems.push('MAIL_DRIVER=mailpit is a development mail viewer');
    if (env.MAIL_DRIVER === 'resend' && LOCAL_SENDER.test(env.MAIL_FROM)) problems.push('MAIL_FROM must be a sender address that the mail provider has confirmed');
    if (env.FILE_DRIVER === 's3' && env.S3_ENDPOINT && !env.S3_ENDPOINT.startsWith('https:')) problems.push('S3_ENDPOINT must use https outside development');
    if (env.BILLING_DRIVER === 'fixture') problems.push('BILLING_DRIVER=fixture is for tests');
    for (const key of ['DATABASE_URL', 'WORKER_DATABASE_URL', 'REVIEW_DATABASE_URL', 'OPS_DATABASE_URL'] as const) {
      const { password } = new URL(env[key]);
      if (EXAMPLE_VALUES.has(decodeURIComponent(password)) || password.length < 16) problems.push(`${key} needs a generated password of at least 16 characters`);
    }
  } else if (!local) problems.push('APP_ORIGIN must be a localhost address in development and test');
  if (problems.length) throw new ConfigError(problems);

  return {
    ...env,
    FILE_ROOT: path.resolve(REPO_ROOT, env.FILE_ROOT),
    hosted,
    secureCookies: origin.protocol === 'https:',
    host: origin.host,
    google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } : null,
    /** Who can start a workspace without an invitation. The address must also be confirmed. */
    mayCreateWorkspace: (email: string) => env.ALLOW_PUBLIC_SIGNUP || (env.OWNER_EMAIL !== undefined && email.toLowerCase() === env.OWNER_EMAIL),
    trustProxy: env.TRUST_PROXY === 'all' ? true : env.TRUST_PROXY ? env.TRUST_PROXY.split(',').map((item) => item.trim()) : false,
  };
}
