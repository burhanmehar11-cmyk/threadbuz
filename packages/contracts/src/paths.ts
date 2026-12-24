/**
 * Addresses of the private application. Everything else is either a public page or does not exist. The server, the
 * hosted routes and the development server all decide with this one pattern.
 */
export const APP_PATHS = /^\/(?:open|signin|signup|forgot|reset|verify|join|start|operator|w\/[^/]+(?:\/.*)?)$/;
export const isAppPath = (pathname: string): boolean => APP_PATHS.test(pathname);
/** Its fixed addresses, without the ones that name a workspace. */
export const APP_PAGES = ['/open', '/signin', '/signup', '/forgot', '/reset', '/verify', '/join', '/start', '/operator'] as const;
/**
 * What a client opens from their mailbox: one review, or the page the team keeps for them. It is a document of its own with nothing of the application in it. A link that
 * was copied badly opens it as well, so that somebody is told what is wrong with it.
 */
export const REVIEW_PATHS = /^\/(?:review|client)\/[^/]+$/;
export const isReviewPath = (pathname: string): boolean => REVIEW_PATHS.test(pathname);
/** 32 random bytes, as they stand in such a link. */
export const LOCATOR = /^[A-Za-z0-9_-]{43}$/;
/** Where the application decides by itself how a visit continues: an invitation, the last conversation or signing in. */
export const OPEN_PATH = '/open';
