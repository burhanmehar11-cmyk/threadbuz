import type { Room } from '@threadbuz/contracts';
import type { LucideIcon } from 'lucide-react';
import { listed } from '../lib/activity.ts';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Avatar } from '../ui/Avatar.tsx';
import { IconButton } from '../ui/Button.tsx';
import { CircleCheck, FileText, ChevronDown, ClipboardCheck, Ellipsis, File, Icon, MessageCircle, Pin, Search, Star } from '../ui/Icon.tsx';
import { RoomIcon } from '../shell/Sidebar.tsx';
import { personOf, roomTitle, useWorkspaceView } from '../lib/view.ts';

export type RoomTab = 'messages' | 'notes' | 'tasks' | 'files' | 'pins' | 'reviews';
const TABS: readonly { id: RoomTab; label: string; icon: LucideIcon }[] = [
  { id: 'messages', label: 'Messages', icon: MessageCircle },
  { id: 'notes', label: 'Notes', icon: FileText },
  { id: 'tasks', label: 'Tasks', icon: CircleCheck },
  { id: 'files', label: 'Files', icon: File },
  { id: 'pins', label: 'Pins', icon: Pin },
  { id: 'reviews', label: 'Reviews', icon: ClipboardCheck },
];
export const tabsFor = (room: Room, guest = false): RoomTab[] => (room.kind === 'dm' || guest ? ['messages', 'notes', 'tasks', 'files', 'pins'] : ['messages', 'notes', 'tasks', 'files', 'pins', 'reviews']);

interface RoomHeaderProps {
  room: Room;
  /** Participants shown as a stack, up to three. */
  memberIds: string[];
  onStar?: () => void;
  onDetails: (anchor: HTMLElement) => void;
  onMembers: () => void;
  onSearch: () => void;
  onMenu: (anchor: HTMLElement) => void;
  /** Starts or joins a call. */
  call?: ReactNode;
}

export function RoomHeader({ room, memberIds, onStar, onDetails, onMembers, onSearch, onMenu, call }: RoomHeaderProps) {
  const view = useWorkspaceView();
  return (
    <header className="room-head">
      {onStar ? <IconButton icon={Star} className="star fill" active={room.starred} aria-pressed={room.starred} label={room.starred ? 'Remove star' : 'Star conversation'} onClick={onStar} /> : null}
      <button type="button" className="room-title" aria-haspopup="dialog" onClick={(event) => onDetails(event.currentTarget)}>
        <RoomIcon room={room} size={19} />
        <h1 className="truncate">{roomTitle(view, room)}</h1>
        {room.kind === 'private' ? <span className="sr-only">, private channel</span> : null}
        <Icon as={ChevronDown} size={16} />
      </button>
      {room.archivedAt ? <span className="tag warn">Archived</span> : null}
      {room.companies?.length ? <span className="tag accent outside" title="People from other companies read here">With {listed(room.companies)}</span> : null}
      {room.topic ? <p className="topic truncate" title={room.topic}>{room.topic}</p> : null}
      <span className="push" />
      {call}
      <button type="button" className="members-btn" aria-label={`${room.memberCount} members`} title="Members" onClick={onMembers}>
        {memberIds.slice(0, 3).map((id) => {
          const person = personOf(view, id);
          return <Avatar key={id} id={id} name={person.displayName} src={person.avatar} size={24} />;
        })}
        {room.memberCount}
      </button>
      <IconButton icon={Search} className="find-in-room" label="Search this conversation" onClick={onSearch} />
      <IconButton icon={Ellipsis} label="Conversation options" aria-haspopup="menu" onClick={(event) => onMenu(event.currentTarget)} />
    </header>
  );
}

export function RoomTabs({ room, tab, onTab }: { room: Room; tab: RoomTab; onTab: (tab: RoomTab) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const { me } = useWorkspaceView();
  const visible = tabsFor(room, Boolean(me.company));
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = visible[(visible.indexOf(tab) + step + visible.length) % visible.length]!;
    onTab(next);
    list.current?.querySelector<HTMLElement>(`[data-tab=${next}]`)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label="Conversation sections" ref={list} onKeyDown={onKeyDown}>
      {TABS.filter((item) => visible.includes(item.id)).map((item) => (
        <button key={item.id} type="button" role="tab" className="tab" data-tab={item.id} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} onClick={() => onTab(item.id)}>
          <Icon as={item.icon} size={16} />
          {item.label}
        </button>
      ))}
    </div>
  );
}
