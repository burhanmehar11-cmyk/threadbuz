import type { AppDeliveries, AppList, CommandResult, RoomApps } from '@threadbuz/contracts';
import { queryOptions } from '@tanstack/react-query';
import type { WorkspaceStore } from './workspace.ts';

export const appsQuery = (store: WorkspaceStore) => queryOptions({ queryKey: ['apps', store.id], queryFn: ({ signal }) => store.api.get<AppList>('/apps', { signal }), staleTime: 0 });
export const deliveriesQuery = (store: WorkspaceStore, id: string) =>
  queryOptions({ queryKey: ['apps', store.id, id], queryFn: ({ signal }) => store.api.get<AppDeliveries>(`/apps/${id}/deliveries`, { signal }), staleTime: 0, refetchInterval: 4000 });
export const roomAppsQuery = (store: WorkspaceStore, roomId: string) =>
  queryOptions({ queryKey: ['room-apps', store.id, roomId], queryFn: ({ signal }) => store.api.get<RoomApps>(`/rooms/${roomId}/apps`, { signal }), staleTime: 60_000, retry: false });

/** `/word and the rest`. Anything else that begins with a slash is an ordinary message. */
export function commandIn(text: string, known: readonly { command: string | null }[]): { command: string; text: string } | null {
  const [, command, rest] = /^\/([a-z][a-z0-9-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim()) ?? [];
  const word = command?.toLowerCase();
  return word && known.some((app) => app.command === word) ? { command: word, text: rest ?? '' } : null;
}
export const callApp = (store: WorkspaceStore, roomId: string, call: { command: string; text: string }) => store.api.post<CommandResult>(`/rooms/${roomId}/commands`, call);
