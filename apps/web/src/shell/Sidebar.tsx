import { Fragment, useState, type ReactNode } from 'react';
import type { Folder, Room } from '@threadbuz/contracts';
import type { LucideIcon } from 'lucide-react';
import { Avatar } from '../ui/Avatar.tsx';
import { IconButton } from '../ui/Button.tsx';
import { BellOff, ChevronDown, ChevronRight, CircleCheck, ClipboardCheck, Hash, Icon, LockKeyhole, MessageSquareText, PanelLeft, Plus, MailOpen, PenLine, Settings2, SquarePen, Users } from '../ui/Icon.tsx';
import { isGroup, personOf, roomTitle, useWorkspaceView } from '../lib/view.ts';

export type SidebarPage = 'unread' | 'tasks' | 'threads' | 'drafts' | 'reviews';

interface SidebarProps {
  selectedRoomId: string | null;
  page: SidebarPage | null;
  /** Threads with new replies. */
  threadCount: number;
  draftCount: number;
  /** Conversations with something new. */
  unreadCount: number;
  taskCount: number;
  folders: readonly Folder[];
  onFolder: (folder: Folder) => void;
  reviewCount: number;
  onRoom: (room: Room) => void;
  onPage: (page: SidebarPage) => void;
  onWorkspace: (anchor: HTMLElement) => void;
  onNewMessage: () => void;
  onCreateChannel: () => void;
  onAddChannels: () => void;
  onNewDm: () => void;
  onRoomMenu: (room: Room, anchor: HTMLElement, point: { x: number; y: number }) => void;
  onPreferences: () => void;
  onHide: () => void;
}

const FOLDED = 'threadbuz.folded.v1';
function loadFolded(): string[] {
  try {
    return JSON.parse(localStorage.getItem(FOLDED) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export function RoomIcon({ room, size = 17 }: { room: Room; size?: number }) {
  const view = useWorkspaceView();
  if (isGroup(room)) return <Icon as={Users} size={size} />;
  if (room.kind === 'dm') {
    const person = personOf(view, room.peerId ?? view.me.userId);
    return <Avatar id={room.peerId ?? view.me.userId} name={person.displayName} src={person.avatar} size={size + 5} presence={view.presenceOf(room.peerId ?? view.me.userId)} />;
  }
  return <Icon as={room.kind === 'private' ? LockKeyhole : Hash} size={size} />;
}

function Mood({ userId }: { userId: string }) {
  const { statusEmoji, statusText } = personOf(useWorkspaceView(), userId);
  return statusEmoji ? <span className="status" title={statusText || undefined}>{statusEmoji}</span> : null;
}

export function Sidebar(props: SidebarProps) {
  const view = useWorkspaceView();
  const [folded, setFolded] = useState(loadFolded);
  const joined = view.rooms.filter((room) => room.joined && !room.archivedAt);
  const byName = (a: Room, b: Room) => (a.name ?? '').localeCompare(b.name ?? '');
  const starred = joined.filter((room) => room.starred).sort((a, b) => roomTitle(view, a).localeCompare(roomTitle(view, b)));
  const filed = new Set(props.folders.flatMap((folder) => folder.roomIds));
  const channels = joined.filter((room) => room.kind !== 'dm' && !room.starred && !filed.has(room.id)).sort(byName);
  const directs = joined
    .filter((room) => room.kind === 'dm' && !room.starred && !filed.has(room.id))
    .sort((a, b) => (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt));

  const toggle = (id: string) => {
    const next = folded.includes(id) ? folded.filter((item) => item !== id) : [...folded, id];
    setFolded(next);
    try {
      localStorage.setItem(FOLDED, JSON.stringify(next));
    } catch {
      // The choice still applies until reload.
    }
  };

  const row = (room: Room) => {
    const selected = room.id === props.selectedRoomId;
    const alerts = !room.muted;
    const unread = room.unread > 0 && alerts;
    const mention = room.mentions > 0 && alerts;
    const count = mention ? room.mentions : room.unread;
    return (
      <li key={room.id}>
        <button
          type="button"
          className={`channel ${selected ? 'selected' : ''} ${unread ? 'unread' : ''} ${room.muted ? 'muted' : ''}`}
          aria-current={selected ? 'page' : undefined}
          data-room={room.id}
          onClick={() => props.onRoom(room)}
          onContextMenu={(event) => {
            event.preventDefault();
            props.onRoomMenu(room, event.currentTarget, { x: event.clientX, y: event.clientY });
          }}
        >
          <RoomIcon room={room} />
          <span className="truncate">{roomTitle(view, room)}</span>
          {room.kind === 'dm' && !isGroup(room) ? <Mood userId={room.peerId ?? view.me.userId} /> : null}
          {room.kind === 'private' ? <span className="sr-only">, private</span> : null}
          {room.muted ? <Icon as={BellOff} size={14} /> : null}
          {(unread || mention) && !selected ? (
            <span className={`count ${mention || room.kind === 'dm' ? 'mention' : ''}`}>
              {count > 99 ? '99+' : count}
              <span className="sr-only"> {mention ? 'mentions' : 'unread'}</span>
            </span>
          ) : null}
        </button>
      </li>
    );
  };

  const group = (id: string, label: string, rooms: Room[], add?: { label: string; run: () => void; icon?: LucideIcon }, after?: ReactNode) => {
    const closed = folded.includes(id);
    // A folded group still shows what needs attention and where you are.
    const visible = closed ? rooms.filter((room) => room.id === props.selectedRoomId || (room.unread > 0 && !room.muted)) : rooms;
    return (
      <section className="group" aria-label={label}>
        <div className="group-head">
          <button type="button" aria-expanded={!closed} onClick={() => toggle(id)}>
            <Icon as={closed ? ChevronRight : ChevronDown} size={16} />
            {label}
          </button>
          {add ? <IconButton icon={add.icon ?? Plus} size={16} label={add.label} onClick={add.run} /> : null}
        </div>
        <ul>{visible.map(row)}</ul>
        {closed ? null : after}
      </section>
    );
  };

  const page = (id: SidebarPage, label: string, icon: LucideIcon, count: number, what: string, news = false) => (
    <button type="button" className={`channel ${props.page === id ? 'selected' : ''} ${news && count ? 'unread' : ''}`} aria-current={props.page === id ? 'page' : undefined} onClick={() => props.onPage(id)}>
      <Icon as={icon} />
      {label}
      {count ? <span className="count">{count > 99 ? '99+' : count}<span className="sr-only"> {what}</span></span> : null}
    </button>
  );

  return (
    <aside className="sidebar" aria-label="Conversations">
      <div className="sidebar-head">
        <button type="button" className="ws-name" aria-haspopup="menu" onClick={(event) => props.onWorkspace(event.currentTarget)}>
          <b className="truncate">{view.workspace.name}</b>
          <Icon as={ChevronDown} size={16} />
        </button>
        <span className="push" />
        <IconButton icon={PanelLeft} label="Hide sidebar" className="hide-sidebar" onClick={props.onHide} />
        <IconButton icon={SquarePen} label="New message" onClick={props.onNewMessage} />
      </div>
      <nav className="channels" aria-label="Channels and direct messages">
        {page('unread', 'Unread', MailOpen, props.unreadCount, 'with new messages', true)}
        {page('tasks', 'My tasks', CircleCheck, props.taskCount, 'due', true)}
        {page('threads', 'Threads', MessageSquareText, props.threadCount, 'with new replies', true)}
        {page('drafts', 'Drafts', SquarePen, props.draftCount, 'open')}
        {view.me.company ? null : page('reviews', 'All reviews', ClipboardCheck, props.reviewCount, 'open')}
        <hr />
        {starred.length ? group('starred', 'Starred', starred) : null}
        {props.folders.map((folder) => (
          <Fragment key={folder.id}>
            {group(folder.id, folder.name, folder.roomIds.flatMap((id) => joined.find((room) => room.id === id && !room.starred) ?? []).sort((a, b) => Number(a.kind === 'dm') - Number(b.kind === 'dm') || roomTitle(view, a).localeCompare(roomTitle(view, b))), { label: `Change the folder ${folder.name}`, run: () => props.onFolder(folder), icon: PenLine })}
          </Fragment>
        ))}
        {group('channels', 'Channels', channels, view.me.company ? undefined : { label: 'New channel', run: props.onCreateChannel }, view.me.company ? null : (
          <button type="button" className="channel" onClick={props.onAddChannels}>
            <span className="plus"><Icon as={Plus} size={14} /></span>
            Add channels
          </button>
        ))}
        {group('directs', 'Direct messages', directs, { label: 'New direct message', run: props.onNewDm }, directs.length ? null : (
          <button type="button" className="channel" onClick={props.onNewDm}>
            <span className="plus"><Icon as={Plus} size={14} /></span>
            Message a teammate
          </button>
        ))}
      </nav>
      <button type="button" className="prefs" onClick={props.onPreferences}>
        <Icon as={Settings2} size={17} />
        Preferences
      </button>
    </aside>
  );
}
