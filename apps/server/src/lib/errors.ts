import type { ErrorCode } from '@threadbuz/contracts';
import { ERROR_CODES } from '@threadbuz/contracts';
import { isAway, pgCode, pgConstraint } from '@threadbuz/db';

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  validation_failed: 422,
  unauthenticated: 401,
  invalid_credentials: 401,
  link_invalid: 400,
  unverified: 403,
  forbidden: 403,
  origin_rejected: 403,
  not_found: 404,
  conflict: 409,
  idempotency_mismatch: 409,
  stale_version: 409,
  message_deleted: 409,
  room_archived: 409,
  workspace_read_only: 409,
  name_taken: 409,
  last_owner: 409,
  seat_limit: 409,
  guest_limit: 409,
  project_limit: 409,
  project_archived: 409,
  storage_limit: 409,
  storage_full: 409,
  review_limit: 409,
  invite_required: 403,
  invite_invalid: 404,
  invite_used: 409,
  invite_expired: 409,
  invite_revoked: 409,
  invite_wrong_account: 403,
  workspace_unavailable: 409,
  sharing_disabled: 403,
  too_large: 413,
  unsupported_media: 415,
  code_invalid: 400,
  review_closed: 409,
  reauth_required: 403,
  mfa_required: 403,
  sso_required: 403,
  two_step_required: 403,
  rate_limited: 429,
  resync_required: 409,
  unavailable: 503,
  not_configured: 503,
  internal: 500,
};

/** What a person reads. Never names an object they are not allowed to know about. */
const MESSAGE: Record<ErrorCode, string> = {
  bad_request: 'That request wasn’t understood.',
  validation_failed: 'Check the highlighted fields.',
  unauthenticated: 'Sign in to continue.',
  invalid_credentials: 'That email and password don’t match.',
  link_invalid: 'This link no longer works. Request a new one.',
  unverified: 'Confirm your email address first.',
  forbidden: 'You don’t have permission to do that.',
  origin_rejected: 'This request came from another site.',
  not_found: 'Not found, or you no longer have access.',
  conflict: 'Something changed in the meantime. Reload and try again.',
  idempotency_mismatch: 'This message was already sent with different content.',
  stale_version: 'A newer version exists. Reload and try again.',
  message_deleted: 'This message was deleted.',
  room_archived: 'This conversation is archived.',
  workspace_read_only: 'This workspace is read-only.',
  name_taken: 'That name is already in use.',
  last_owner: 'A workspace needs at least one owner. Make someone else an owner first.',
  seat_limit: 'Every seat on this plan is in use.',
  guest_limit: 'This workspace has as many guests as its plan allows.',
  project_limit: 'This plan’s active projects are all in use. Archive a client first.',
  project_archived: 'This client is archived. Restore it to send new reviews.',
  storage_limit: 'This workspace is out of storage.',
  storage_full: 'This server has no room for more files. Its owner can add storage.',
  review_limit: 'This plan’s review invitations are used up for the period.',
  invite_required: 'You need an invitation to do that.',
  invite_invalid: 'This invitation isn’t valid.',
  invite_used: 'This invitation was already used.',
  invite_expired: 'This invitation expired. Ask for a new one.',
  invite_revoked: 'This invitation was withdrawn.',
  invite_wrong_account: 'This invitation is for a different email address.',
  workspace_unavailable: 'This workspace isn’t accepting changes right now.',
  sharing_disabled: 'External sharing is turned off here.',
  too_large: 'That’s too large.',
  unsupported_media: 'Use a PNG, JPEG or WebP image.',
  code_invalid: 'That code isn’t valid. Check it or request a new one.',
  review_closed: 'This review is closed.',
  reauth_required: 'Confirm your password to continue.',
  mfa_required: 'Two-step verification is required for this.',
  two_step_required: 'This workspace asks everybody for two-step sign-in.',
  sso_required: 'This workspace asks you to sign in with your company.',
  rate_limited: 'Too many requests. Wait a moment and try again.',
  resync_required: 'This view is out of date. Reloading.',
  unavailable: 'The service is temporarily unavailable. Try again shortly.',
  not_configured: 'ThreadBuz isn’t set up here yet. Its owner has a few things left to do.',
  internal: 'Something went wrong on our side. Try again.',
};

export interface ErrorDetail {
  message?: string;
  fields?: Record<string, string>;
  retryAfter?: number;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fields: Record<string, string> | undefined;
  readonly retryAfter: number | undefined;

  constructor(code: ErrorCode, detail: ErrorDetail = {}) {
    super(detail.message ?? MESSAGE[code]);
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS[code];
    this.fields = detail.fields;
    this.retryAfter = detail.retryAfter;
  }
}

const known = new Set<string>(ERROR_CODES);
const FALLBACK: Record<string, ErrorCode> = { TB400: 'bad_request', TB403: 'forbidden', TB404: 'not_found', TB409: 'conflict' };
const CONSTRAINT: Record<string, ErrorCode> = { rooms_public_name: 'name_taken', projects_label: 'name_taken' };

/** Turns errors raised by the database into the public contract. */
export function fromDatabase(error: unknown): AppError | null {
  if (isAway(error)) return new AppError('unavailable');
  const code = pgCode(error);
  if (!code) return null;
  const fallback = FALLBACK[code];
  if (fallback) {
    const name = (error as Error).message;
    return new AppError(known.has(name) ? (name as ErrorCode) : fallback);
  }
  if (code === '23505') return new AppError(CONSTRAINT[pgConstraint(error) ?? ''] ?? 'conflict');
  // Row security refused a write. The caller does not learn which rule.
  if (code === '42501') return new AppError('forbidden');
  // A character no text can hold.
  if (code === '22021' || code === '22P05') return new AppError('validation_failed');
  return null;
}
