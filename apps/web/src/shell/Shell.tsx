import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useEscapeLayer } from '../lib/escape.ts';
import { getPrefs, setPrefs, usePrefs } from '../lib/prefs.ts';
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

const BANNER = {
  connecting: 'Reconnecting…',
  polling: 'Live updates are paused. New messages still arrive every few seconds.',
  offline: 'You’re offline. Messages will send when you reconnect.',
  trouble: 'ThreadBuz is having trouble. Your messages will send as soon as it’s back.',
  resting: 'Updates are paused because nobody was here for a while. Tap or press a key to continue.',
} as const;

/** Hides or shows the sidebar. The button that was used goes away with it, so the one that reverses it takes the focus. */
export function toggleSidebar(): void {
  const show = !getPrefs().sidebar;
  const focusLeaves = document.activeElement?.closest('.sidebar, .show-sidebar');
  flushSync(() => setPrefs({ sidebar: show }));
  if (focusLeaves) document.querySelector<HTMLElement>(show ? '.hide-sidebar' : '.show-sidebar')?.focus();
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
          <div className={`banner ${view.connection}`} role="status">
            {BANNER[view.connection]}
            {view.connection !== 'connecting' && view.connection !== 'resting' && onReconnect ? <button type="button" onClick={onReconnect}>Try now</button> : null}
          </div>
        )}
        {children}
      </main>
      {thread}
    </div>
  );
}
