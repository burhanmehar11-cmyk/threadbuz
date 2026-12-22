import type { PageKey } from '../routes.ts';

export type Inline = { type: 'text' | 'code'; text: string };
export type Block = { type: 'heading'; text: string } | { type: 'paragraph'; content: Inline[] } | { type: 'quote'; paragraphs: Inline[][] };

export interface Article {
  slug: string;
  title: string;
  description: string;
  state: 'draft' | 'published';
  /** The day it really went live, and the day it last changed after that. */
  published: string | null;
  updated: string | null;
  /** A person who agreed to be named. Without one the page names nobody. */
  byline: string | null;
  related: PageKey[];
  next: { label: string; to: PageKey };
  blocks: Block[];
}
export type ArticleKey = 'request_client_approval' | 'name_creative_versions' | 'organize_client_channels';

const FILES = import.meta.glob<string>('./articles/*.md', { query: '?raw', import: 'default', eager: true });

const inline = (text: string): Inline[] =>
  text.split(/(`[^`]+`)/).filter(Boolean).map((part) => (/^`[^`]+`$/.test(part) ? { type: 'code', text: part.slice(1, -1) } : { type: 'text', text: part }));

/** The small part of Markdown these articles use. The result is data, so an article can never put markup on a page. */
export function parseBlocks(body: string): Block[] {
  return body.trim().split(/\n{2,}/).map((chunk): Block => {
    if (chunk.startsWith('## ')) return { type: 'heading', text: chunk.slice(3).trim() };
    if (chunk.startsWith('>')) {
      const text = chunk.split('\n').map((line) => line.replace(/^> ?/, '')).join('\n');
      return { type: 'quote', paragraphs: text.split(/\n{2,}/).map((part) => inline(part.replaceAll('\n', ' ').trim())) };
    }
    return { type: 'paragraph', content: inline(chunk.replaceAll('\n', ' ').trim()) };
  });
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function parseArticle(source: string, file: string): Article {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source);
  const wrong = (what: string): never => {
    throw new Error(`${file}: ${what}`);
  };
  if (!match) return wrong('the settings at the top are missing');
  const fields = Object.fromEntries(match[1]!.split('\n').map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]));
  const need = (key: string) => fields[key] || wrong(`${key} is missing`);
  const day = (key: string) => (!fields[key] ? null : DAY.test(fields[key]) && !Number.isNaN(Date.parse(fields[key])) ? fields[key] : wrong(`${key} is a day such as 2027-01-31`));
  const state = need('state');
  if (state !== 'draft' && state !== 'published') return wrong('state is draft or published');
  const published = day('published');
  const updated = day('updated');
  if (state === 'published' && !published) return wrong('a published article needs the day it went live');
  if (updated && (!published || updated < published)) return wrong('updated comes after published');
  const [label, to] = need('next').split('->').map((part) => part.trim());
  if (!label || !to) return wrong('next is a label, an arrow and a page');
  return {
    slug: need('slug'),
    title: need('title'),
    description: need('description'),
    state,
    published,
    updated,
    byline: fields.byline || null,
    related: need('related').split(',').map((item) => item.trim() as PageKey),
    next: { label, to: to as PageKey },
    blocks: parseBlocks(match[2]!),
  };
}

const load = (slug: string): Article => {
  const file = `./articles/${slug}.md`;
  const source = FILES[file];
  if (!source) throw new Error(`${file} is missing`);
  return parseArticle(source, file);
};
export const ARTICLES: Record<ArticleKey, Article> = {
  request_client_approval: load('request-client-approval'),
  name_creative_versions: load('name-creative-versions'),
  organize_client_channels: load('organize-client-channels'),
};
export const isPublished = (article: Article, today: string): boolean => article.state === 'published' && article.published !== null && article.published <= today;
