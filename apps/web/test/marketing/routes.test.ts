import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_PAGES, isAppPath, RouteKey } from '@threadbuz/contracts';
import { resolveActions, sourceGroup } from '../../src/marketing/actions.ts';
import { ARTICLES, isPublished, parseArticle, parseBlocks } from '../../src/marketing/content/articles.ts';
import { COMPARISONS, isCurrent } from '../../src/marketing/content/comparisons.ts';
import { RELEASED } from '../../src/marketing/content/released.ts';
import { FEATURES, footerColumns, holdback, isBuilt, isIndexable, navigation, PAGE_KEYS, PAGES, type NavLink } from '../../src/marketing/routes.ts';
import type { SiteSettings } from '../../src/marketing/settings.ts';
import { LAUNCH, publishArticles, settingsOf } from './support.ts';

const HOSTED = { APP_ORIGIN: 'https://demo.example.com' };
const built = (settings: SiteSettings) => PAGE_KEYS.filter((key) => isBuilt(key, settings));

describe('the page registry', () => {
  it('holds the 24 public pages, each with its own address, title and description', () => {
    expect(PAGE_KEYS).toHaveLength(24);
    expect([...PAGE_KEYS, 'missing'].sort()).toEqual([...RouteKey.options].sort());
    for (const field of ['path', 'title', 'description'] as const) expect(new Set(PAGE_KEYS.map((key) => PAGES[key][field])).size, field).toBe(24);
  });
  it.each(PAGE_KEYS)('%s has a plain address and a complete result for search engines', (key) => {
    const { path, title, description } = PAGES[key];
    expect(path).toMatch(/^\/$|^(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+$/);
    expect(title.match(/ThreadBuz/g)).toHaveLength(1);
    expect(title.length).toBeLessThanOrEqual(75);
    expect(description).toMatch(/[.]$/);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(isAppPath(path)).toBe(false);
  });
  it('leads to every page from the content of another one, except for those that belong to the menus and the footer', () => {
    const reached = new Set(PAGE_KEYS.flatMap((key) => [...PAGES[key].related, PAGES[key].parent].filter((to) => to !== key)));
    expect(PAGE_KEYS.filter((key) => !reached.has(key))).toEqual(['home', 'contact', 'privacy', 'terms', 'status']);
  });
  it('leaves the application alone', () => {
    for (const path of [...APP_PAGES, '/w/0190', '/w/0190/c/0191', '/w/0190/c/0191/t/0192']) expect(isAppPath(path), path).toBe(true);
    for (const path of ['/', '/w', '/w/', '/workspace', '/opened', '/signin/x', '/api', '/api/v1/me', '/socket.io', '/review/x']) expect(isAppPath(path), path).toBe(false);
  });
});

describe('buttons', () => {
  const show = (offer: { signin: boolean; signup: boolean }, workspace = false, here = '/') => {
    const { header, primary, secondary, afterDemo } = resolveActions(offer, workspace, here);
    const text = (action: { label: string; href: string } | null) => action && `${action.label} → ${action.href}`;
    return { header: header.map(text), primary: text(primary), secondary: text(secondary), afterDemo: text(afterDemo) };
  };
  const PREVIEW = { signin: false, signup: false };
  const PILOT = { signin: true, signup: false };
  const PUBLIC = { signin: true, signup: true };
  it('in a preview', () => {
    expect(show(PREVIEW)).toEqual({ header: ['Try the demo → /demo'], primary: 'Try the demo → /demo', secondary: 'See how it works → /#how-it-works', afterDemo: 'Compare plans → /pricing' });
  });
  it('in an invitation-only pilot', () => {
    expect(show(PILOT)).toEqual({ header: ['Sign in → /signin', 'Try the demo → /demo'], primary: 'Try the demo → /demo', secondary: 'See plans → /pricing', afterDemo: 'Compare plans → /pricing' });
  });
  it('with open sign-up', () => {
    expect(show(PUBLIC)).toEqual({ header: ['Sign in → /signin', 'Start a workspace → /start'], primary: 'Start a workspace → /start', secondary: 'View demo → /demo', afterDemo: 'Start a workspace → /start' });
  });
  it.each([PILOT, PUBLIC])('for somebody with a workspace', (offer) => {
    expect(show(offer, true)).toEqual({ header: ['Open workspace → /open'], primary: 'Open workspace → /open', secondary: 'View demo → /demo', afterDemo: 'Open workspace → /open' });
  });
  it('ignore a workspace where nobody can sign in', () => {
    expect(show(PREVIEW, true)).toEqual(show(PREVIEW));
  });
  it('never lead to the page they stand on', () => {
    expect(show(PREVIEW, false, '/demo')).toMatchObject({ header: [], primary: 'See how it works → /#how-it-works', secondary: null });
    expect(show(PILOT, false, '/pricing')).toMatchObject({ primary: 'Try the demo → /demo', secondary: null });
    expect(show(PUBLIC, false, '/demo')).toMatchObject({ primary: 'Start a workspace → /start', secondary: null });
  });
  it('know a visit only by the kind of page it came from', () => {
    expect(['/', '/pricing', '/features/threads', '/compare/slack', '/blog/x', '/demo', '/w/1/c/2', ''].map(sourceGroup)).toEqual(['home', 'pricing', 'feature', 'comparison', 'article', 'direct', 'direct', 'direct']);
  });
});

describe('what a release leaves out', () => {
  const linksOf = (settings: SiteSettings): NavLink[] => [...navigation(settings).flatMap((item) => ('items' in item ? item.items : [item])), ...footerColumns(settings).flatMap((column) => column.items)];
  const ALWAYS = ['home', 'demo', 'pricing', 'features', ...FEATURES, 'compare', 'slack', 'pumble', 'microsoft_teams', 'planable', 'resources', 'approval_checklist'];
  it.each([
    ['a preview', { ...HOSTED }, ALWAYS],
    ['a pilot', { ...HOSTED, SITE_MODE: 'pilot' }, [...ALWAYS, 'status']],
    ['a pilot with support', { ...HOSTED, SITE_MODE: 'pilot', SUPPORT_CONTACT: 'help@example.com' }, [...ALWAYS, 'contact', 'status']],
  ])('%s', (_, env, pages) => {
    const settings = settingsOf(env);
    expect(built(settings)).toEqual(pages);
    // Nothing links to a page that isn't there, and no menu is empty.
    for (const link of linksOf(settings)) expect(built(settings).map((key) => PAGES[key].path), link.href).toContain(link.href);
    for (const group of [...navigation(settings), ...footerColumns(settings)]) if ('items' in group) expect(group.items.length).toBeGreaterThan(0);
    expect(linksOf(settings).filter((link) => link.note)).toEqual([]);
  });
  it('is all there for review on this machine, and marked', () => {
    const settings = settingsOf();
    expect(built(settings)).toHaveLength(24);
    expect(linksOf(settings).filter((link) => link.note).map((link) => link.label)).toContain('Blog');
  });
  it('offers the demo in one place of the header only', () => {
    const inMenu = (env: Record<string, string>) => navigation(settingsOf(env)).some((item) => 'items' in item && item.items.some((link) => link.to === 'demo'));
    expect([inMenu(HOSTED), inMenu({ ...HOSTED, SITE_MODE: 'pilot' }), inMenu(LAUNCH)]).toEqual([false, false, true]);
  });
  it('hides a comparison once its evidence is old, missing or from the future', () => {
    const { slack } = COMPARISONS;
    expect([['2026-12-22', true], ['2027-03-22', true], ['2027-03-23', false], ['2026-12-21', false]].map(([day, ok]) => isCurrent(slack, day as string) === ok)).toEqual([true, true, true, true]);
    const unsure = { ...slack, rows: slack.rows.map((row, index) => (index ? row : { ...row, claim: { ...row.claim, state: 'unconfirmed' as const } })) };
    expect(isCurrent(unsure, '2026-12-22')).toBe(false);
    const later = settingsOf(HOSTED, { today: '2027-06-01' });
    expect(built(later)).not.toContain('compare');
    expect(navigation(later).map((item) => item.label)).toEqual(['Product', 'Pricing', 'Resources']);
  });
  it('keeps unfinished help and policies back until their milestones pass', () => {
    const settings = settingsOf(LAUNCH);
    expect((['export', 'privacy', 'terms'] as const).map((key) => holdback(key, settings))).toEqual([expect.any(String), expect.any(String), expect.any(String)]);
    const later = settingsOf(LAUNCH, { released: { ...RELEASED, exports: true, policies: true } });
    expect((['export', 'privacy', 'terms'] as const).map((key) => holdback(key, later))).toEqual([null, null, null]);
    expect(navigation(later).find((item) => 'items' in item && item.id === 'resources')).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ label: 'Export help' })]) as unknown });
  });
  it('lists pages for search engines only where the owner wants it, and never tools or live states', () => {
    for (const env of [{}, HOSTED, { ...HOSTED, SITE_MODE: 'pilot' }]) expect(PAGE_KEYS.filter((key) => isIndexable(key, settingsOf(env)))).toEqual([]);
    const restore = publishArticles('2026-12-20');
    try {
      expect(PAGE_KEYS.filter((key) => !isIndexable(key, settingsOf(LAUNCH)))).toEqual(['demo', 'export', 'privacy', 'terms', 'status']);
      expect(isIndexable('pricing', settingsOf({ ...LAUNCH, PRICING_CONFIRMED: 'false' }))).toBe(false);
      // Before the launch, the owner can already let people find what is finished.
      expect(PAGE_KEYS.filter((key) => !isIndexable(key, settingsOf({ SITE_MODE: 'pilot', PUBLIC_SITE_ORIGIN: 'https://www.example.com', MARKETING_INDEXABLE: 'true' })))).toEqual(['demo', 'pricing', 'export', 'contact', 'privacy', 'terms', 'status']);
    } finally {
      restore();
    }
  });
});

describe('articles', () => {
  const source = (top: string, body = 'Text.') => `---\nslug: a\ntitle: A\ndescription: B.\n${top}\nrelated: blog\nnext: Go -> demo\n---\n${body}\n`;
  it('name nobody who has not agreed, and no day that is still to come', () => {
    const folder = new URL('../../src/marketing/content/articles/', import.meta.url);
    const today = new Date().toISOString().slice(0, 10);
    const files = readdirSync(folder);
    expect(files).toHaveLength(Object.keys(ARTICLES).length);
    for (const file of files) {
      const { byline, published, updated } = parseArticle(readFileSync(new URL(file, folder), 'utf8'), file);
      expect(byline, file).toBeNull();
      for (const day of [published, updated]) if (day) expect(day <= today, `${file}: ${day}`).toBe(true);
    }
  });
  it('appear on their day, not before', () => {
    const article = parseArticle(source('state: published\npublished: 2027-01-15'), 'a.md');
    expect(['2027-01-14', '2027-01-15', '2027-02-01'].map((day) => isPublished(article, day))).toEqual([false, true, true]);
  });
  it.each([['state: published', /the day it went live/], ['state: ready', /draft or published/], ['state: published\npublished: 15.1.2027', /a day such as/], ['state: published\npublished: 2027-01-15\nupdated: 2027-01-14', /after published/], ['state: draft\nupdated: 2027-01-14', /after published/]])('refuse %j', (top, message) => {
    expect(() => parseArticle(source(top), 'a.md')).toThrow(message);
  });
  it('turn into data, so their text can’t become markup', () => {
    expect(parseBlocks('## A <b>\n\nUse `a.png` & <script>\n\n> One\n>\n> Two')).toEqual([
      { type: 'heading', text: 'A <b>' },
      { type: 'paragraph', content: [{ type: 'text', text: 'Use ' }, { type: 'code', text: 'a.png' }, { type: 'text', text: ' & <script>' }] },
      { type: 'quote', paragraphs: [[{ type: 'text', text: 'One' }], [{ type: 'text', text: 'Two' }]] },
    ]);
  });
});
