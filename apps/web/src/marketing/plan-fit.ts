import type { PlanTerms } from '@threadbuz/contracts';

/** Limits as the page received them. The numbers are never part of the script itself. */
export type FitPlan = Pick<PlanTerms, 'id' | 'name' | 'seats' | 'projects' | 'reviews' | 'reviewsPer'> & { storage: string };
export interface Needs {
  staff: number;
  projects: number;
  /** Review invitations in a month. */
  reviews: number;
}

/** The lowest plan that renews and covers all three needs. The trial is left out: its reviews are a total, not a rate. */
export const planFor = <P extends Omit<FitPlan, 'storage' | 'name'>>(needs: Needs, plans: readonly P[]): P | null =>
  plans.find((plan) => plan.reviewsPer === 'month' && plan.seats >= needs.staff && plan.projects >= needs.projects && plan.reviews >= needs.reviews) ?? null;

export type NeedKey = keyof Needs;
export const MINIMUM: Record<NeedKey, 0 | 1> = { staff: 1, projects: 1, reviews: 0 };
/** Reads what somebody typed. Anything but a plain whole number is a mistake to point out, not to round. */
export function readNeeds(typed: Record<NeedKey, string>): { needs: Needs } | { wrong: NeedKey[] } {
  const keys: NeedKey[] = ['staff', 'projects', 'reviews'];
  const wrong = keys.filter((key) => !/^\d{1,6}$/.test(typed[key].trim()) || Number(typed[key]) < MINIMUM[key]);
  return wrong.length ? { wrong } : { needs: { staff: Number(typed.staff), projects: Number(typed.projects), reviews: Number(typed.reviews) } };
}
