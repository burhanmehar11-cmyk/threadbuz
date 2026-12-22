import { useSyncExternalStore } from 'react';
import type { SiteSession } from '@threadbuz/contracts';
import { keepSignedIn, mayBeSignedIn } from '../lib/signed-in.ts';

let workspace = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** True once the server has confirmed that this visitor belongs to a workspace. Never which one. */
export const useWorkspace = (): boolean => useSyncExternalStore(subscribe, () => workspace, () => false);

export async function checkSession(): Promise<void> {
  if (!mayBeSignedIn()) return;
  try {
    const response = await fetch('/api/v1/session', { headers: { accept: 'application/json' }, cache: 'no-store' });
    const session = response.ok ? ((await response.json()) as Partial<SiteSession>) : null;
    if (session?.signedIn === false) keepSignedIn(false);
    workspace = session?.signedIn === true && session.workspace === true;
  } catch {
    // Offline. The page simply keeps its signed-out buttons.
    workspace = false;
  }
  for (const listener of listeners) listener();
}
