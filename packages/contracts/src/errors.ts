import { z } from './zod.ts';

/** Stable machine-readable codes. Messages may change; codes may not. */
export const ERROR_CODES = [
  'bad_request',
  'validation_failed',
  'unauthenticated',
  'invalid_credentials',
  'link_invalid',
  'unverified',
  'forbidden',
  'origin_rejected',
  'not_found',
  'conflict',
  'idempotency_mismatch',
  'stale_version',
  'message_deleted',
  'room_archived',
  'workspace_read_only',
  'name_taken',
  'last_owner',
  'seat_limit',
  'guest_limit',
  'project_limit',
  'project_archived',
  'storage_limit',
  'storage_full',
  'review_limit',
  'invite_required',
  'invite_invalid',
  'invite_used',
  'invite_expired',
  'invite_revoked',
  'invite_wrong_account',
  'workspace_unavailable',
  'sharing_disabled',
  'too_large',
  'unsupported_media',
  'code_invalid',
  'review_closed',
  'reauth_required',
  'mfa_required',
  'sso_required',
  'two_step_required',
  'rate_limited',
  'resync_required',
  'unavailable',
  'not_configured',
  'internal',
] as const;
export const ErrorCode = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    /** Field path to message, for form display. With `not_configured`, what the owner still has to do. */
    fields: z.record(z.string(), z.string()).optional(),
    retryAfter: z.number().int().positive().optional(),
    requestId: z.string().optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;
