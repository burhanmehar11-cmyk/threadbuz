import type { Bootstrap, DecisionNotice, Message, ReviewBadge, ReviewState, ReviewStatus, Room } from '@threadbuz/contracts';

export const REVIEW_LABEL: Record<ReviewState, string> = {
  draft: 'Draft',
  pending: 'Waiting on client',
  approved: 'Approved',
  changes_requested: 'Changes requested',
  withdrawn: 'Withdrawn',
  superseded: 'Replaced',
  expired: 'Expired',
};
/** The colour of a state, for the classes `tag` and `pill`. */
export const REVIEW_TONE: Record<ReviewState, string> = { draft: '', pending: 'accent', approved: 'ok', changes_requested: 'warn', withdrawn: '', superseded: '', expired: '' };

/** What the client did, as a line in the conversation. */
export const decisionLine = ({ outcome, ordinal, title }: DecisionNotice): string =>
  outcome === 'approved' ? `The client approved version ${ordinal} of “${title}”` : `The client asks for changes to version ${ordinal} of “${title}”`;

/* A server from before client reviews, as after a rollback, sends neither of these. */
export const reviewsOf = (message: Message): ReviewBadge[] => (message as Partial<Message>).reviews ?? [];
export const reviewStatus = (boot: Bootstrap): ReviewStatus => (boot as Partial<Bootstrap>).reviews ?? { ready: false, action: 0 };

/** Owners and admins always may, members when one of them allowed it. */
export const mayShare = ({ me }: Bootstrap): boolean => me.canShare || me.role !== 'member';
/** What has to be changed before work from this channel can go to a client. */
export type Obstacle = 'mail' | 'workspace' | 'channel';
export const obstacleTo = (boot: Bootstrap, room: Room): Obstacle | null =>
  !reviewStatus(boot).ready ? 'mail' : !boot.workspace.sharingEnabled ? 'workspace' : !room.sharingEnabled ? 'channel' : null;
