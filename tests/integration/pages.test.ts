import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SiteManifest } from '@threadbuz/contracts';
import { buildApp, loadConfig } from '@threadbuz/server';
import { createTestDatabase, type TestDatabase } from '@threadbuz/testkit';

/** A small web build, so these rules are tested on every machine and don't depend on the words of the real pages. */
const SITE: SiteManifest = {
  origin: 'https://www.example.com', mode: 'pilot', review: false, signin: true, signup: false,
  pages: { '/': { file: 'index.html', index: true }, '/demo': { file: 'demo.html', index: false }, '/features/threads': { file: 'features/threads.html', index: true } },
};
let db: TestDatabase;
let root: string;
let app: Awaited<ReturnType<typeof buildApp>>;
const write = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const start = (env: Record<string, string> = {}) => buildApp({ config: loadConfig({ ...process.env, ...db.env, APP_ENV: 'test', LOG_LEVEL: 'silent', WEB_ROOT: root, ALLOW_PUBLIC_SIGNUP: 'false', ...env }), pool: db.pool('app') });
beforeAll(async () => {
  db = await createTestDatabase();
  root = mkdtempSync(path.join(tmpdir(), 'tb-pages-'));
  write('site.json', JSON.stringify(SITE));
  for (const [name, file] of [['home', 'index.html'], ['demo', 'demo.html'], ['threads', 'features/threads.html'], ['application', 'app.html'], ['review', 'review.html'], ['missing', '404.html']] as const) write(file, `<!doctype html><title>${name}</title>`);
  write('assets/site-1a.js', 'export {}');
  write('social/home.png', 'png');
  write('robots.txt', 'User-agent: *');
  app = await start();
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  rmSync(root, { recursive: true, force: true });
});
const titleOf = (body: string) => /<title>(\w+)/.exec(body)?.[1];

describe('a public page', () => {
  it.each([['/', 'home'], ['/features/threads', 'threads'], ['/features/threads?utm_source=x', 'threads']])('%s is finished HTML that is checked for changes on every visit', async (url, title) => {
    const first = await app.inject(url);
    expect([first.statusCode, titleOf(first.body), first.headers['content-type']]).toEqual([200, title, 'text/html; charset=utf-8']);
    expect(first.headers).toMatchObject({ 'cache-control': 'public, max-age=0, must-revalidate', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY' });
    expect(first.headers).not.toHaveProperty('x-robots-tag');
    expect(first.headers).not.toHaveProperty('cross-origin-opener-policy');
    expect(first.headers).not.toHaveProperty('set-cookie');
    const again = await app.inject({ url, headers: { 'if-none-match': String(first.headers.etag) } });
    expect([again.statusCode, again.body, again.headers['cache-control']]).toEqual([304, '', first.headers['cache-control']]);
  });
  it('says when it isn’t meant for search engines', async () => {
    expect((await app.inject('/demo')).headers['x-robots-tag']).toBe('noindex');
  });
  it('has one address', async () => {
    for (const [url, to] of [['/demo/', '/demo'], ['/Features/Threads?a=1', '/features/threads?a=1'], ['/features/threads//', '/features/threads'], ['/index.html', '/'], ['/SignIn/', '/signin']]) {
      const answer = await app.inject(url!);
      expect([answer.statusCode, answer.headers.location], url).toEqual([308, to]);
    }
    for (const url of ['/demo.html', '/features/threads.html', '/404.html', '/app.html', '/review.html', '/site.json']) expect((await app.inject(url)).statusCode, url).toBe(404);
  });
});

describe('the application', () => {
  it.each(['/open', '/signin', '/w/0190/c/0191'])('answers at %s without leaving a copy anywhere', async (url) => {
    const answer = await app.inject(url);
    expect([answer.statusCode, titleOf(answer.body)]).toEqual([200, 'application']);
    expect(answer.headers).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', 'cross-origin-opener-policy': 'same-origin' });
  });
});

describe('the page a client opens', () => {
  it.each([`/review/${'aB3_-'.repeat(8)}xyZ`, '/review/cut-off'])('answers at %s with a document of its own, whatever stands there', async (url) => {
    const answer = await app.inject(url);
    expect([answer.statusCode, titleOf(answer.body)]).toEqual([200, 'review']);
    // The address opens the way to somebody's work, so it is neither kept nor told to anybody.
    expect(answer.headers).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', 'cross-origin-opener-policy': 'same-origin' });
  });
});

describe('an unknown address', () => {
  it.each(['/missing', '/features', '/w', '/review', '/review/', '/review/one/two', '/demo/more', '/%2e%2e/%2e%2e/etc/passwd', '//evil.example/', '//evil.example//demo/'])('%s is a real 404 and leads nowhere else', async (url) => {
    const answer = await app.inject({ url: `http://localhost${url}` });
    expect([answer.statusCode, titleOf(answer.body), answer.headers.location, answer.headers['x-robots-tag']]).toEqual([404, 'missing', undefined, 'noindex']);
  });
  it('of the API stays an API answer', async () => {
    expect((await app.inject('/api/v1/missing')).json()).toMatchObject({ error: { code: 'not_found' } });
    expect((await app.inject({ method: 'POST', url: '/demo' })).statusCode).toBe(404);
  });
});

describe('files', () => {
  it('are kept for as long as their name allows', async () => {
    const header = async (url: string, name: string) => (await app.inject(url)).headers[name];
    expect(await header('/assets/site-1a.js', 'cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await header('/robots.txt', 'cache-control')).toBe('no-cache');
    expect(await header('/assets/site-1a.js', 'cross-origin-resource-policy')).toBe('same-origin');
    expect(await header('/social/home.png', 'cross-origin-resource-policy')).toBe('cross-origin');
  });
});

describe('a build made for something else', () => {
  // Valid settings of a hosted server. Starting it makes no connection with these logins.
  const login = (role: string) => `postgres://${role}:${'x'.repeat(24)}@db.example.com/threadbuz?sslmode=verify-full`;
  const HOSTED = {
    DATABASE_URL: login('app'), WORKER_DATABASE_URL: login('worker'), REVIEW_DATABASE_URL: login('review_portal'), OPS_DATABASE_URL: login('ops_reader'),
    APP_ENV: 'staging', APP_ORIGIN: 'https://www.example.com', MAIL_DRIVER: 'none', BETTER_AUTH_SECRET: 'a'.repeat(43), REVIEW_AUTH_SECRET: 'b'.repeat(43), OUTBOX_SECRET: 'c'.repeat(43),
    GOOGLE_CLIENT_ID: '1-a.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'GOCSPX-test',
  };
  const change = async (site: Partial<SiteManifest>, env: Record<string, string>) => {
    write('site.json', JSON.stringify({ ...SITE, ...site }));
    try {
      const other = await start(env);
      await other.ready();
      await other.close();
      return 'started';
    } catch (error) {
      return (error as Error).message;
    } finally {
      write('site.json', JSON.stringify(SITE));
    }
  };
  it('never goes online with drafts', async () => {
    expect(await change({ review: true }, {})).toBe('started');
    expect(await change({ review: true }, HOSTED)).toMatch(/can contain drafts/);
    expect(await change({}, HOSTED)).toBe('started');
  });
  it('never offers a sign-up the server refuses', async () => {
    expect(await change({ signup: true }, {})).toMatch(/offer signing up/);
    expect(await change({ signup: true }, { ALLOW_PUBLIC_SIGNUP: 'true' })).toBe('started');
  });
});
