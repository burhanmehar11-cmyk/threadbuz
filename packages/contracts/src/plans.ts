import { z } from './zod.ts';

export const PlanId = z.enum(['trial', 'studio', 'agency']);
export type PlanId = z.infer<typeof PlanId>;

export interface PlanTerms {
  id: PlanId;
  name: string;
  seats: number;
  projects: number;
  storageBytes: number;
  reviews: number;
  /** A trial's reviews are counted once. Paid plans start again every month. */
  reviewsPer: 'total' | 'month';
  /** How long a plan lasts by itself. Null when it renews. */
  days: number | null;
}

/**
 * What each plan allows, smallest first. The database enforces the same numbers in `authz.apply_tier`, and a test
 * compares the two. Prices are deliberately not here: see `PlanPrices`.
 */
export const PLANS: readonly PlanTerms[] = [
  { id: 'trial', name: 'Trial', seats: 3, projects: 1, storageBytes: 250_000_000, reviews: 10, reviewsPer: 'total', days: 14 },
  { id: 'studio', name: 'Studio', seats: 5, projects: 5, storageBytes: 10_000_000_000, reviews: 100, reviewsPer: 'month', days: null },
  { id: 'agency', name: 'Agency', seats: 15, projects: 20, storageBytes: 50_000_000_000, reviews: 400, reviewsPer: 'month', days: null },
];

/** Whole US dollars per workspace. Supplied to a build as a setting, so unapproved prices never enter the repository. */
export const PlanPrices = z.strictObject({
  currency: z.literal('USD'),
  interval: z.literal('month'),
  amounts: z.strictObject({ trial: z.literal(0), studio: z.number().int().positive().max(10_000), agency: z.number().int().positive().max(10_000) }),
});
export type PlanPrices = z.infer<typeof PlanPrices>;
