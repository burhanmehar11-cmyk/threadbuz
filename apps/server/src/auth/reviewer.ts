import { createHmac, hkdfSync, randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { Id } from '@threadbuz/contracts';
import { uuidv7 } from '@threadbuz/db';
import { betterAuth } from 'better-auth';
import { isAPIError } from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins/email-otp';
import type { FastifyBaseLogger } from 'fastify';
import type pg from 'pg';
import type { Config } from '../config.ts';
import { digest, type Sealer } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { redact } from './staff.ts';

export interface ReviewerDeps {
  config: Config;
  /** Logs in as `review_portal`. That role reaches the client's sign-in tables and a few functions, and no other table. */
  pool: pg.Pool;
  sealer: Sealer;
  log: FastifyBaseLogger;
}

export const CODE_SECONDS = 600;
const SESSION_SECONDS = 1800;
const CODE_ATTEMPTS = 5;

/**
 * Lets the mailbox a request was sent to prove itself with a code. It shares the library with staff sign-in and nothing
 * else: other tables, secret, cookie and database login. The library's own addresses are not reachable from outside.
 *
 * Inside, everyone who comes through one link is one identity named after that link. So a code or a session is good for
 * that link alone, and no table here says who anybody is.
 */
export function createReviewerAccess({ config, pool, sealer, log }: ReviewerDeps) {
  const key = Buffer.from(hkdfSync('sha256', config.REVIEW_AUTH_SECRET, '', 'threadbuz/review-code/v1', 32));
  const auth = betterAuth({
    appName: 'ThreadBuz',
    baseURL: config.APP_ORIGIN,
    basePath: '/api/review',
    secret: config.REVIEW_AUTH_SECRET,
    trustedOrigins: [config.APP_ORIGIN],
    database: pool,
    telemetry: { enabled: false },
    logger: { level: 'warn', disableColors: true, log: (level, message) => log[level === 'error' ? 'error' : 'warn']({ source: 'review' }, redact(String(message))) },
    session: { expiresIn: SESSION_SECONDS, disableSessionRefresh: true, cookieCache: { enabled: false } },
    // Counted before the library is asked, see routes/portal.ts.
    rateLimit: { enabled: false },
    advanced: {
      cookiePrefix: 'tbr',
      useSecureCookies: config.secureCookies,
      defaultCookieAttributes: { sameSite: 'strict' },
      database: { generateId: 'uuid' },
      ipAddress: { disableIpTracking: true },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_SECONDS,
        allowedAttempts: CODE_ATTEMPTS,
        // A million codes are tried in no time, so a stolen table alone must not be enough to check them.
        storeOTP: { hash: (code) => Promise.resolve(createHmac('sha256', key).update(code).digest('base64url')) },
        // Codes are issued by `sendCode`, which also knows where they go.
        sendVerificationOTP: () => Promise.reject(new Error('Not in use')),
      }),
    ],
  });
  const identity = (grant: string) => `${grant}@reviewer.invalid`;
  /** The browser returns the cookie for this one link only, so several requests can be open side by side. */
  const bound = (path: string, headers: Headers | null | undefined) => (headers?.getSetCookie() ?? []).map((cookie) => cookie.replace(/;\s*path=[^;]*/i, `; Path=${path}`));
  const cookies = (headers: IncomingHttpHeaders) => new Headers(headers.cookie ? { cookie: headers.cookie } : {});

  return {
    /** Sends a code, or a letter saying that the request is closed, to the mailbox behind a link. If there is none, nothing happens. */
    async sendCode(locator: string): Promise<void> {
      const { rows } = await pool.query<{ grant_id: string; letter: 'review.code' | 'review.closed' | 'client.code' }>('SELECT grant_id, letter FROM portal.admit($1)', [digest(locator)]);
      const found = rows[0];
      if (!found) return;
      const job = uuidv7();
      const code = found.letter !== 'review.closed' ? await auth.api.createVerificationOTP({ body: { email: identity(found.grant_id), type: 'sign-in' } }) : null;
      await pool.query('SELECT portal.queue_letter($1, $2, $3, $4)', [found.grant_id, found.letter, job, code === null ? null : sealer.seal(code, job)]);
    },

    /** Returns the cookies of a new session. A link that doesn't exist is refused like a wrong code, after the same work. */
    async verify(locator: string, code: string, path = `/api/review/${locator}`): Promise<{ grant: string; cookies: string[] }> {
      const { rows } = await pool.query<{ grant: string | null }>('SELECT portal.find($1) AS grant', [digest(locator)]);
      const grant = rows[0]?.grant ?? randomUUID();
      try {
        const { headers } = await auth.api.signInEmailOTP({ body: { email: identity(grant), otp: code }, returnHeaders: true });
        return { grant, cookies: bound(path, headers) };
      } catch (error) {
        if (isAPIError(error) && error.statusCode < 500) throw new AppError('code_invalid');
        throw error;
      }
    },

    /** Which link this browser proved the mailbox for. */
    async find(headers: IncomingHttpHeaders): Promise<string | null> {
      if (!headers.cookie) return null;
      const session = await auth.api.getSession({ headers: cookies(headers), query: { disableRefresh: true } });
      const grant = Id.safeParse(session?.user.email.split('@')[0]);
      return grant.success ? grant.data : null;
    },

    async leave(headers: IncomingHttpHeaders, path: string): Promise<string[]> {
      const { headers: answer } = await auth.api.signOut({ headers: cookies(headers), returnHeaders: true });
      return bound(path, answer);
    },
  };
}
export type ReviewerAccess = ReturnType<typeof createReviewerAccess>;
