import type { DecisionInput, PublicClientPage, PublicReview } from '@threadbuz/contracts';
import { ask, sendFile, type UploadOptions } from '../data/api.ts';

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
/** The same for the page a team keeps for a client. */
export function clientPortal(locator: string) {
  const base = `/api/client/${locator}`;
  return {
    read: () => ask<PublicClientPage>('GET', base),
    sendCode: () => ask('POST', `${base}/code`, {}),
    verify: (code: string) => ask<PublicClientPage>('POST', `${base}/verify`, { code }),
    say: (id: string, text: string) => ask<PublicClientPage>('POST', `${base}/messages`, { id, text }),
    answer: (id: string, text: string) => ask<PublicClientPage>('POST', `${base}/questions/${id}`, { text }),
    leave: () => ask('POST', `${base}/leave`, {}),
    send: (id: string, file: File, options: Omit<UploadOptions, 'id'>) => sendFile<PublicClientPage>(`${base}/pictures/${id}`, file, { ...options, id }),
    picture: (id: string, size: 'full' | 'preview' = 'full') => `${base}/pictures/${id}?size=${size}`,
    logo: `${base}/logo`,
    review: (version: string) => ({
      read: () => ask<PublicReview>('GET', `${base}/reviews/${version}`),
      decide: (decision: DecisionInput) => ask<PublicReview>('POST', `${base}/reviews/${version}/decision`, decision),
      picture: `${base}/reviews/${version}/asset`,
    }),
  };
}
export type ClientPortal = ReturnType<typeof clientPortal>;
export type Portal = ReturnType<typeof portal>;
