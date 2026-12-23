import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { RELEASED } from '../../src/marketing/content/released.ts';
import { renderPage, renderSite, type BuiltSite } from '../../src/marketing/render.tsx';
import { isBuilt, PAGE_KEYS, PAGES, type PageKey } from '../../src/marketing/routes.ts';
import { escape, scriptJson } from '../../src/marketing/seo/escape.ts';
import { COVERS } from '../../src/marketing/seo/covers.ts';
import type { Assets } from '../../src/marketing/seo/head.ts';
import type { SiteSettings } from '../../src/marketing/settings.ts';
import { drawnFrom, RECORD } from '../../site/covers.ts';
import { LAUNCH, publishArticles, settingsOf } from './support.ts';

const ASSETS: Assets = { entry: '/assets/site.js', preload: ['/assets/react.js'], styles: ['/assets/site.css'], islands: { Header: ['/assets/header.js'], Demo: ['/assets/demo.js'], Walkthrough: ['/assets/walkthrough.js'] } };
const HOSTED = { APP_ORIGIN: 'https://demo.example.com', SITE_MODE: 'pilot', PLAN_PRICES: 'studio=11,agency=22' };
const page = (key: PageKey, settings: SiteSettings) => renderPage(key, settings, ASSETS);
const content = (html: string) => /<main[^>]*>([\s\S]*)<\/main>/.exec(html)![1]!;
const data = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((match) => JSON.parse(match[1]!) as Record<string, unknown>);
const file = (site: BuiltSite, name: string) => site.files.find((item) => item.file === name)?.body;

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
});

describe('a finished page', () => {
  it.each(PAGE_KEYS)('%s leads where the registry says', (key) => {
    const settings = settingsOf();
    const html = content(page(key, settings));
    const linked = PAGE_KEYS.filter((to) => to !== key && to !== 'home' && to !== PAGES[key].parent && new RegExp(`href="${PAGES[to].path}"`).test(html));
    expect(linked.sort()).toEqual([...new Set(PAGES[key].related)].filter((to) => isBuilt(to, settings)).sort());
  });
  it('is the same for everybody', () => {
    // Signing in changes nothing in the file. The browser asks afterwards, so a cached copy has nothing to give away.
    expect(page('home', settingsOf(HOSTED))).not.toMatch(/Open workspace|\/w\//);
  });
  it('loads the parts it starts with early, and the others when they come near', () => {
    const html = page('home', settingsOf());
    expect(html).toContain('<link rel="modulepreload" href="/assets/header.js">');
    expect(html).not.toContain('/assets/walkthrough.js');
    expect(html).not.toContain('/assets/demo.js');
    expect(page('demo', settingsOf())).toContain('<link rel="modulepreload" href="/assets/demo.js">');
  });
  it('explains the demo without scripts', () => {
    const html = page('demo', settingsOf());
    const plain = /<noscript>([\s\S]*?)<\/noscript>/.exec(content(html))![1]!;
    for (const text of ['need JavaScript', 'Sola is almost here.', 'Sola arrives Friday.', 'Version 2 approved', 'Please mention Friday in the caption.']) expect(plain).toContain(text);
  });
});

describe('prices', () => {
  it('stay out of a hosted build until they are confirmed', () => {
    const everything = JSON.stringify(renderSite(settingsOf(HOSTED), ASSETS));
    expect(everything).not.toMatch(/\$11|\$22|\$0 for/);
    expect(everything).not.toContain('Proposed plans');
    const html = content(page('pricing', settingsOf(HOSTED)));
    expect(html).toContain('Pricing is being tested. Try the free demo.');
    expect(html).not.toContain('data-island="PlanFit"');
  });
  it('are called a proposal on this machine', () => {
    for (const key of ['home', 'pricing'] as const) {
      const html = content(page(key, settingsOf({ PLAN_PRICES: 'studio=11,agency=22' })));
      expect(html.indexOf('Proposed plans · Prices and limits may change. No payment is collected here.')).toBeGreaterThan(0);
      expect(html.indexOf('Proposed plans')).toBeLessThan(html.indexOf('$11'));
    }
  });
  it('appear once confirmed, with rules that wait for their own tests', () => {
    const rules = 'Archiving a project frees the active slot.';
    expect(content(page('pricing', settingsOf(LAUNCH)))).toContain('$11 per month');
    expect(content(page('pricing', settingsOf(LAUNCH, { released: { ...RELEASED, entitlements: false } })))).not.toContain(rules);
    expect(content(page('pricing', settingsOf(LAUNCH)))).toContain(rules);
  });
});

describe('words about real reviews', () => {
  it('wait until real reviews work', () => {
    const before = content(page('home', settingsOf(LAUNCH)));
    expect(before).toContain('Follow one campaign from the first team message');
    expect(before).not.toContain('After verifying their email');
    const after = content(page('home', settingsOf(LAUNCH, { released: { ...RELEASED, reviews: true } })));
    expect(after).toContain('Send your client the image and caption for review.');
    expect(after).toContain('After verifying their email, the reviewer sees the selected version');
    expect(after).toContain('Start with one channel, one draft and one client decision.');
  });
});

describe('what search engines read', () => {
  it('describes a site, the way to a page and published articles, and nothing else', () => {
    restore = publishArticles('2026-12-20');
    const settings = settingsOf(LAUNCH);
    const kinds = (key: PageKey) => data(page(key, settings)).map((item) => item['@type']);
    expect(kinds('home')).toEqual(['WebSite', 'FAQPage']);
    expect(kinds('pricing')).toEqual([]);
    expect(kinds('threads')).toEqual(['BreadcrumbList']);
    expect(kinds('request_client_approval')).toEqual(['BreadcrumbList', 'BlogPosting']);
    const article = data(page('request_client_approval', settings))[1]!;
    expect(article).toMatchObject({ datePublished: '2026-12-20', mainEntityOfPage: 'https://www.example.com/blog/request-client-approval', image: 'https://www.example.com/social/blog.jpg' });
    // Nobody agreed to be named, and nothing was changed since.
    expect(Object.keys(article)).not.toEqual(expect.arrayContaining(['author']));
    expect(Object.keys(article)).not.toEqual(expect.arrayContaining(['dateModified']));
  });
  it('repeats the visible questions and answers word for word', () => {
    for (const env of [HOSTED, LAUNCH]) {
      const html = page('home', settingsOf(env));
      const shown = [...html.matchAll(/<details[^>]*><summary>([\s\S]*?)<\/summary><p>([\s\S]*?)<\/p><\/details>/g)].map(([, question, answer]) => [question, answer]);
      const told = (data(html)[1] as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] }).mainEntity.map((item) => [escape(item.name), escape(item.acceptedAnswer.text)]);
      expect(shown.length).toBeGreaterThan(10);
      expect(told).toEqual(shown);
    }
  });
  it('gives the same steps as the visible path', () => {
    const html = page('slack', settingsOf());
    const steps = (data(html)[0] as { itemListElement: { name: string; item: string }[] }).itemListElement;
    expect(steps.map((step) => step.name)).toEqual(['Home', 'All comparisons', 'Slack']);
    const crumbs = /<nav class="crumbs"[\s\S]*?<\/nav>/.exec(html)![0].replace(/<[^>]+>/g, '|').split('|').filter(Boolean);
    expect(crumbs).toEqual(steps.map((step) => step.name));
  });
  it('can’t be broken by a text', () => {
    const nasty = '</script><script>alert(1)</script><!-- &   "';
    const json = scriptJson({ nasty });
    expect(json).not.toMatch(/<|\u2028/);
    expect(JSON.parse(json)).toEqual({ nasty });
    expect(escape(nasty)).not.toMatch(/[<>"]/);
  });
  it('lists exactly the pages of a launch, with real dates only', () => {
    restore = publishArticles('2026-12-20');
    const site = renderSite(settingsOf(LAUNCH), ASSETS);
    const map = file(site, 'sitemap.xml')!;
    const listed = [...map.matchAll(/<loc>https:\/\/www\.example\.com([^<]*)<\/loc>/g)].map((match) => match[1]);
    expect(listed).toEqual(site.pages.filter((item) => item.index).map((item) => item.path));
    expect(listed).toHaveLength(20);
    expect(map.match(/<lastmod>/g)).toHaveLength(3);
    expect(file(site, 'robots.txt')).toContain('Sitemap: https://www.example.com/sitemap.xml');
    expect(file(site, 'feed.xml')!.match(/<item>/g)).toHaveLength(3);
  });
  it('is told to keep out of anything that isn’t a launch, by the pages themselves', () => {
    for (const env of [{}, HOSTED]) {
      const site = renderSite(settingsOf(env), ASSETS);
      expect(file(site, 'sitemap.xml')).toBeUndefined();
      expect(file(site, 'feed.xml')).toBeUndefined();
      expect(file(site, 'robots.txt')).not.toContain('Sitemap');
      // A blocked page could not be read, and then its noindex would go unseen.
      expect(file(site, 'robots.txt')).toMatch(/^Allow: \/$/m);
      for (const item of site.pages) expect(item.html, item.path).toContain('<meta name="robots" content="noindex">');
    }
  });
});

describe('pictures for shared links', () => {
  it('show the current words', () => {
    // After changing a text or the artwork: pnpm --filter @threadbuz/web covers
    expect(JSON.parse(readFileSync(RECORD, 'utf8'))).toEqual(drawnFrom());
    expect(Object.keys(COVERS).sort()).toEqual([...new Set(PAGE_KEYS.map((key) => PAGES[key].family))].sort());
  });
});
