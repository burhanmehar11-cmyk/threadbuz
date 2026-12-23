import type { LinkState } from '@threadbuz/contracts';

/** For a record: the day and the time to the second, with the time zone they are meant in. */
export const stamp = (iso: string): string => new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeStyle: 'long' }).format(new Date(iso));
/** For a deadline. */
export const until = (iso: string): string => new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** Why a link shows no work any more, and what to do then. */
export const CLOSED: Record<Exclude<LinkState, 'pending' | 'approved' | 'changes_requested'>, [title: string, text: string]> = {
  superseded: ['There is a newer version', 'The team replaced this version before it was decided on. The newest message about it in your mailbox has the link to the current one.'],
  renewed: ['There is a newer link', 'The team sent this request again. The newest message about it in your mailbox has the link that works.'],
  withdrawn: ['This request was withdrawn', 'The team took it back, so there is nothing left for you to do.'],
  expired: ['The time to answer is over', 'Nothing was decided. If it still matters, ask the team to send you a new version.'],
  unavailable: ['This review isn’t available right now', 'The team has paused sharing work outside their workspace. Try again later, or ask them.'],
};
