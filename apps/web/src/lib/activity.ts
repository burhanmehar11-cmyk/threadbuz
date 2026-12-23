import type { ActivityCount, Bootstrap, Message } from '@threadbuz/contracts';
import { decisionLine } from './reviews.ts';
import { plainPreview } from './richtext.ts';

const NOTHING: ActivityCount = { unread: 0, reactions: 0, threads: 0 };
/** A server from before the activity list, as after a rollback, sends no numbers. */
export const activityOf = (boot: Bootstrap): ActivityCount => (boot as Partial<Bootstrap>).activity ?? NOTHING;

/** "Zoe", "Zoe and Leo", "Zoe, Leo and 2 others". */
export function listed(names: readonly string[]): string {
  if (names.length < 3) return names.join(' and ');
  return `${names[0]}, ${names[1]} and ${names.length - 2} ${names.length === 3 ? 'other' : 'others'}`;
}

/** What a message says, for a list that shows many of them. */
export function excerptOf(message: Message, max = 280): string {
  if (message.deletedAt) return 'This message was deleted.';
  if (message.notice) return decisionLine(message.notice);
  const { files } = message;
  return plainPreview(message.body, max) || (files.length > 1 ? `${files.length} pictures` : (files[0]?.name ?? ''));
}

/** Where in the workspace a message stands. */
export const pathTo = (message: Pick<Message, 'id' | 'roomId' | 'rootId'>): string => `c/${message.roomId}${message.rootId ? `/t/${message.rootId}` : ''}?m=${message.id}`;
