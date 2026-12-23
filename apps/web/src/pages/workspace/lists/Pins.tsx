import type { Message, Room } from '@threadbuz/contracts';
import { useQuery } from '@tanstack/react-query';
import { pinsQuery, useUpToDate } from '../../../data/lists.ts';
import { pathTo } from '../../../lib/activity.ts';
import { when } from '../../../lib/time.ts';
import { personOf, useWorkspaceView } from '../../../lib/view.ts';
import { IconButton } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { Pin, PinOff } from '../../../ui/Icon.tsx';
import { useShell } from '../context.ts';
import { Failed, Loading, MessageEntry } from './parts.tsx';

/** What everyone in the conversation should find quickly. */
export function Pins({ room, canPost, onUnpin }: { room: Room; canPost: boolean; onUnpin: (message: Message) => void }) {
  const view = useWorkspaceView();
  const { store, go } = useShell();
  const query = pinsQuery(store, room.id);
  const list = useQuery(query);
  useUpToDate(query.queryKey, room.headSeq);
  if (list.isPending) return <Loading label="Loading pins" />;
  if (!list.data) return <Failed icon={Pin} title="Couldn’t load the pins" error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data.pins.length) return <Empty icon={Pin} title="Nothing pinned">{canPost ? 'Use the options of a message to pin something for everyone here.' : 'Pinned messages appear here.'}</Empty>;
  return (
    <div className="queue">
      <ul className="entries">
        {list.data.pins.map(({ message, pinnedBy, pinnedAt }) => (
          <MessageEntry
            key={message.id}
            message={message}
            place={false}
            note={`Pinned by ${pinnedBy === view.me.userId ? 'you' : personOf(view, pinnedBy).displayName}, ${when(pinnedAt)}`}
            onOpen={() => go(pathTo(message))}
            tools={canPost ? <IconButton icon={PinOff} label="Unpin from conversation" onClick={() => onUnpin(message)} /> : undefined}
          />
        ))}
      </ul>
    </div>
  );
}
