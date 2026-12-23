import {
  CreateRoomInput,
  EditMessageInput,
  EventPage,
  Id,
  LIMITS,
  Message,
  MessagePage,
  MessagePageQuery,
  OK,
  Ok,
  OpenDmInput,
  ReadInput,
  ReadResult,
  RoomList,
  RoomMembers,
  RoomPreferencesInput,
  RoomResult,
  SendMessageInput,
  SendMessageResult,
  Seq,
  ThreadPage,
  UpdateRoomInput,
} from '@threadbuz/contracts';
import { z } from 'zod';
import type { Identity } from '../auth/session.ts';
import type { Config } from '../config.ts';
import type { Router } from '../http/route.ts';
import type { Limiter } from '../lib/limits.ts';
import { activityCount } from '../services/inbox.ts';
import { reviewStatus } from '../services/reviews.ts';
import { deleteMessage, editMessage, readEvents, readMessage, readPage, readThread, sendMessage } from '../services/messages.ts';
import { addMember, createRoom, listRooms, markRead, openDm, removeMember, roomMemberIds, setPreferences, updateRoom } from '../services/rooms.ts';

export function roomRoutes(route: Router, { config, limiter }: { config: Config; limiter: Limiter }): void {
  const byId = z.object({ id: Id });
  const byMember = z.object({ id: Id, uid: Id });
  const threadQuery = z.object({ before: Seq.optional(), limit: z.coerce.number().int().min(1).max(LIMITS.pageMax).default(LIMITS.pageMax) });
  const manage = (me: Identity) => limiter.take(`rooms:${me.userId}`, 60, 60_000);
  const write = (me: Identity) => limiter.take(`messages:${me.userId}`, config.MESSAGE_BURST, 10_000);

  route.workspace('GET', '/rooms', { response: RoomList, tx: 'snapshot' }, async ({ db, actor }) => ({
    rooms: await listRooms(db, actor),
    reviews: await reviewStatus(db, actor, config),
    activity: await activityCount(db, actor),
  }));
  route.workspace('POST', '/rooms', { body: CreateRoomInput, response: RoomResult, status: 201, before: manage }, async ({ db, actor, body }) => ({ roomId: await createRoom(db, actor, body) }));
  route.workspace('POST', '/dms', { body: OpenDmInput, response: RoomResult, before: manage }, async ({ db, actor, body }) => ({ roomId: await openDm(db, actor, 'userId' in body ? [body.userId] : body.userIds) }));
  route.workspace('PATCH', '/rooms/:id', { params: byId, body: UpdateRoomInput, response: Ok, before: manage }, async ({ db, actor, params, body }) => {
    await updateRoom(db, actor, params.id, body);
    return OK;
  });
  route.workspace('GET', '/rooms/:id/members', { params: byId, response: RoomMembers }, async ({ db, actor, params }) => ({ userIds: await roomMemberIds(db, actor, params.id) }));
  route.workspace('PUT', '/rooms/:id/members/:uid', { params: byMember, response: Ok, before: manage }, async ({ db, actor, params }) => {
    await addMember(db, actor, params.id, params.uid);
    return OK;
  });
  route.workspace('DELETE', '/rooms/:id/members/:uid', { params: byMember, response: Ok, before: manage }, async ({ db, actor, params }) => {
    await removeMember(db, actor, params.id, params.uid);
    return OK;
  });
  route.workspace('PATCH', '/rooms/:id/preferences', { params: byId, body: RoomPreferencesInput, response: Ok, before: manage }, async ({ db, actor, params, body }) => {
    await setPreferences(db, actor, params.id, body);
    return OK;
  });
  route.workspace('PUT', '/rooms/:id/read', { params: byId, body: ReadInput, response: ReadResult }, async ({ db, actor, params, body }) => ({ lastReadSeq: await markRead(db, actor, params.id, body.seq) }));

  route.workspace('GET', '/rooms/:id/messages', { params: byId, query: MessagePageQuery, response: MessagePage, tx: 'snapshot' }, ({ db, actor, params, query }) => readPage(db, actor, params.id, query));
  route.workspace('POST', '/rooms/:id/messages', { params: byId, body: SendMessageInput, response: SendMessageResult, before: write }, ({ db, actor, params, body }) => sendMessage(db, actor, params.id, body));
  route.workspace('GET', '/rooms/:id/events', { params: byId, query: z.object({ after: Seq }), response: EventPage, tx: 'snapshot' }, ({ db, actor, params, query }) => readEvents(db, actor, params.id, query.after));

  route.workspace('GET', '/messages/:id', { params: byId, response: Message }, ({ db, actor, params }) => readMessage(db, actor, params.id));
  route.workspace('GET', '/messages/:id/thread', { params: byId, query: threadQuery, response: ThreadPage, tx: 'snapshot' }, ({ db, actor, params, query }) => readThread(db, actor, params.id, query));
  route.workspace('PATCH', '/messages/:id', { params: byId, body: EditMessageInput, response: Message, before: write }, ({ db, actor, params, body }) => editMessage(db, actor, params.id, body));
  route.workspace('DELETE', '/messages/:id', { params: byId, response: Message, before: write }, ({ db, actor, params }) => deleteMessage(db, actor, params.id));
}
