import { PLANS, type PlanId } from '@threadbuz/contracts';
import type { FitPlan } from '../plan-fit.ts';
import type { SiteSettings } from '../settings.ts';

/** Every sentence about plans, built from the one list of limits and the amounts of this build. */
export const PLAN_TEXT: Record<PlanId, string> = {
  trial: 'Test a campaign with a small team.',
  studio: 'Manage a handful of active clients.',
  agency: 'Give a growing team room for more reviews.',
};
export const PROPOSED = 'Proposed plans · Prices and limits may change. No payment is collected here.';
export const HIDDEN = 'Pricing is being tested. Try the free demo.';

const storage = (bytes: number): string => (bytes >= 1e9 ? `${bytes / 1e9} GB` : `${bytes / 1e6} MB`);

export interface PlanRow {
  id: PlanId;
  name: string;
  text: string;
  price: string;
  limits: [string, string][];
}
/** The whole table, or null while the amounts may not be shown. */
export function planRows({ prices }: SiteSettings): PlanRow[] | null {
  if (!prices) return null;
  return PLANS.map((plan) => ({
    id: plan.id,
    name: plan.name,
    text: PLAN_TEXT[plan.id],
    price: plan.days ? `$${prices.amounts[plan.id]} for ${plan.days} days` : `$${prices.amounts[plan.id]} per month`,
    limits: [
      ['Staff', String(plan.seats)],
      ['Active projects', String(plan.projects)],
      ['Asset storage', storage(plan.storageBytes)],
      ['Review invitations', plan.reviewsPer === 'total' ? `${plan.reviews} total` : `${plan.reviews} per month`],
    ],
  }));
}
export function summary({ prices }: SiteSettings): string | null {
  const trial = PLANS.find((plan) => plan.id === 'trial')!;
  return prices && `Start with a ${trial.days}-day trial. Studio is $${prices.amounts.studio} a month and Agency is $${prices.amounts.agency} a month per workspace.`;
}
export const fitPlans = (): FitPlan[] => PLANS.map(({ id, name, seats, projects, reviews, reviewsPer, storageBytes }) => ({ id, name, seats, projects, reviews, reviewsPer, storage: storage(storageBytes) }));
