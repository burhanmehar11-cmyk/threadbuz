import type { ClientBrand, ClientPage, Deliverable, ProjectList, Receipt, ReviewPage, ReviewVersion, ReviewView } from '@threadbuz/contracts';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { queryClient } from './session.ts';
import type { WorkspaceStore } from './workspace.ts';

/** Everything known about client reviews lies below this key, so one signal can bring all of it up to date. */
export const reviewsKey = (store: WorkspaceStore) => ['reviews', store.userId, store.id] as const;

/** A letter is usually out within seconds. If not, the server tries again for hours, and a look now and then will do. */
function untilLetterLeft(deliverable: Deliverable | undefined): number | false {
  const waiting = deliverable?.versions.find((version) => version.letter === 'queued');
  if (!waiting) return false;
  return Date.now() - Date.parse(waiting.sentAt ?? waiting.createdAt) < 60_000 ? 2000 : 30_000;
}
export const requestQuery = (store: WorkspaceStore, id: string) =>
  queryOptions({
    queryKey: [...reviewsKey(store), 'request', id],
    queryFn: ({ signal }) => store.api.get<Deliverable>(`/deliverables/${id}`, { signal }),
    refetchInterval: ({ state }) => (store.state.connection === 'resting' ? false : untilLetterLeft(state.data)),
    // A signal says when something about reviews has changed. Until then this copy is as good as a new one.
    staleTime: 5 * 60_000,
  });
export const queueQuery = (store: WorkspaceStore, { view, roomId, q }: { view: ReviewView; roomId?: string | undefined; q?: string | undefined }) =>
  infiniteQueryOptions({
    queryKey: [...reviewsKey(store), 'queue', view, roomId ?? null, q ?? null],
    queryFn: ({ pageParam, signal }) => store.api.get<ReviewPage>(`/reviews?${new URLSearchParams({ view, ...(roomId ? { room: roomId } : {}), ...(q ? { q } : {}), ...(pageParam ? { before: pageParam } : {}) })}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
  });
export const clientsQuery = (store: WorkspaceStore) => queryOptions({ queryKey: [...reviewsKey(store), 'clients'], queryFn: ({ signal }) => store.api.get<ProjectList>('/projects', { signal }) });
export const clientQuery = (store: WorkspaceStore, id: string) => queryOptions({ queryKey: [...reviewsKey(store), 'client', id], queryFn: ({ signal }) => store.api.get<ClientPage>(`/clients/${id}`, { signal }) });
export const brandQuery = (store: WorkspaceStore) => queryOptions({ queryKey: [...reviewsKey(store), 'brand'], queryFn: ({ signal }) => store.api.get<ClientBrand>('/client-brand', { signal }) });
/** A picture on a client's page, or the logo above it. */
export const clientPicture = (store: WorkspaceStore, id: string, size: 'full' | 'preview' = 'preview') => `/api/v1/workspaces/${store.id}/client-pictures/${id}?size=${size}`;
/** What was decided doesn't change any more. */
export const receiptQuery = (store: WorkspaceStore, version: string) =>
  queryOptions({ queryKey: [...reviewsKey(store), 'receipt', version], queryFn: ({ signal }) => store.api.get<Receipt>(`/versions/${version}/receipt`, { signal }), staleTime: Infinity });

/** The picture of one version. A draft can get another one, and a page shows again what it already has under the same address. */
export const versionPicture = (store: WorkspaceStore, { id, revision }: Pick<ReviewVersion, 'id' | 'revision'>, size: 'full' | 'preview' = 'full') => `/api/v1/workspaces/${store.id}/versions/${id}/asset?size=${size}&r=${revision}`;

/** The answer to a change is shown at once. Lists and counts follow. */
export function keepRequest(store: WorkspaceStore, deliverable: Deliverable): void {
  const { queryKey } = requestQuery(store, deliverable.id);
  // One that is still under way may have been answered before the change, and would bring the old state back.
  void queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData(queryKey, deliverable);
  store.reviewsChanged();
}
