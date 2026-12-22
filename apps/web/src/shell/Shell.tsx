import type { ReactNode } from 'react';
import { useEscapeLayer } from '../lib/escape.ts';
import { usePrefs } from '../lib/prefs.ts';
import { useWorkspaceView } from '../lib/view.ts';

interface ShellProps {
  topbar: ReactNode;
  rail: ReactNode;
  sidebar: ReactNode;
  thread?: ReactNode;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  onReconnect?: () => void;
  children: ReactNode;
}

/** The frame. Layout only: every region decides its own content. */
export function Shell({ topbar, rail, sidebar, thread, drawerOpen, onCloseDrawer, onReconnect, children }: ShellProps) {
  const prefs = usePrefs();
  const view = useWorkspaceView();
  useEscapeLayer(drawerOpen, onCloseDrawer);
  const classes = [
    'app',
    drawerOpen ? 'drawer' : '',
    thread ? 'has-thread' : '',
    prefs.sidebar ? '' : 'no-sidebar',
    prefs.density === 'compact' ? 'density-compact' : '',
  ].filter(Boolean).join(' ');
  return (
    <div className={classes}>
      <a className="sr-only skip" href="#conversation">Skip to conversation</a>
      {topbar}
      {drawerOpen ? <button type="button" className="backdrop" aria-label="Close navigation" onClick={onCloseDrawer} /> : null}
      {rail}
      {sidebar}
      <main className="main surface" id="conversation" tabIndex={-1}>
        {view.connection === 'online' ? null : (
          <div className="banner" role="status">
            {view.connection === 'offline' ? 'You’re offline. Messages will send when you reconnect.' : 'Reconnecting…'}
            {view.connection === 'offline' && onReconnect ? <button type="button" onClick={onReconnect}>Try now</button> : null}
          </div>
        )}
        {children}
      </main>
      {thread}
    </div>
  );
}
