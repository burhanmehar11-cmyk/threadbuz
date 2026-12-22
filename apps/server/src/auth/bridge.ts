import type { FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { ErrorCode } from '@threadbuz/contracts';
import type { Config } from '../config.ts';
import { AppError } from '../lib/errors.ts';
import { CLIENT_IP_HEADER, INVITE_HEADER, type StaffAuth } from './staff.ts';

const ERRORS: Record<string, ErrorCode> = {
  INVALID_EMAIL_OR_PASSWORD: 'invalid_credentials',
  INVALID_PASSWORD: 'invalid_credentials',
  CREDENTIAL_ACCOUNT_NOT_FOUND: 'invalid_credentials',
  EMAIL_NOT_VERIFIED: 'unverified',
  INVALID_TOKEN: 'link_invalid',
  TOKEN_EXPIRED: 'link_invalid',
  USER_NOT_FOUND: 'link_invalid',
  invite_required: 'invite_required',
  SESSION_NOT_FRESH: 'reauth_required',
  INVALID_CODE: 'code_invalid',
  INVALID_BACKUP_CODE: 'code_invalid',
  INVALID_TWO_FACTOR_COOKIE: 'unauthenticated',
};

/**
 * Calls the sign-in library as if a browser had, so its rate limits and cookies apply, while the
 * outside world only ever sees this application's own endpoints and error codes.
 */
export function createBridge(auth: StaffAuth, config: Config, authPool: pg.Pool) {
  const send = (request: FastifyRequest, method: 'GET' | 'POST', path: string, options: { body?: unknown; invite?: string | undefined } = {}): Promise<Response> => {
    const headers = new Headers({ origin: config.APP_ORIGIN, [CLIENT_IP_HEADER]: request.ip });
    if (request.headers.cookie) headers.set('cookie', request.headers.cookie);
    if (request.headers['user-agent']) headers.set('user-agent', request.headers['user-agent'].slice(0, 300));
    if (options.invite) headers.set(INVITE_HEADER, options.invite);
    if (method === 'POST') headers.set('content-type', 'application/json');
    return auth.handler(new Request(`${config.APP_ORIGIN}/api/auth${path}`, { method, headers, redirect: 'manual', ...(method === 'POST' ? { body: JSON.stringify(options.body ?? {}) } : {}) }));
  };
  return {
    send,
    /** Resolves with the library's answer and passes its cookies on, or throws one of our errors. */
    async call<T = unknown>(request: FastifyRequest, reply: FastifyReply, method: 'GET' | 'POST', path: string, options: { body?: unknown; invite?: string | undefined } = {}): Promise<T> {
      const response = await send(request, method, path, options);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) reply.header('set-cookie', cookies);
      const text = await response.text();
      const data = (text ? JSON.parse(text) : null) as { code?: string } | null;
      if (response.ok) return data as T;
      if (response.status === 429) throw new AppError('rate_limited', { retryAfter: Math.max(1, Number(response.headers.get('x-retry-after')) || 60) });
      const known = ERRORS[data?.code ?? ''];
      if (known) throw new AppError(known);
      if (data?.code?.startsWith('PASSWORD_TOO_')) throw new AppError('validation_failed', { fields: { password: 'Use 10 to 128 characters.' } });
      if (response.status >= 500) {
        // The library keeps the reason to itself. If the database doesn't answer here either, that is the reason.
        await authPool.query('SELECT 1');
        throw new Error(`Sign-in library answered ${response.status} for ${path.split('?')[0]}`);
      }
      throw new AppError(response.status === 401 ? 'unauthenticated' : 'bad_request');
    },
  };
}
export type Bridge = ReturnType<typeof createBridge>;
