import { QueryClient, useQuery } from '@tanstack/react-query';
import type { Me, PublicConfig } from '@threadbuz/contracts';
import { clearLocal } from '../lib/drafts.ts';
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

/** Null means signed out, which is an answer and not a failure. */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async ({ signal }): Promise<Me | null> => {
      try {
        const me = await api.get<Me>('/me', { signal });
        left = false;
        keepSignedIn(true);
        return me;
      } catch (error) {
        if (!isCode(error, 'unauthenticated')) throw error;
        keepSignedIn(false);
        return null;
      }
    },
    staleTime: 60_000,
    refetchOnWindowFocus: 'always',
  });
}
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

// Any request can be the first to learn that the session is over.
onSignedOut(() => {
  if (queryClient.getQueryData(['me'])) void refreshMe();
});

export async function signOut(userId: string): Promise<void> {
  try {
    await apiAs(userId).post('/auth/sign-out');
  } catch (error) {
    // Already signed out is what was asked for. Anything else must be said.
    if (!isCode(error, 'unauthenticated')) throw error;
  }
  clearLocal(userId);
  keepSignedIn(false);
  left = true;
  queryClient.setQueryData(['me'], null);
  forgetAccountData();
}
