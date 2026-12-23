import type { DraftList, Folder, KeptSearch, PersonalLists, ScheduledList, ScheduleInput, UnreadRooms, When } from '@threadbuz/contracts';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { clearings, draftKey, listDrafts, onDrafts, readDraft, writeDraft, type DraftScope } from '../lib/drafts.ts';
import { getPrefs } from '../lib/prefs.ts';
import { useStore } from '../lib/store.ts';
import { isCode, type Api } from './api.ts';
import { listsKey, useUpToDate } from './lists.ts';
import type { WorkspaceStore } from './workspace.ts';

const personalQuery = (store: WorkspaceStore) => queryOptions({ queryKey: [...listsKey(store), 'personal'], queryFn: ({ signal }) => store.api.get<PersonalLists>('/me/lists', { signal }), retry: false });
const scheduledQuery = (store: WorkspaceStore) => queryOptions({ queryKey: [...listsKey(store), 'scheduled'], queryFn: ({ signal }) => store.api.get<ScheduledList>('/scheduled', { signal }), retry: false });
export const unreadQuery = (store: WorkspaceStore) => queryOptions({ queryKey: [...listsKey(store), 'unread'], queryFn: ({ signal }) => store.api.get<UnreadRooms>('/unread', { signal }), staleTime: 0 });

const NO_FOLDERS: Folder[] = [];
const NO_SEARCHES: KeptSearch[] = [];
/** Folders and kept searches of this person, the same on every device. What is changed shows at once. */
export function usePersonal(store: WorkspaceStore) {
  const client = useQueryClient();
  const query = personalQuery(store);
  const { data } = useQuery(query);
  useUpToDate(query.queryKey, String(useStore(store).ownAt));
  return {
    folders: data?.folders ?? NO_FOLDERS,
    searches: data?.searches ?? NO_SEARCHES,
    save: async (change: Partial<PersonalLists>) => {
      const before = client.getQueryData(query.queryKey);
      client.setQueryData(query.queryKey, (old) => ({ folders: [], searches: [], ...old, ...change }));
      try {
        client.setQueryData(query.queryKey, await store.api.put<PersonalLists>('/me/lists', change));
      } catch (error) {
        client.setQueryData(query.queryKey, before);
        throw error;
      }
    },
  };
}
export function useScheduled(store: WorkspaceStore) {
  const query = scheduledQuery(store);
  const { data } = useQuery(query);
  useUpToDate(query.queryKey, String(useStore(store).ownAt));
  return data?.items ?? [];
}
export const schedule = (store: WorkspaceStore, input: ScheduleInput) => store.api.post('/scheduled', input);

/* Times on the wall */
export const zoneHere = (): string => getPrefs().timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
/** What a clock in `zone` shows at a moment, as `2026-12-23T09:00`. */
export function wallClock(at: Date, zone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
export interface Suggestion {
  label: string;
  at: When;
}
export function suggestions(zone: string, now = new Date()): Suggestion[] {
  const today = wallClock(now, zone);
  const later = (minutes: number) => wallClock(new Date(now.getTime() + minutes * 60_000), zone);
  const morning = (days: number) => `${new Date(Date.parse(`${today.slice(0, 10)}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)}T09:00`;
  const weekday = new Date(`${today.slice(0, 10)}T12:00:00Z`).getUTCDay();
  return [
    { label: 'In 1 hour', at: { local: later(60), zone } },
    { label: 'In 3 hours', at: { local: later(180), zone } },
    { label: 'Tomorrow at 9:00', at: { local: morning(1), zone } },
    { label: 'Next Monday at 9:00', at: { local: morning((8 - weekday) % 7 || 7), zone } },
  ];
}

const PAUSE_MS = 1500;
/**
 * Keeps drafts the same on every device. What this browser and the server last agreed on is remembered, so it is clear
 * which side has changed since. If both have, what was written here wins: somebody is looking at it.
 */
export class DraftSync {
  readonly #api: Api;
  readonly #scope: DraftScope;
  readonly #key: string;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stop: (() => void) | null = null;
  /** Raised by everything sent. An answer from before that is out of date. */
  #sent = 0;
  #off = false;
  constructor(api: Api, scope: DraftScope) {
    this.#api = api;
    this.#scope = scope;
    this.#key = `threadbuz.draft-sync.v1:${scope.userId}:${scope.workspaceId}`;
  }
  start(): void {
    this.#stop ??= onDrafts(() => this.#soon());
    void this.pull();
  }
  stop(): void {
    this.#stop?.();
    this.#stop = null;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
  #agreed(): Record<string, string> {
    try {
      return JSON.parse(localStorage.getItem(this.#key) ?? '{}') as Record<string, string>;
    } catch {
      return {};
    }
  }
  #agree(key: string, text: string): void {
    const { [key]: _old, ...others } = this.#agreed();
    try {
      localStorage.setItem(this.#key, JSON.stringify(text ? { ...others, [key]: text } : others));
    } catch {
      // Then this draft is sent again another time.
    }
  }
  async pull(): Promise<void> {
    if (this.#off) return;
    const [sent, cleared] = [this.#sent, clearings()];
    let list: DraftList;
    try {
      list = await this.#api.get<DraftList>('/drafts');
    } catch (error) {
      // A server from before this, as after a rollback. Drafts stay in this browser.
      if (isCode(error, 'not_found')) this.#off = true;
      return;
    }
    // Signed out meanwhile: nothing may come back into this browser.
    if (!this.#stop || cleared !== clearings()) return;
    if (sent !== this.#sent) return void this.#soon();
    const there = new Map(list.drafts.map((draft) => [draftKey(this.#scope, draft.roomId, draft.rootId), draft.body]));
    const agreed = this.#agreed();
    for (const key of new Set([...there.keys(), ...Object.keys(agreed)])) {
      const [theirs, ours, before] = [there.get(key) ?? '', readDraft(key), agreed[key] ?? ''];
      if (ours !== before && ours !== theirs) continue;
      if (ours !== theirs) writeDraft(key, theirs);
      if (before !== theirs) this.#agree(key, theirs);
    }
    this.#soon();
  }
  #soon(): void {
    clearTimeout(this.#timer);
    this.#timer = this.#stop ? setTimeout(() => void this.push(), PAUSE_MS) : undefined;
  }
  async push(leaving = false): Promise<void> {
    if (this.#off) return;
    const agreed = this.#agreed();
    const ours = new Map(listDrafts(this.#scope).map((draft) => [draft.key, draft.text]));
    for (const key of new Set([...ours.keys(), ...Object.keys(agreed)])) {
      const text = (ours.get(key) ?? '').slice(0, 20_000);
      if (text === (agreed[key] ?? '')) continue;
      const [roomId = '', rootId = ''] = key.split(':').slice(3);
      this.#sent++;
      const work = this.#api.put('/drafts', { roomId, rootId: rootId || null, body: text }, { keepalive: leaving }).then(
        () => this.#stop && this.#agree(key, text),
        (error: unknown) => {
          // No longer theirs to write in. Anything else is tried again after the next change or visit.
          if (isCode(error, 'not_found', 'validation_failed', 'conflict')) this.#agree(key, text);
        },
      );
      if (!leaving) await work;
    }
  }
}
