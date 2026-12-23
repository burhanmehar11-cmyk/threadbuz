import type { LucideIcon } from 'lucide-react';
import { Avatar, hashIndex, initials } from '../ui/Avatar.tsx';
import { Bell, Bookmark, Ellipsis, File, House, Icon, MessagesSquare, Plus } from '../ui/Icon.tsx';
import { useWorkspaceView } from '../lib/view.ts';

export type RailSection = 'home' | 'dms' | 'activity' | 'files' | 'later';

interface RailProps {
  section: RailSection | null;
  /** Things that ask for attention get a number, those that are only good to know a dot. */
  activityCount: number;
  activityDot?: boolean;
  dmCount?: number;
  onSection: (section: RailSection) => void;
  onWorkspace: (anchor: HTMLElement) => void;
  onMore: (anchor: HTMLElement) => void;
  onCreate: (anchor: HTMLElement) => void;
  onProfile: (anchor: HTMLElement) => void;
}

export function WorkspaceIcon({ id, name, framed, size = 38 }: { id: string; name: string; framed?: boolean; size?: number }) {
  return (
    <span className={`avatar ws-icon hue-${hashIndex(id, 5)} ${framed ? 'framed' : ''}`} data-initials={initials(name)} style={{ width: size, height: size, fontSize: size * 0.45, margin: framed ? undefined : 0 }} aria-hidden="true" />
  );
}

export function Rail({ section, activityCount, activityDot = false, dmCount = 0, onSection, onWorkspace, onMore, onCreate, onProfile }: RailProps) {
  const { workspace, me, presenceOf } = useWorkspaceView();
  const item = (id: RailSection, label: string, icon: LucideIcon, count = 0, dot = false) => (
    <button key={id} type="button" className={`rail-item ${section === id ? 'selected' : ''}`} aria-current={section === id ? 'page' : undefined} onClick={() => onSection(id)}>
      <span>
        <Icon as={icon} size={22} />
        {count ? <i className="badge" aria-hidden="true">{count > 99 ? '99+' : count}</i> : dot ? <i className="dot" /> : null}
      </span>
      {label}
      {count ? <span className="sr-only">, {count} unread</span> : dot ? <span className="sr-only">, something new</span> : null}
    </button>
  );
  return (
    <nav className="rail" aria-label="Workspace">
      <button type="button" onClick={(event) => onWorkspace(event.currentTarget)} aria-haspopup="menu" aria-label={`${workspace.name}. Switch workspace`}>
        <WorkspaceIcon id={workspace.id} name={workspace.name} framed />
      </button>
      {item('home', 'Home', House)}
      {item('dms', 'DMs', MessagesSquare, dmCount)}
      {item('activity', 'Activity', Bell, activityCount, activityDot)}
      {item('files', 'Files', File)}
      {item('later', 'Later', Bookmark)}
      <button type="button" className="rail-item" aria-haspopup="menu" onClick={(event) => onMore(event.currentTarget)}>
        <span><Icon as={Ellipsis} size={22} /></span>
        More
      </button>
      <div className="push" />
      <button type="button" className="round" aria-label="Create new" title="Create new" aria-haspopup="menu" onClick={(event) => onCreate(event.currentTarget)}>
        <Icon as={Plus} size={21} />
      </button>
      <button type="button" aria-label={`${me.displayName}. Profile and status`} aria-haspopup="menu" onClick={(event) => onProfile(event.currentTarget)}>
        <Avatar id={me.userId} name={me.displayName} src={me.avatar} size={37} presence={presenceOf(me.userId)} />
      </button>
    </nav>
  );
}
