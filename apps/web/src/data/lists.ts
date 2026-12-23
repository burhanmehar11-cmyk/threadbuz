import type { InboxItem, InboxPage, InboxType, MessageList, PinList, Room, RoomMembers, SavedPage, SavedState, SearchPage, ThreadList } from '@threadbuz/contracts';
import { hashKey, infiniteQueryOptions, queryOptions, useQueryClient, type InfiniteData, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { WorkspaceStore } from './workspace.ts';

/** Lists made of messages: activity, threads, saved messages, pins and direct messages. */
export const listsKey = (store: WorkspaceStore) => ['lists', store.userId, store.id] as const;

const query = (values: Record<string, string | null | undefined>) => new URLSearchParams(Object.entries(values).flatMap(([name, value]) => (value ? [[name, value]] : []))).toString();
/** What changed meanwhile is asked for whenever a list is opened. Until the answer is there, it shows what it had. */
const paged = <Page extends { next: string | null }>(store: WorkspaceStore, path: string, filter: Record<string, string | undefined> = {}) =>
  infiniteQueryOptions({
    queryKey: [...listsKey(store), path, filter],
    queryFn: ({ pageParam, signal }) => store.api.get<Page>(`${path}?${query({ ...filter, before: pageParam })}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (page: Page) => page.next,
    staleTime: 0,
  });
export const inboxQuery = (store: WorkspaceStore, state: 'unread' | 'read', type?: InboxType) => paged<InboxPage>(store, '/inbox', { state, type });
export const threadsQuery = (store: WorkspaceStore) => paged<ThreadList>(store, '/threads');
export const savedQuery = (store: WorkspaceStore, state: SavedState) => paged<SavedPage>(store, '/saved', { state });
export const pinsQuery = (store: WorkspaceStore, roomId: string) =>
  queryOptions({ queryKey: [...listsKey(store), 'pins', roomId], queryFn: ({ signal }) => store.api.get<PinList>(`/rooms/${roomId}/pins`, { signal }), staleTime: 0 });
export const directQuery = (store: WorkspaceStore) => queryOptions({ queryKey: [...listsKey(store), 'dms'], queryFn: ({ signal }) => store.api.get<MessageList>('/dms', { signal }), staleTime: 0 });

/* What somebody does with an entry shows at once. The next answer puts right what was wrong about it. */
type Pages<Page> = InfiniteData<Page, string | null>;
/** Moves an entry between what is new and what was read, or takes it off the list. */
export function moveEntry(client: QueryClient, store: WorkspaceStore, item: InboxItem, to: 'unread' | 'read' | null): void {
  for (const [key, data] of client.getQueriesData<Pages<InboxPage>>({ queryKey: [...listsKey(store), '/inbox'] })) {
    if (!data) continue;
    const { state, type } = key.at(-1) as { state: string; type?: InboxType };
    const pages = data.pages.map((page) => ({ ...page, items: page.items.filter((other) => other.id !== item.id) }));
    if (state === to && (!type || type === item.type)) {
      // An id says when something happened. Pages that aren't loaded yet bring what belongs to them.
      const page = pages.find(({ items, next }) => next === null || (items.at(-1)?.id ?? '') < item.id);
      if (page) page.items = [...page.items, { ...item, unread: to === 'unread' }].sort((a, b) => (a.id < b.id ? 1 : -1));
    }
    client.setQueryData<Pages<InboxPage>>(key, { ...data, pages });
  }
}
export function dropSaved(client: QueryClient, store: WorkspaceStore, messageId: string): void {
  client.setQueriesData<Pages<SavedPage>>({ queryKey: [...listsKey(store), '/saved'] }, (data) => data && { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.filter((item) => item.message.id !== messageId) })) });
}

export interface Sought {
  q: string;
  room?: string;
  from?: string;
  since?: string;
  until?: string;
}
export const searchQuery = (store: WorkspaceStore, sought: Sought) =>
  infiniteQueryOptions({
    queryKey: ['search', store.userId, store.id, sought],
    queryFn: ({ pageParam, signal }) => store.api.get<SearchPage>(`/search?${new URLSearchParams({ ...sought, ...(pageParam ? { before: pageParam } : {}) })}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    staleTime: 0,
  });

export const roomMembersKey = (store: WorkspaceStore, roomId: string) => ['room-members', store.id, roomId] as const;
/** Asked again whenever the number of members changes. */
export const roomMembersQuery = (store: WorkspaceStore, { id, memberCount }: Pick<Room, 'id' | 'memberCount'>) =>
  queryOptions({ queryKey: [...roomMembersKey(store, id), memberCount], queryFn: ({ signal }) => store.api.get<RoomMembers>(`/rooms/${id}/members`, { signal }) });

const SOON_MS = 400;
/** Asks again a moment after `stamp` changed. Several changes in a row cause one request. */
export function useUpToDate(queryKey: QueryKey, stamp: string): void {
  const client = useQueryClient();
  const asked = useRef(stamp);
  const latest = useRef(stamp);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // As text, because the caller makes a new array every time.
  const key = hashKey(queryKey);
  useEffect(() => {
    latest.current = stamp;
    if (asked.current === stamp || timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      asked.current = latest.current;
      void client.invalidateQueries({ queryKey: JSON.parse(key) as QueryKey });
    }, SOON_MS);
  }, [client, key, stamp]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      timer.current = undefined;
    },
    [key],
  );
}
