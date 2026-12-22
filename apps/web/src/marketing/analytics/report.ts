import type { BrowserEvent } from '@threadbuz/contracts';

export interface Report {
  views: number;
  starts: number;
  revisions: number;
  direct: number;
  revised: number;
  /** Finished runs as a share of the runs started. Null when nothing was started. */
  completion: number | null;
  estimates: number;
  pricingActions: number;
  /** Clicks on “Start a workspace”. A click is not a sign-up. */
  workspaceStarts: number;
}

/** Counts events, not people. */
export function summarise(events: readonly BrowserEvent[]): Report {
  const count = (test: (event: BrowserEvent) => boolean) => events.filter(test).length;
  const starts = count((event) => event.name === 'demo_start');
  const direct = count((event) => event.name === 'demo_complete' && event.branch === 'direct');
  const revised = count((event) => event.name === 'demo_complete' && event.branch === 'revised');
  return {
    views: count((event) => event.name === 'marketing_view'),
    starts,
    revisions: count((event) => event.name === 'demo_revision'),
    direct,
    revised,
    completion: starts ? (direct + revised) / starts : null,
    estimates: count((event) => event.name === 'plan_estimate'),
    pricingActions: count((event) => event.name === 'cta_click' && (event.placement === 'pricing' || event.destination === 'pricing')),
    workspaceStarts: count((event) => event.name === 'cta_click' && event.destination === 'start'),
  };
}
export const completionText = ({ completion }: Report): string => (completion === null ? 'No starts yet' : `${Math.round(completion * 100)}%`);
