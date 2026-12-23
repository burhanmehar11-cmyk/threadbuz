import { describe, expect, it } from 'vitest';
import type { SiteManifest } from '@threadbuz/contracts';
import { hostingConfig, type Route } from '../src/hosting/vercel-routes.ts';

const site: SiteManifest = {
  origin: 'https://www.example.com', mode: 'pilot', review: false, signin: true, signup: false,
  pages: {
    '/': { file: 'index.html', index: true }, '/demo': { file: 'demo.html', index: false }, '/features': { file: 'features.html', index: true },
    '/features/threads': { file: 'features/threads.html', index: true }, '/compare/slack': { file: 'compare/slack.html', index: true },
  },
};
const FILES = ['index.html', 'demo.html', 'features.html', 'features/threads.html', 'compare/slack.html', 'app.html', 'review.html', '404.html', 'robots.txt', 'feed.xml', 'assets/site-1a.js', 'social/home.png'];
const config = hostingConfig(site, { 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' });
/** A file is served under the address its override gives it, and `index.html` also as its folder. */
const STATIC = new Map(FILES.flatMap((file): [string, string][] => {
  const address = `/${config.overrides[file]?.path ?? file}`;
  return address === '/index.html' ? [['/', file], [address, file]] : [[address, file]];
}));

/** The part of Vercel's documented routing that this table uses. Addresses are compared without regard to capitals. */
function request(path: string) {
  let headers: Record<string, string> = {};
  let status = 200;
  let checked = false;
  const answer = (file: string | null) => ({ file, status, headers });
  for (const route of config.routes) {
    if ('handle' in route) {
      checked = true;
      const file = STATIC.get(path);
      if (file) return answer(file);
      continue;
    }
    const { src, headers: added, status: set, dest, continue: goes } = route satisfies Route;
    if (!new RegExp(src, 'i').test(path)) continue;
    headers = { ...headers, ...added };
    if (set) status = set;
    if (goes) continue;
    if (dest === '/api') return answer('api');
    if (dest) return answer(STATIC.get(dest) ?? null);
    return answer(null);
  }
  expect(checked).toBe(true);
  return { file: null, status: 404, headers };
}

describe('the hosted routes', () => {
  it.each([['/', 'index.html'], ['/features', 'features.html'], ['/features/threads', 'features/threads.html']])('serve the public page %s for everybody', (path, file) => {
    expect(request(path)).toEqual({ file, status: 200, headers: { 'x-frame-options': 'DENY', 'cache-control': 'public, max-age=0, must-revalidate', 'referrer-policy': 'same-origin' } });
  });
  it('tell search engines which pages to skip', () => {
    expect(request('/demo').headers).toMatchObject({ 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=0, must-revalidate' });
  });
  it.each(['/open', '/signin', '/join', '/w/0190', '/w/0190/c/0191'])('serve the application at %s without keeping a copy', (path) => {
    expect(request(path)).toEqual({ file: 'app.html', status: 200, headers: { 'x-frame-options': 'DENY', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin' } });
  });
  it.each([`/review/${'aB3_-'.repeat(8)}xyZ`, '/review/cut-off'])('serve the client’s page at %s without keeping a copy', (path) => {
    expect(request(path)).toEqual({ file: 'review.html', status: 200, headers: { 'x-frame-options': 'DENY', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin' } });
  });
  it.each(['/api', '/api/v1/me', '/api/review/abc/code', '/socket.io/', '/readyz', '/healthz'])('leave %s to the server', (path) => {
    expect(request(path)).toMatchObject({ file: 'api', status: 200 });
  });
  it('add nothing to what the server answers itself', () => {
    expect(request('/api/v1/me').headers).toEqual({});
    expect(request('/socket.io/').headers).toEqual({});
  });
  it.each([['/demo/', '/demo'], ['/features/threads//', '/features/threads'], ['/signin/', '/signin'], ['/Features/Threads', '/features/threads'], ['/DEMO', '/demo'], ['/index.html', '/']])('move %s to its one address', (path, to) => {
    expect(request(path)).toMatchObject({ file: null, status: 308, headers: { Location: to } });
  });
  it.each(['/missing', '/blog/a-draft', '/features/missing', '/w', '/review', '/review/one/two', '/apis', '/%2e%2e/secret', '//evil.example/', '/evil.example//'])('answer %s with a real 404', (path) => {
    const result = request(path);
    expect(result).toMatchObject({ file: '404.html', status: 404 });
    expect(result.headers).not.toHaveProperty('Location');
  });
  it('keep hashed files for a year and let other sites show the pictures of shared links', () => {
    expect(request('/assets/site-1a.js').headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(request('/social/home.png').headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(request('/robots.txt').headers['cache-control']).toBe('no-cache');
    expect(config.overrides['feed.xml']?.contentType).toContain('application/rss+xml');
  });
  it('never offer a page under its file name', () => {
    for (const path of ['/demo.html', '/features/threads.html', '/site.json']) expect(request(path).status, path).toBe(404);
  });
});
