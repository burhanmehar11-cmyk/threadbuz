import { ARTICLES, isPublished, type Article, type ArticleKey } from '../content/articles.ts';
import { faq } from '../content/faq.ts';
import { trail } from '../page.tsx';
import { isIndexable, PAGES, type PageKey } from '../routes.ts';
import type { SiteSettings } from '../settings.ts';
import { COVER_SIZE, coverAlt, coverPath } from './covers.ts';
import { escape, scriptJson } from './escape.ts';

/** Addresses of the built files. */
export interface Assets {
  entry: string;
  /** Scripts the entry always needs, loaded early. */
  preload: string[];
  styles: string[];
  /** Scripts of each interactive part, by its name. */
  islands: Record<string, string[]>;
}

const publishedArticle = (key: PageKey, settings: SiteSettings): Article | null => {
  const article = ARTICLES[key as ArticleKey] as Article | undefined;
  return article && isPublished(article, settings.today) ? article : null;
};

/** Describes only what the page shows. Unknown facts are left out instead of filled in. */
export function structuredData(key: PageKey, settings: SiteSettings): object[] {
  const at = (path: string) => settings.origin + path;
  const data: object[] = [];
  if (key === 'home') {
    data.push(
      { '@context': 'https://schema.org', '@type': 'WebSite', name: 'ThreadBuz', url: at('/') },
      { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq(settings).map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })) },
    );
  }
  const steps = trail(key);
  if (steps.length) {
    data.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: steps.map((step, index) => ({ '@type': 'ListItem', position: index + 1, name: PAGES[step].label, item: at(PAGES[step].path) })),
    });
  }
  const article = publishedArticle(key, settings);
  if (article) {
    data.push({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: article.title,
      description: article.description,
      image: at(coverPath(PAGES[key].family)),
      datePublished: article.published,
      ...(article.updated ? { dateModified: article.updated } : {}),
      ...(article.byline ? { author: { '@type': 'Person', name: article.byline } } : {}),
      mainEntityOfPage: at(PAGES[key].path),
    });
  }
  return data;
}

const meta = (name: string, content: string) => `<meta ${name.includes(':') && !name.startsWith('twitter') ? 'property' : 'name'}="${name}" content="${escape(content)}">`;

export function headOf(page: { key: PageKey } | { title: string }, settings: SiteSettings, assets: Assets, feed: boolean): string {
  const tags = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light">',
    '<meta name="theme-color" content="#321542">',
    '<link rel="icon" type="image/svg+xml" href="/ThreadBuz.svg">',
  ];
  if ('key' in page) {
    const { key } = page;
    const { title, description, path, family } = PAGES[key];
    const url = settings.origin + path;
    const article = publishedArticle(key, settings);
    tags.push(
      `<title>${escape(title)}</title>`,
      meta('description', description),
      `<link rel="canonical" href="${escape(url)}">`,
      ...(isIndexable(key, settings) ? [] : [meta('robots', 'noindex')]),
      meta('og:site_name', 'ThreadBuz'),
      meta('og:type', family === 'blog' && key !== 'blog' ? 'article' : 'website'),
      meta('og:title', title),
      meta('og:description', description),
      meta('og:url', url),
      meta('og:image', settings.origin + coverPath(family)),
      meta('og:image:width', String(COVER_SIZE.width)),
      meta('og:image:height', String(COVER_SIZE.height)),
      meta('og:image:alt', coverAlt(family)),
      meta('twitter:card', 'summary_large_image'),
      ...(article ? [meta('article:published_time', article.published!), ...(article.updated ? [meta('article:modified_time', article.updated)] : [])] : []),
      ...structuredData(key, settings).map((data) => `<script type="application/ld+json">${scriptJson(data)}</script>`),
    );
  } else tags.push(`<title>${escape(page.title)}</title>`, meta('robots', 'noindex'));
  if (feed) tags.push('<link rel="alternate" type="application/rss+xml" title="ThreadBuz field notes" href="/feed.xml">');
  tags.push(
    ...assets.styles.map((href) => `<link rel="stylesheet" href="${escape(href)}">`),
    ...assets.preload.map((href) => `<link rel="modulepreload" href="${escape(href)}">`),
    `<script type="module" src="${escape(assets.entry)}"></script>`,
  );
  return tags.join('\n');
}
