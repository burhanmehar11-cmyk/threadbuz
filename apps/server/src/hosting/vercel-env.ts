import { hkdfSync } from 'node:crypto';

type Env = Record<string, string | undefined>;

const isLocal = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
/** A value copied from .env.example describes a development machine and means nothing on a host. */
const real = (value: string | undefined): string | undefined => {
  if (!value || /^(generate_|dev_only$|changeme$|secret$)/.test(value)) return undefined;
  const url = URL.parse(value);
  return url?.hostname && isLocal(url.hostname) ? undefined : value;
};

/** Independent values from one root, so the owner has one secret to create and keep. */
export const derive = (root: string, label: string): string => Buffer.from(hkdfSync('sha256', root, 'threadbuz', label, 32)).toString('base64url');

/** The one address people use. Requests from any other origin are refused, so previews get their own. */
export function originOn(env: Env): string | undefined {
  const own = env.VERCEL_ENV === 'production' ? (real(env.APP_ORIGIN) ?? env.VERCEL_PROJECT_PRODUCTION_URL) : (env.VERCEL_BRANCH_URL ?? env.VERCEL_URL);
  return own ? (own.startsWith('https://') ? own : `https://${own}`) : undefined;
}

/**
 * Turns what Vercel and its database integrations provide into this server's settings.
 * Anything set on purpose wins. Development values are ignored rather than trusted.
 */
export function fromVercel(env: Env): Env {
  const root = real(env.BETTER_AUTH_SECRET);
  return {
    ...env,
    APP_ENV: env.VERCEL_ENV === 'production' ? 'production' : 'staging',
    APP_ORIGIN: originOn(env),
    // Vercel replaces X-Forwarded-For on every request, so nobody outside can forge it.
    TRUST_PROXY: 'all',
    DATABASE_POOL_MAX: env.DATABASE_POOL_MAX ?? '5',
    BETTER_AUTH_SECRET: root,
    REVIEW_AUTH_SECRET: real(env.REVIEW_AUTH_SECRET) ?? (root && derive(root, 'review-auth')),
    OUTBOX_SECRET: real(env.OUTBOX_SECRET) ?? (root && derive(root, 'outbox')),
    MAIL_DRIVER: env.RESEND_API_KEY ? 'resend' : 'none',
  };
}
