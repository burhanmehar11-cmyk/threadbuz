import { QueryObserver } from '@tanstack/react-query';
import { PAGE_USER, type Me } from '@threadbuz/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiAs, isCode } from '../src/data/api.ts';
import { meQuery, queryClient, refreshMe, replaceSession } from '../src/data/session.ts';

vi.hoisted(() => void Object.assign(globalThis, { window: new EventTarget() }));

const MAYA = { user: { id: 'maya', email: 'maya@example.com', name: 'Maya', emailVerified: true, mfaEnabled: false }, workspaces: [], canCreateWorkspace: true } as Me;
const ZOE: Me = { ...MAYA, user: { ...MAYA.user, id: 'zoe' } };

/** A server on which one account is signed in at a time. Requests that a page makes for somebody else are refused. */
function server(first: Me | null) {
  const state = { me: first, asked: [] as string[], took: 0 };
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (state.asked.push(path) > 200) throw new Error('This never ends');
    const { me } = state;
    if (state.took) await new Promise((resolve) => setTimeout(resolve, state.took));
    const page = new Headers(init.headers).get(PAGE_USER);
    if (!me || (page && page !== me.user.id)) return Response.json({ error: { code: 'unauthenticated', message: 'Sign in to continue.' } }, { status: 401 });
    return Response.json(path === '/api/v1/me' ? me : {});
  });
  return state;
}
let stop = () => {};
/** Keeps the answer on the screen, as every page does. */
async function open() {
  stop = new QueryObserver(queryClient, meQuery).subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
}
const shown = () => queryClient.getQueryData<Me | null>(['me']);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stop();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a session that ends while a page is open', () => {
  it('is noticed with one question when the server says so', async () => {
    const state = server(MAYA);
    await open();
    expect(shown()).toEqual(MAYA);
    state.me = null;
    void refreshMe();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(shown()).toBeNull();
    expect(state.asked).toEqual(['/api/v1/me', '/api/v1/me']);
  });
  it('is noticed by the next request of any kind, and several at once ask only one question', async () => {
    const state = server(MAYA);
    await open();
    Object.assign(state, { me: null, took: 50, asked: [] });
    const requests = Array.from({ length: 5 }, (_, n) => new Promise((resolve) => setTimeout(resolve, n * 10)).then(() => apiAs('maya').get(`/rooms/${n}`)));
    const answers = Promise.allSettled(requests);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await answers).every((answer) => answer.status === 'rejected' && isCode(answer.reason, 'unauthenticated'))).toBe(true);
    expect(shown()).toBeNull();
    expect(state.asked.filter((path) => path === '/api/v1/me')).toHaveLength(1);
  });
  it('gives way to the account that signed in to this browser meanwhile', async () => {
    const state = server(MAYA);
    await open();
    queryClient.setQueryData(['files', 'maya'], 'hers alone');
    queryClient.setQueryData(['config'], 'the same for everyone');
    state.me = ZOE;
    await expect(apiAs('maya').get('/rooms/1')).rejects.toMatchObject({ code: 'unauthenticated' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(shown()).toEqual(ZOE);
    expect(state.asked).toHaveLength(3);
    // Nothing that was read for the first account is left for the second.
    expect([queryClient.getQueryData(['files', 'maya']), queryClient.getQueryData(['config'])]).toEqual([undefined, 'the same for everyone']);
  });
  it('is not mistaken for the end while a new password replaces it', async () => {
    const state = server(MAYA);
    await open();
    state.asked = [];
    // The old session is gone, and the server says so, before the new one reaches this browser.
    const change = replaceSession(async () => {
      state.me = null;
      void refreshMe();
      await new Promise((resolve) => setTimeout(resolve, 2000));
      state.me = MAYA;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect([state.asked, shown()]).toEqual([[], MAYA]);
    await vi.advanceTimersByTimeAsync(1);
    await change;
    await vi.advanceTimersByTimeAsync(60_000);
    expect([state.asked, shown()]).toEqual([['/api/v1/me'], MAYA]);
  });
  it('is not asked about by people who are signed out already', async () => {
    const state = server(null);
    await open();
    expect(shown()).toBeNull();
    await expect(apiAs('maya').get('/rooms/1')).rejects.toMatchObject({ code: 'unauthenticated' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.asked).toEqual(['/api/v1/me', '/api/v1/rooms/1']);
  });
});
