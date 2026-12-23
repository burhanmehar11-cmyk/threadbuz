import { Id, Timestamp } from './common.ts';
import { z } from './zod.ts';

/** What a workspace uses of its plan. */
export const Usage = z.object({
  tier: z.enum(['trial', 'studio', 'agency']),
  state: z.enum(['trialing', 'active', 'past_due', 'read_only', 'canceled']),
  periodEnd: Timestamp.nullable(),
  seats: z.object({ used: z.number().int(), limit: z.number().int() }),
  projects: z.object({ used: z.number().int(), limit: z.number().int() }),
  reviews: z.object({ used: z.number().int(), limit: z.number().int() }),
  storage: z.object({ used: z.number(), limit: z.number() }),
  messages: z.number().int(),
});
export type Usage = z.infer<typeof Usage>;

export const AuditEntry = z.object({
  id: Id,
  at: Timestamp,
  actorKind: z.enum(['staff', 'reviewer', 'operator', 'system']),
  actorId: Id.nullable(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: z.string().nullable(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;
export const AuditPage = z.object({ entries: z.array(AuditEntry), next: Id.nullable() });
export type AuditPage = z.infer<typeof AuditPage>;

/** Who already has a password proves it is still them. Without one, a recent sign-in does. */
const proof = { password: z.string().max(128).optional() };
export const ExportInput = z.object({ pictures: z.boolean().default(true), ...proof });
export const ExportResult = z.object({ id: Id, expiresAt: Timestamp });
export type ExportResult = z.infer<typeof ExportResult>;
export const DeleteWorkspaceInput = z.object({ name: z.string(), ...proof });
export const DeleteWorkspaceResult = z.object({ purgeAfter: Timestamp });
export type DeleteWorkspaceResult = z.infer<typeof DeleteWorkspaceResult>;
