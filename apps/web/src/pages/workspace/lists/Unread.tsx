import { useQuery } from '@tanstack/react-query';
import { unreadQuery } from '../../../data/planning.ts';
import { useUpToDate } from '../../../data/lists.ts';
import { pathTo } from '../../../lib/activity.ts';
import { roomLabel, useWorkspaceView } from '../../../lib/view.ts';
import { Button } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { CheckCheck, Icon, MailOpen } from '../../../ui/Icon.tsx';
import { useShell } from '../context.ts';
import { Failed, Loading, MessageEntry, PageHead } from './parts.tsx';

/** Everything new in one place, so it can be read without opening one conversation after the other. */
export function Unread() {
  const view = useWorkspaceView();
  const { store, go, openRoom } = useShell();
  const query = unreadQuery(store);
  const list = useQuery(query);
  const waiting = view.rooms.filter((room) => room.joined && !room.muted && !room.archivedAt && room.unread > 0);
  useUpToDate(query.queryKey, waiting.map((room) => `${room.id}${room.headSeq}`).join());
  const read = (ids: readonly string[]) => {
    for (const room of waiting) {
      if (!ids.includes(room.id)) continue;
      store.clearUnread(room.id);
      store.markRead(room.id, room.headSeq);
    }
  };
  // What was read a moment ago leaves at once. The answer that confirms it comes later.
  const rooms = (list.data?.rooms ?? []).flatMap((item) => {
    const room = waiting.find(({ id }) => id === item.roomId);
    return room ? [{ room, messages: item.messages }] : [];
  });
  return (
    <>
      <PageHead title="Unread">{rooms.length > 1 ? <Button onClick={() => read(rooms.map(({ room }) => room.id))}><Icon as={CheckCheck} size={16} />Mark all as read</Button> : null}</PageHead>
      {list.isPending ? <Loading label="Loading what is unread" /> : !list.data ? <Failed icon={MailOpen} title="Couldn’t load what is unread" error={list.error} onRetry={() => void list.refetch()} /> : !rooms.length ? (
        <Empty icon={MailOpen} title="You’re up to date">New messages of all your conversations gather here. Muted ones stay out.</Empty>
      ) : (
        <div className="queue">
          {rooms.map(({ room, messages }) => (
            <section key={room.id} className="unread-room" aria-label={roomLabel(view, room)}>
              <div className="unread-head">
                <h2 className="list-title"><button type="button" className="link" onClick={() => openRoom(room.id)}>{roomLabel(view, room)}</button> <small>{room.unread > 99 ? '99+' : room.unread} new</small></h2>
                <Button variant="quiet" onClick={() => read([room.id])}>Mark as read</Button>
              </div>
              <ul className="entries">{messages.map((message) => <MessageEntry key={message.id} message={message} place={false} onOpen={() => go(pathTo(message))} />)}</ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
