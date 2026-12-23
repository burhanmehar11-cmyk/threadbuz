import { useCallback, useSyncExternalStore } from 'react';

/**
 * Unsent text, kept apart by account, workspace and conversation. Signing out removes every
 * draft for that account from this browser.
 */
const PREFIX = 'threadbuz.draft.v1';
export interface DraftScope {
  userId: string;
  workspaceId: string;
}
export const draftKey = (scope: DraftScope, roomId: string, rootId?: string | null) =>
  [PREFIX, scope.userId, scope.workspaceId, roomId, rootId ?? ''].join(':');

const listeners = new Set<() => void>();
let cleared = 0;
/** How often this browser has forgotten an account since the page was opened. */
export const clearings = () => cleared;
let version = 0;
const emit = () => {
  version++;
  listeners.forEach((listener) => listener());
};
window.addEventListener('storage', (event) => {
  if (!event.key || event.key.startsWith(PREFIX)) emit();
});
export const onDrafts = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function readDraft(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
export function writeDraft(key: string, text: string): void {
  try {
    if (text.trim()) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  } catch {
    // Storage is full or blocked. The text stays in the box for this session.
  }
  emit();
}

export interface Draft {
  key: string;
  roomId: string;
  rootId: string | null;
  text: string;
}
export function listDrafts(scope: DraftScope): Draft[] {
  const prefix = `${PREFIX}:${scope.userId}:${scope.workspaceId}:`;
  const out: Draft[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const [roomId = '', rootId = ''] = key.slice(prefix.length).split(':');
      out.push({ key, roomId, rootId: rootId || null, text: localStorage.getItem(key) ?? '' });
    }
  } catch {
    return [];
  }
  return out;
}
/** Removes everything this browser keeps for an account: drafts, unsent messages and the last place. */
export function clearLocal(userId: string): void {
  cleared++;
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    // Every such key names its account, whatever feature wrote it.
    for (const key of keys) if (key?.startsWith('threadbuz.') && key.split(':')[1] === userId) localStorage.removeItem(key);
  } catch {
    // Nothing stored.
  }
  emit();
}

export function useDraft(key: string): [string, (text: string) => void] {
  const text = useSyncExternalStore(onDrafts, () => readDraft(key));
  return [text, useCallback((next: string) => writeDraft(key, next), [key])];
}

let cached: { version: number; scope: string; list: Draft[] } = { version: -1, scope: '', list: [] };
export function useDrafts(scope: DraftScope): Draft[] {
  return useSyncExternalStore(onDrafts, () => {
    const id = `${scope.userId}:${scope.workspaceId}`;
    if (cached.version !== version || cached.scope !== id) cached = { version, scope: id, list: listDrafts(scope) };
    return cached.list;
  });
}
