import type { Folder, Me, Message, Scheduled, Task } from '@threadbuz/contracts';
import { createContext, useContext } from 'react';
import type { WorkspaceStore } from '../../data/workspace.ts';
import type { Outgoing } from '../../room/Composer.tsx';
import type { Shot } from '../../room/Lightbox.tsx';

export type DetailsTab = 'about' | 'members';
/** What a time is chosen for. */
export type Planned =
  | { kind: 'send'; roomId: string; rootId: string | null; outgoing: Outgoing; done: () => void }
  | { kind: 'remind'; message: Message }
  | { kind: 'move'; item: Scheduled };
export type DialogState =
  | { kind: 'join-call'; roomId: string }
  | { kind: 'task'; roomId: string; task?: Task; title?: string; messageId?: string }
  | { kind: 'links'; roomId: string }
  | { kind: 'when'; plan: Planned }
  | { kind: 'share'; message: Message }
  | { kind: 'folder'; folder: Folder | null; withRoom?: string }
  | { kind: 'create-channel' }
  | { kind: 'browse' }
  | { kind: 'new-dm' }
  | { kind: 'details'; roomId: string; tab: DetailsTab }
  | { kind: 'profile'; userId: string }
  | { kind: 'pictures'; shots: readonly Shot[]; start: number; onShow?: (index: number) => void }
  | { kind: 'request-review'; message: Message }
  | { kind: 'review'; id: string }
  | { kind: 'invite' }
  | { kind: 'preferences' }
  | { kind: 'status' }
  | { kind: 'switcher' }
  | { kind: 'sign-out' }
  | { kind: 'help' };

export interface ShellTools {
  me: Me;
  store: WorkspaceStore;
  /** Moves within the workspace, for example to `c/<room>`. */
  go: (path: string, options?: { replace?: boolean }) => void;
  openRoom: (roomId: string) => void;
  open: (dialog: DialogState | null) => void;
}
export const ShellContext = createContext<ShellTools | null>(null);
export function useShell(): ShellTools {
  const tools = useContext(ShellContext);
  if (!tools) throw new Error('useShell needs a ShellContext');
  return tools;
}

export const isManager = (role: string) => role === 'owner' || role === 'admin';

/** Where in the workspace an address points. */
export type Place =
  | { kind: 'home' }
  | { kind: 'room'; roomId: string; rootId: string | null }
  | { kind: 'section'; id: (typeof SECTIONS)[number] }
  | { kind: 'reviews'; tab: 'requests' | 'clients' }
  | { kind: 'review'; id: string }
  | { kind: 'client'; id: string }
  | { kind: 'settings'; tab: string }
  | { kind: 'missing' };
const SECTIONS = ['search', 'dms', 'activity', 'files', 'later', 'threads', 'drafts', 'unread', 'tasks'] as const;

export function parsePlace(pathname: string, workspaceId: string): Place {
  const [first, second, third, fourth, ...rest] = pathname.slice(`/w/${workspaceId}`.length).split('/').filter(Boolean);
  if (!first) return { kind: 'home' };
  if (rest.length) return { kind: 'missing' };
  if (first === 'c' && second && !third) return { kind: 'room', roomId: second, rootId: null };
  if (first === 'c' && second && third === 't' && fourth) return { kind: 'room', roomId: second, rootId: fourth };
  if (first === 'settings' && !third) return { kind: 'settings', tab: second ?? 'general' };
  if (first === 'reviews' && !third) return !second ? { kind: 'reviews', tab: 'requests' } : second === 'clients' ? { kind: 'reviews', tab: 'clients' } : { kind: 'review', id: second };
  if (first === 'reviews' && second === 'clients' && third && !fourth) return { kind: 'client', id: third };
  const section = SECTIONS.find((id) => id === first);
  return section && !second ? { kind: 'section', id: section } : { kind: 'missing' };
}
