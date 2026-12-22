/** Small notes this browser keeps across the trip to Google or to a mailbox. */
const INVITE = 'threadbuz.invite.v1';
const EMAIL = 'threadbuz.email.v1';
const NEXT = 'threadbuz.next.v1';
const LAST = 'threadbuz.last.v1';

const read = (key: string, store: Storage = localStorage): string | null => {
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null, store: Storage = localStorage) => {
  try {
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  } catch {
    // Without storage the person opens the link again.
  }
};

const ONE_TIME = /^\/(?:verify|reset|join)$/;
/** Read while the page loads and removed from the address bar at once, so it is not kept in history. */
const fragment = (() => {
  if (!ONE_TIME.test(location.pathname) || !location.hash) return null;
  const value = location.hash.slice(1);
  history.replaceState(history.state, '', location.pathname + location.search);
  return value;
})();
// Pasting a second link into the same tab only changes the part after the #, which does not load the page again.
window.addEventListener('hashchange', () => {
  if (ONE_TIME.test(location.pathname) && location.hash.length > 1) location.reload();
});
/** The one-time value that came with the link this page was opened from. */
export const linkToken = (): string | null => fragment;

export const pendingInvite = () => read(INVITE);
export const keepInvite = (token: string | null) => write(INVITE, token);
export const rememberedEmail = () => read(EMAIL) ?? '';
export const rememberEmail = (email: string | null) => write(EMAIL, email);

/** Where to go after signing in. Only addresses inside the app, so a link can never send someone elsewhere. */
const inside = (path: string | null) => (path && /^\/(?:w\/|ops(?:$|[/?]))/.test(path) ? path : null);
export const keepNext = (path: string | null) => write(NEXT, inside(path), sessionStorage);
export const nextPath = () => inside(read(NEXT, sessionStorage));
export const lastWorkspace = (userId: string) => read(`${LAST}:${userId}`);
export const rememberWorkspace = (userId: string, workspaceId: string | null) => write(`${LAST}:${userId}`, workspaceId);
