import { useQuery } from '@tanstack/react-query';
import { directQuery, useUpToDate } from '../../../data/lists.ts';
import { excerptOf } from '../../../lib/activity.ts';
import { isGroup, personOf, roomTitle, useWorkspaceView } from '../../../lib/view.ts';
import { Avatar } from '../../../ui/Avatar.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { BellOff, Icon, MessagesSquare, SquarePen } from '../../../ui/Icon.tsx';
import { useShell } from '../context.ts';
import { RoomIcon } from '../../../shell/Sidebar.tsx';
import { Entry, PageHead } from './parts.tsx';

/** Conversations with one person or a few, the latest first, with what was said last. */
export function Direct() {
  const view = useWorkspaceView();
  const { store, openRoom, open } = useShell();
  const rooms = view.rooms.filter((room) => room.kind === 'dm' && room.joined).sort((a, b) => (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt));
  const query = directQuery(store);
  const latest = useQuery(query).data?.messages ?? [];
  useUpToDate(query.queryKey, rooms.map((room) => room.headSeq).join());
  const write = <Button onClick={() => open({ kind: 'new-dm' })}><Icon as={SquarePen} size={16} />New message</Button>;
  return (
    <>
      <PageHead title="Direct messages">{rooms.length ? write : null}</PageHead>
      {rooms.length ? (
        <div className="queue">
          <ul className="entries">
            {rooms.map((room) => {
              const id = room.peerId ?? view.me.userId;
              const person = personOf(view, id);
              const message = latest.find((item) => item.roomId === room.id);
              const waiting = room.unread > 0 && !room.muted;
              return (
                <Entry
                  key={room.id}
                  picture={isGroup(room) ? <span className="entry-place"><RoomIcon room={room} size={19} /></span> : <Avatar id={id} name={person.displayName} src={person.avatar} size={36} presence={view.presenceOf(id)} />}
                  lead={
                    <>
                      <b>{roomTitle(view, room)}</b>
                      {id === view.me.userId && !isGroup(room) ? <small> (you)</small> : null}
                      {waiting ? <span className="tag accent">{room.unread > 99 ? '99+' : room.unread} new</span> : null}
                      {room.muted ? <span className="entry-muted" title="Muted"><Icon as={BellOff} size={13} /><span className="sr-only">, muted</span></span> : null}
                    </>
                  }
                  at={message?.createdAt ?? null}
                  text={message ? `${message.senderId === view.me.userId ? 'You: ' : isGroup(room) ? `${personOf(view, message.senderId).displayName}: ` : ''}${excerptOf(message)}` : room.lastMessageAt ? '' : 'Nothing said yet.'}
                  unread={waiting}
                  onOpen={() => openRoom(room.id)}
                />
              );
            })}
          </ul>
        </div>
      ) : (
        <Empty icon={MessagesSquare} title="No direct messages yet" action={write}>Write to one person or a few. Only the people in it can read it.</Empty>
      )}
    </>
  );
}
