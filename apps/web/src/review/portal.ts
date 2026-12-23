import type { DecisionInput, PublicReview } from '@threadbuz/contracts';
import { ask } from '../data/api.ts';

/** Everything a client's page can ask the server for. The link says which review, and a cookie only this link gets says who asks. */
export function portal(locator: string) {
  const base = `/api/review/${locator}`;
  return {
    read: () => ask<PublicReview>('GET', base),
    sendCode: () => ask('POST', `${base}/code`, {}),
    verify: (code: string) => ask<PublicReview>('POST', `${base}/verify`, { code }),
    decide: (decision: DecisionInput) => ask<PublicReview>('POST', `${base}/decision`, decision),
    leave: () => ask('POST', `${base}/leave`, {}),
    picture: `${base}/asset`,
  };
}
export type Portal = ReturnType<typeof portal>;
