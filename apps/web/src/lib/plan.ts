import type { Bootstrap, PlanState } from '@threadbuz/contracts';
import { shortDate } from './time.ts';

export const TIER = { trial: 'Trial', studio: 'Studio', agency: 'Agency' } as const;
/** Null from a server that doesn't say yet. */
export const planOf = (boot: Bootstrap): PlanState | null => (boot as Partial<Bootstrap>).plan ?? null;

const DAY = 86_400_000;
/** A trial is only brought up when it is about to end. */
const SOON_DAYS = 5;

/** What everyone, or only those who can do something about it, should know at the top of the page. */
export function planNotice(plan: PlanState | null, manager: boolean, now = Date.now()): string | null {
  if (!plan) return null;
  if (plan.state === 'read_only' || plan.state === 'canceled')
    return manager ? 'This workspace is read-only, because its plan has ended. Everything is still here, and you can download it.' : 'This workspace is read-only for now. Its owner can change that.';
  if (!manager) return null;
  if (plan.state === 'past_due') return `The last payment didn’t arrive. Everything works until ${plan.graceUntil ? shortDate(plan.graceUntil) : 'the end of this week'}.`;
  const days = plan.until ? Math.ceil((Date.parse(plan.until) - now) / DAY) : Infinity;
  if ((plan.state === 'trialing' || plan.ending) && days <= SOON_DAYS) return `${plan.state === 'trialing' ? 'The trial' : 'Your plan'} ends ${days <= 1 ? 'within a day' : `in ${days} days`}. After that you can read and download everything, but not write.`;
  return null;
}
export function planLine(plan: PlanState): string {
  const until = plan.until ? shortDate(plan.until) : null;
  switch (plan.state) {
    case 'trialing': return until ? `Runs until ${until}. Then the workspace becomes read-only until you choose a plan. Nothing is deleted.` : 'Has no end date.';
    case 'active': return !until ? 'Has no end date.' : plan.ending ? `Canceled. Everything works until ${until}.` : `Paid until ${until}.`;
    case 'past_due': return `The last payment didn’t arrive. Everything works until ${plan.graceUntil ? shortDate(plan.graceUntil) : 'the end of this week'}.`;
    case 'read_only':
    case 'canceled': return 'Has ended. Everything is still here to read and to download.';
  }
}
/** In the thousands that plans are measured in. */
export const amount = (bytes: number) => {
  const [size, unit] = bytes >= 1e9 ? [bytes / 1e9, 'GB'] : [bytes / 1e6, 'MB'];
  return `${bytes && size < 0.1 ? 'under 0.1' : size.toFixed(1).replace('.0', '')} ${unit}`;
};
/** "3 hours", "2 days". */
export function span(hours: number | null): string {
  if (hours === null) return '–';
  if (hours < 1) return 'under an hour';
  const [n, unit] = hours < 48 ? [Math.round(hours), 'hour'] : [Math.round(hours / 24), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}
