import { Id, Timestamp } from './common.ts';
import { z } from './zod.ts';

/** The operator's side: numbers, plans and failures. Never a word, a file or a client's address. */
export const OperatorState = z.object({ twoStep: z.boolean(), until: Timestamp.nullable() });
export type OperatorState = z.infer<typeof OperatorState>;
export const UnlockInput = z.object({ code: z.string().trim().min(6, 'Enter the six digits.').max(8) });

const count = z.number().int();
export const OperatorOverview = z.object({
  workspaces: count, people: count, activeWorkspaces: count, messages: count, messagesThisWeek: count,
  storageBytes: z.number(), databaseBytes: z.number(),
  plans: z.record(z.string(), count),
  health: z.object({ queued: count, overdue_seconds: z.number(), failed_today: count, mail_signin: count, mail_other: count, discarded: count, deletions_waiting: count }),
  mailLimit: count,
  backupAt: Timestamp.nullable(),
  failures: z.array(z.object({ kind: z.string(), reason: z.string().nullable(), count })),
  refusedPayments: count,
  measures: z.object({ workspaces: count, sent: count, decided: count, unanswered: count, medianFirstDecisionHours: z.number().nullable(), medianHours: z.number().nullable(), returning: count }),
});
export type OperatorOverview = z.infer<typeof OperatorOverview>;

export const OperatorWorkspace = z.object({
  id: Id, name: z.string(), slug: z.string(), status: z.enum(['active', 'read_only', 'suspended', 'deleting']),
  tier: z.string(), state: z.string(), source: z.string(), periodEnd: Timestamp.nullable(), graceUntil: Timestamp.nullable(), endedAt: Timestamp.nullable(),
  seats: count, seatLimit: count, storageBytes: z.number(), messages: count, lastActive: Timestamp.nullable(),
  /** A plan its owner asked for. */
  wanted: z.string().nullable(),
  createdAt: Timestamp, purgeAfter: Timestamp.nullable(),
});
export type OperatorWorkspace = z.infer<typeof OperatorWorkspace>;
export const OperatorWorkspaces = z.object({ items: z.array(OperatorWorkspace), next: z.string().nullable() });
export type OperatorWorkspaces = z.infer<typeof OperatorWorkspaces>;
export const OperatorHistory = z.object({ items: z.array(z.object({ id: Id, at: Timestamp, action: z.string(), workspace: z.string().nullable(), reason: z.string().nullable() })) });
export type OperatorHistory = z.infer<typeof OperatorHistory>;

const reason = z.string().trim().min(5, 'Say why in a few words. It is kept with the action.').max(500);
export const OperatorAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('plan.grant'), workspaceId: Id, tier: z.enum(['trial', 'studio', 'agency']), until: z.iso.datetime({ offset: true }).nullable(), reason }),
  z.object({ action: z.enum(['workspace.suspend', 'workspace.reopen', 'workspace.close']), workspaceId: Id, reason }),
  z.object({ action: z.literal('jobs.retry'), reason }),
]);
export type OperatorAction = z.input<typeof OperatorAction>;
