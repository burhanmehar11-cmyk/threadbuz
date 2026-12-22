import { ARTICLES, isPublished, type ArticleKey } from '../content/articles.ts';
import { isIndexable, PAGE_KEYS, PAGES, POSTS, type PageKey } from '../routes.ts';
import type { SiteSettings } from '../settings.ts';
import { escape } from './escape.ts';

/** Pages people may find through a search engine. Their dates are real ones or absent. */
export function sitemap(settings: SiteSettings): string | null {
  const pages = PAGE_KEYS.filter((key) => isIndexable(key, settings));
  if (!pages.length) return null;
  const changed = (key: PageKey) => {
    const article = (ARTICLES as Record<string, (typeof ARTICLES)[ArticleKey] | undefined>)[key];
    return article ? (article.updated ?? article.published) : null;
  };
  const entry = (key: PageKey) => `  <url><loc>${escape(settings.origin + PAGES[key].path)}</loc>${changed(key) ? `<lastmod>${changed(key)}</lastmod>` : ''}</url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map(entry).join('\n')}\n</urlset>\n`;
}

/**
 * Crawlers may open every page, because a page they can't open is one whose noindex they can't read. Private data is
 * protected by signing in, never by this file.
 */
export const robots = (settings: SiteSettings): string =>
  ['User-agent: *', 'Allow: /', 'Disallow: /api/', ...(settings.indexable && !settings.review ? ['', `Sitemap: ${settings.origin}/sitemap.xml`] : []), ''].join('\n');

/** Published articles, newest first. Without any there is no feed. */
export function feed(settings: SiteSettings): string | null {
  const posts = POSTS.filter((key) => isPublished(ARTICLES[key], settings.today)).sort((a, b) => ARTICLES[b].published!.localeCompare(ARTICLES[a].published!));
  if (!posts.length) return null;
  const items = posts.map((key) => {
    const { title, description, published } = ARTICLES[key];
    const url = escape(settings.origin + PAGES[key].path);
    return `    <item>\n      <title>${escape(title)}</title>\n      <link>${url}</link>\n      <guid isPermaLink="true">${url}</guid>\n      <pubDate>${new Date(`${published}T00:00:00Z`).toUTCString()}</pubDate>\n      <description>${escape(description)}</description>\n    </item>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>ThreadBuz field notes</title>',
    `    <link>${escape(settings.origin + PAGES.blog.path)}</link>`,
    `    <atom:link href="${escape(settings.origin)}/feed.xml" rel="self" type="application/rss+xml"/>`,
    `    <description>${escape(PAGES.blog.description)}</description>`,
    '    <language>en</language>',
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}
