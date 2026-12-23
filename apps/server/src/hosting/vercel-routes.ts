import { APP_PAGES, APP_PATHS, REVIEW_PATHS, type SiteManifest } from '@threadbuz/contracts';
import { DOCUMENT, HASHED_FILES, SHARED_PICTURES } from '../http/site.ts';

type Headers = Record<string, string>;
export interface Route {
  src: string;
  dest?: string;
  headers?: Headers;
  status?: number;
  continue?: true;
  check?: true;
}
export interface HostingConfig {
  version: 3;
  routes: (Route | { handle: 'filesystem' })[];
  overrides: Record<string, { path?: string; contentType?: string }>;
  crons: { path: string; schedule: string }[];
}

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const oneOf = (paths: readonly string[]) => `^(?:${paths.map(literal).join('|')})$`;
const add = (src: string, headers: Headers): Route => ({ src, headers, continue: true });

/**
 * The routing table for Vercel, equal in effect to `site` in http/site.ts. The host compares addresses without regard to
 * capital letters, and of several headers with one name the last counts. https://vercel.com/docs/build-output-api
 */
export function hostingConfig(site: SiteManifest, security: Headers): HostingConfig {
  const pages = Object.entries(site.pages);
  const unlisted = pages.filter(([, page]) => !page.index).map(([address]) => address);
  // Outside the list nothing is redirected, so no address can send a visitor to another site.
  const known = [...pages.map(([address]) => address).filter((address) => address !== '/'), ...APP_PAGES];
  return {
    version: 3,
    routes: [
      add('^/(?!api(?:/|$)|socket\\.io(?:/|$)).*$', { ...security, 'cache-control': 'no-cache' }),
      add(oneOf(pages.map(([address]) => address)), DOCUMENT.public),
      ...(unlisted.length ? [add(oneOf(unlisted), DOCUMENT.unlisted)] : []),
      ...[APP_PATHS.source, REVIEW_PATHS.source, '^/(?:app|review)\\.html$'].map((address) => add(address, DOCUMENT.app)),
      add('^/assets/.*$', HASHED_FILES),
      add('^/social/.*$', SHARED_PICTURES),
      ...known.map((address): Route => ({ src: `^${literal(address)}/+$`, status: 308, headers: { Location: address } })),
      { src: '^/index\\.html$', status: 308, headers: { Location: '/' } },
      { handle: 'filesystem' },
      { src: '^/(?:api|socket\\.io)(?:/.*)?$', dest: '/api', check: true },
      { src: '^/(?:healthz|readyz)$', dest: '/api', check: true },
      ...known.filter((address) => site.pages[address]).map((address): Route => ({ src: `^${literal(address)}$`, status: 308, headers: { Location: address } })),
      { src: APP_PATHS.source, dest: '/app.html', check: true },
      { src: REVIEW_PATHS.source, dest: '/review.html', check: true },
      // A missing page stays a real 404.
      { src: '^/.*$', dest: '/404.html', status: 404 },
    ],
    overrides: {
      ...Object.fromEntries(pages.filter(([address]) => address !== '/').map(([address, { file }]) => [file, { path: address.slice(1) }])),
      'manifest.webmanifest': { contentType: 'application/manifest+json' },
      'feed.xml': { contentType: 'application/rss+xml; charset=utf-8' },
    },
    // Any request looks for overdue work. This one makes sure that there is one on a quiet day.
    crons: [{ path: '/readyz', schedule: '23 4 * * *' }],
  };
}
