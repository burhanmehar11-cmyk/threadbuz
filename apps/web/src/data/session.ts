import { QueryClient, queryOptions, useQuery } from '@tanstack/react-query';
import type { Me, PublicConfig } from '@threadbuz/contracts';
import { clearLocal } from '../lib/drafts.ts';
import { forgetPush } from '../lib/push.ts';
import { keepSignedIn } from '../lib/signed-in.ts';
import { ApiError, api, apiAs, isCode, onSignedOut } from './api.ts';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Only failures that can pass by themselves are worth repeating.
      retry: (count, error) => count < 2 && error instanceof ApiError && error.passing && error.code !== 'rate_limited',
      retryDelay: (attempt) => Math.min(8000, 700 * 2 ** attempt),
    },
  },
});

let left = false;
/** After signing out on purpose, the next person should not land where this one was. */
export const leftOnPurpose = () => left;

const LOCK = 'threadbuz.session';
/**
 * For work that gives this browser a new session, such as changing the password. The old session ends first, and the cookie
 * of the new one arrives a moment later. In between the answer to "who is signed in?" would be nobody, so no tab asks.
 */
export const replaceSession = <T>(work: () => Promise<T>): Promise<T> => navigator.locks.request(LOCK, work);

let lastUser: string | null = null;
/** Null means signed out, which is an answer and not a failure. */
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: ({ signal }) => navigator.locks.request(LOCK, { mode: 'shared' }, async (): Promise<Me | null> => {
    try {
      const me = await api.get<Me>('/me', { signal });
      // A session can also end by itself, and the next one belong to somebody else.
      if (lastUser !== null && lastUser !== me.user.id) forgetAccountData();
      lastUser = me.user.id;
      left = false;
      keepSignedIn(true);
      return me;
    } catch (error) {
      if (!isCode(error, 'unauthenticated')) throw error;
      keepSignedIn(false);
      return null;
    }
  }),
  staleTime: 60_000,
  refetchOnWindowFocus: 'always',
  // Asking extends the session, so a page that stays open for weeks keeps it.
  refetchInterval: 12 * 3600_000,
});
export const useMe = () => useQuery(meQuery);
export const refreshMe = () => queryClient.invalidateQueries({ queryKey: ['me'] });

export const useConfig = () =>
  useQuery({
    queryKey: ['config'],
    queryFn: async ({ signal }) => {
      const config = await api.get<PublicConfig>('/config', { signal });
      if (config.origin === location.origin) return config;
      // Sign-in and sockets work at one address only. A host can have more names, so the page moves there.
      location.replace(config.origin + location.pathname + location.search + location.hash);
      return new Promise<never>(() => undefined);
    },
    staleTime: Infinity,
  });

/** Everything read for one account is dropped before another one can appear. */
export function forgetAccountData(): void {
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' && query.queryKey[0] !== 'config' });
}

// Any request can be the first to learn that the session is over. Several at once need only one answer.
onSignedOut(() => {
  if (queryClient.getQueryData(['me'])) void queryClient.invalidateQueries({ queryKey: ['me'] }, { cancelRefetch: false });
});

/** `password` closes the account for good instead. */
export async function signOut(userId: string, close?: { password: string | undefined }): Promise<void> {
  try {
    await apiAs(userId).post(close ? '/auth/close' : '/auth/sign-out', close);
  } catch (error) {
    // Already signed out is what was asked for. Anything else must be said.
    if (!isCode(error, 'unauthenticated')) throw error;
  }
  void forgetPush();
  clearLocal(userId);
  keepSignedIn(false);
  left = true;
  queryClient.setQueryData(['me'], null);
  forgetAccountData();
}
