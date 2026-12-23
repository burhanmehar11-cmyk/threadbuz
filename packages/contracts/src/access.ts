import { Id, Timestamp } from './common.ts';
import { z } from './zod.ts';

/* Notifications on a device */
const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Bytes = (length: number) => z.string().max(200).refine((text) => /^[A-Za-z0-9_-]+$/.test(text) && Math.floor((text.length * 3) / 4) === length);
export const PushInput = z.object({
  endpoint: z.url().max(1000),
  p256dh: Bytes(65),
  auth: Bytes(16),
  /** Off: the lock screen says only that there is something new, and where. */
  names: z.boolean().default(false),
  quiet: z.object({ from: Clock, to: Clock }).nullable().default(null),
  quietDays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  zone: z.string().max(60).default('UTC'),
});
export type PushInput = z.input<typeof PushInput>;
/** `key` is null where this server sends none. */
export const PushState = z.object({ key: z.string().nullable(), on: z.boolean() });
export type PushState = z.infer<typeof PushState>;

/* Who gets in */
export const SignOnInput = z.object({
  issuer: z.url({ protocol: /^https?$/, error: 'Use the address your sign-in service calls “issuer”.' }).max(500).transform((text) => text.replace(/\/\.well-known\/openid-configuration$/, '')),
  clientId: z.string().trim().min(1, 'Enter the client ID.').max(300),
  secret: z.string().trim().min(1, 'Enter the client secret.').max(1000),
});
export type SignOnInput = z.input<typeof SignOnInput>;
export const SignOnChange = z.object({ required: z.boolean().optional(), provision: z.boolean().optional(), hours: z.number().int().min(1).max(168).optional() });
export const AccessRules = z.object({
  requireTwoStep: z.boolean(),
  exportsByOwners: z.boolean(),
  /** Where the sign-in service sends people back to. The owner enters it there. */
  redirect: z.string(),
  /** Only owners see it. */
  signOn: z.object({ issuer: z.string(), clientId: z.string(), required: z.boolean(), provision: z.boolean(), /** Whose addresses let somebody join by themselves. */ domain: z.string().nullable(), hours: z.number().int(), passed: z.boolean() }).nullable(),
});
export type AccessRules = z.infer<typeof AccessRules>;
export const StartSignOn = z.object({ workspaceId: Id });
export const SignOnStart = z.object({ url: z.string() });
export type SignOnStart = z.infer<typeof SignOnStart>;

/** The record of a workspace for people who have to show it to somebody. */
export const AuditReportQuery = z.object({ from: z.iso.date(), to: z.iso.date() });
export const AuditReport = z.object({ rows: z.array(z.object({ at: Timestamp, who: z.string(), action: z.string(), what: z.string(), whom: z.string() })), complete: z.boolean() });
export type AuditReport = z.infer<typeof AuditReport>;
