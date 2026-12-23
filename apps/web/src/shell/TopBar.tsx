import { IconButton } from '../ui/Button.tsx';
import { ArrowLeft, ArrowRight, CircleHelp, History, Icon, Menu, PanelLeft, Search } from '../ui/Icon.tsx';
import { usePrefs } from '../lib/prefs.ts';
import { useWorkspaceView } from '../lib/view.ts';
import { toggleSidebar } from './Shell.tsx';

export const isMac = /mac|iphone|ipad/i.test(navigator.userAgent);
export const modKey = isMac ? '⌘' : 'Ctrl';

interface TopBarProps {
  onHome: () => void;
  onToggleDrawer: () => void;
  drawerOpen: boolean;
  /** Something waits behind the button that opens the navigation on a phone. */
  news?: boolean;
  onSearch: () => void;
  onHelp: () => void;
  onBack?: () => void;
  onForward?: () => void;
  onHistory: (anchor: HTMLElement) => void;
}

export function TopBar({ onHome, onToggleDrawer, drawerOpen, news = false, onSearch, onHelp, onBack, onForward, onHistory }: TopBarProps) {
  const { workspace } = useWorkspaceView();
  const { sidebar } = usePrefs();
  return (
    <header className="topbar">
      <button type="button" className="brand" onClick={onHome} aria-label="ThreadBuz home">
        <img src="/ThreadBuz.svg" alt="" width={28} height={28} />
        ThreadBuz
      </button>
      {sidebar ? null : <IconButton icon={PanelLeft} size={20} label="Show sidebar" className="show-sidebar" aria-keyshortcuts={isMac ? 'Meta+Shift+D' : 'Control+Shift+D'} onClick={toggleSidebar} />}
      <span className="menu-btn">
        <IconButton icon={Menu} size={23} label={drawerOpen ? 'Close navigation' : news ? 'Open navigation. Something is new' : 'Open navigation'} aria-expanded={drawerOpen} onClick={onToggleDrawer} />
        {news && !drawerOpen ? <i className="dot" /> : null}
      </span>
      <div className="searchbar" role="search">
        <IconButton icon={ArrowLeft} label="Back" onClick={onBack} disabled={!onBack} />
        <IconButton icon={ArrowRight} label="Forward" onClick={onForward} disabled={!onForward} />
        <IconButton icon={History} label="History" aria-haspopup="menu" onClick={(event) => onHistory(event.currentTarget)} />
        <button type="button" className="find" onClick={onSearch} aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}>
          <Icon as={Search} />
          <span className="truncate">Search {workspace.name}</span>
          <kbd>{modKey} K</kbd>
        </button>
      </div>
      <IconButton icon={CircleHelp} label="Help and shortcuts" onClick={onHelp} />
    </header>
  );
}
