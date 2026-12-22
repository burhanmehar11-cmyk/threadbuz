/** Turns the public pages into HTML while the site is built. Never part of what a browser loads. */
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { Events } from './analytics/Events.tsx';
import { Island } from './island.tsx';
import { Layout } from './layout.tsx';
import type { Ctx } from './page.tsx';
import { Contact, NotFound, Privacy, Status, Terms } from './pages/company.tsx';
import { CompareHub, ComparePage } from './pages/compare.tsx';
import { DemoPage } from './pages/demo.tsx';
import { FeaturePage, FeaturesHub } from './pages/features.tsx';
import { Home } from './pages/home.tsx';
import { Pricing } from './pages/pricing.tsx';
import { ApprovalChecklist, ArticlePage, BlogHub, ExportHelp, ResourcesHub } from './pages/resources.tsx';
import { isBuilt, isIndexable, offerOf, PAGE_KEYS, PAGES, type PageKey } from './routes.ts';
import { feed, robots, sitemap } from './seo/files.ts';
import { headOf, type Assets } from './seo/head.ts';
import type { SiteSettings } from './settings.ts';
import typeface from '@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2?url';
import homeStyles from './styles/home.css?url';
import noscript from './styles/noscript.css?url';

const VIEW: Record<PageKey, (props: { ctx: Ctx }) => ReactElement> = {
  home: Home, demo: DemoPage, pricing: Pricing,
  features: FeaturesHub, team_chat: FeaturePage, threads: FeaturePage, client_approvals: FeaturePage, search: FeaturePage,
  compare: CompareHub, slack: ComparePage, pumble: ComparePage, microsoft_teams: ComparePage, planable: ComparePage,
  resources: ResourcesHub, approval_checklist: ApprovalChecklist, export: ExportHelp,
  blog: BlogHub, request_client_approval: ArticlePage, name_creative_versions: ArticlePage, organize_client_channels: ArticlePage,
  contact: Contact, privacy: Privacy, terms: Terms, status: Status,
};
/** The developers' event viewer. It exists only next to the local test recorder. */
export const EVENTS_PATH = '/dev/events';

const EventsPage = () => (
  <div className="wrap page">
    <header className="page-top"><h1>Events in this browser</h1><p className="lead">Keep this page open and use the site in another tab. Nothing is stored or sent.</p></header>
    <Island name="Events" of={Events} props={{}} />
  </div>
);

export type Target = PageKey | 'missing' | 'events';
export function renderPage(target: Target, settings: SiteSettings, assets: Assets): string {
  const offer = offerOf(settings);
  const key = target === 'missing' || target === 'events' ? null : target;
  const here = key ? PAGES[key].path : '';
  const View = key ? VIEW[key] : null;
  const body = renderToString(
    <Layout settings={settings} offer={offer} here={here} page={key}>
      {View ? <View ctx={{ settings, offer, key: key!, here }} /> : target === 'events' ? <EventsPage /> : <NotFound />}
    </Layout>,
  );
  // React puts hints for early pictures in front of the content. They belong in the head.
  const hints = /^(?:<link rel="preload"[^>]*>)*/.exec(body)![0];
  const parts = [...body.matchAll(/data-island="(\w+)" data-when="load"/g)].flatMap(([, name]) => assets.islands[name!] ?? []);
  const preload = [...new Set([...assets.preload, ...parts])];
  const head = headOf(key ? { key } : { title: target === 'events' ? 'Events · ThreadBuz' : 'Page not found · ThreadBuz' }, settings, { ...assets, preload, styles: [...assets.styles, ...(key === 'home' ? [homeStyles] : [])] }, feed(settings) !== null);
  return [
    '<!doctype html>',
    '<html lang="en">',
    `<head>\n${head}\n<link rel="preload" as="font" type="font/woff2" href="${typeface}" crossorigin>\n${hints}<noscript><link rel="stylesheet" href="${noscript}"></noscript>\n</head>`,
    `<body data-route="${key ?? 'missing'}" data-signin="${offer.signin}">`,
    body.slice(hints.length),
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export interface BuiltPage {
  path: string;
  file: string;
  index: boolean;
  html: string;
}
export interface BuiltSite {
  pages: BuiltPage[];
  files: { file: string; body: string }[];
}
/** Everything this release publishes. Pages that are held back are not in it at all. */
export function renderSite(settings: SiteSettings, assets: Assets): BuiltSite {
  const pages: BuiltPage[] = PAGE_KEYS.filter((key) => isBuilt(key, settings)).map((key) => {
    const { path } = PAGES[key];
    return { path, file: path === '/' ? 'index.html' : `${path.slice(1)}.html`, index: isIndexable(key, settings), html: renderPage(key, settings, assets) };
  });
  if (settings.analytics === 'test') pages.push({ path: EVENTS_PATH, file: `${EVENTS_PATH.slice(1)}.html`, index: false, html: renderPage('events', settings, assets) });
  const optional = (file: string, body: string | null) => (body === null ? [] : [{ file, body }]);
  return {
    pages,
    files: [
      { file: '404.html', body: renderPage('missing', settings, assets) },
      { file: 'robots.txt', body: robots(settings) },
      ...optional('sitemap.xml', sitemap(settings)),
      ...optional('feed.xml', feed(settings)),
    ],
  };
}
