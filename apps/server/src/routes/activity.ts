import {
  FollowInput,
  Id,
  InboxChange,
  InboxPage,
  InboxQuery,
  InboxReadInput,
  Message,
  MessageList,
  OK,
  Ok,
  PinList,
  ReadInput,
  ReadResult,
  SavedPage,
  SavedQuery,
  SaveInput,
  ThreadList,
  ThreadListQuery,
} from '@threadbuz/contracts';
import { z } from 'zod';
import type { Identity } from '../auth/session.ts';
import type { Config } from '../config.ts';
import type { Router } from '../http/route.ts';
import type { Limiter } from '../lib/limits.ts';
import { changeInbox, latestDirect, readAll, readInbox } from '../services/inbox.ts';
import { listPins, listSaved, saveMessage, setPin, setReaction, unsaveMessage } from '../services/marks.ts';
import { listThreads, markThreadRead, setFollowing } from '../services/threads.ts';

/** Exactly one emoji, as keyboards and pickers write it. Not a letter, a word or several at once. */
const Emoji = z.string().max(40).regex(/^\p{RGI_Emoji}$/v);

/** What people do with messages besides writing them, and the lists that come from it. */
export function activityRoutes(route: Router, { config, limiter }: { config: Config; limiter: Limiter }): void {
  const byId = z.object({ id: Id });
  const byEmoji = z.object({ id: Id, emoji: Emoji });
  /** A click is quicker than a message. */
  const mark = (me: Identity) => limiter.take(`marks:${me.userId}`, 3 * config.MESSAGE_BURST, 10_000);

  route.workspace('PUT', '/messages/:id/reactions/:emoji', { params: byEmoji, response: Message, before: mark }, ({ db, actor, params }) => setReaction(db, actor, params.id, params.emoji, true));
  route.workspace('DELETE', '/messages/:id/reactions/:emoji', { params: byEmoji, response: Message, before: mark }, ({ db, actor, params }) => setReaction(db, actor, params.id, params.emoji, false));

  route.workspace('PUT', '/messages/:id/pin', { params: byId, response: Message, before: mark }, ({ db, actor, params }) => setPin(db, actor, params.id, true));
  route.workspace('DELETE', '/messages/:id/pin', { params: byId, response: Message, before: mark }, ({ db, actor, params }) => setPin(db, actor, params.id, false));
  route.workspace('GET', '/rooms/:id/pins', { params: byId, response: PinList, tx: 'snapshot' }, ({ db, actor, params }) => listPins(db, actor, params.id));

  route.workspace('PUT', '/messages/:id/saved', { params: byId, body: SaveInput, response: Message, before: mark }, ({ db, actor, params, body }) => saveMessage(db, actor, params.id, body.state));
  route.workspace('DELETE', '/messages/:id/saved', { params: byId, response: Message, before: mark }, ({ db, actor, params }) => unsaveMessage(db, actor, params.id));
  route.workspace('GET', '/saved', { query: SavedQuery, response: SavedPage, tx: 'snapshot' }, ({ db, actor, query }) => listSaved(db, actor, query));

  route.workspace('GET', '/threads', { query: ThreadListQuery, response: ThreadList, tx: 'snapshot' }, ({ db, actor, query }) => listThreads(db, actor, query));
  route.workspace('PUT', '/messages/:id/thread/following', { params: byId, body: FollowInput, response: Ok, before: mark }, async ({ db, actor, params, body }) => {
    await setFollowing(db, actor, params.id, body.following);
    return OK;
  });
  route.workspace('PUT', '/messages/:id/thread/read', { params: byId, body: ReadInput, response: ReadResult }, async ({ db, actor, params, body }) => ({ lastReadSeq: await markThreadRead(db, actor, params.id, body.seq) }));

  route.workspace('GET', '/inbox', { query: InboxQuery, response: InboxPage, tx: 'snapshot' }, ({ db, actor, query }) => readInbox(db, actor, query));
  route.workspace('PATCH', '/inbox/:id', { params: byId, body: InboxChange, response: Ok, before: mark }, async ({ db, actor, params, body }) => {
    await changeInbox(db, actor, params.id, body);
    return OK;
  });
  route.workspace('PUT', '/inbox/read', { body: InboxReadInput, response: Ok, before: mark }, async ({ db, actor, body }) => {
    await readAll(db, actor, body.upTo, body.type);
    return OK;
  });
  route.workspace('GET', '/dms', { response: MessageList, tx: 'snapshot' }, ({ db, actor }) => latestDirect(db, actor));
}
