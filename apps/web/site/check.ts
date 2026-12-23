/**
 * Reads a finished build of the public pages the way a search engine or a stranger would, and lists everything that
 * must not be released. `pnpm check:marketing` runs it on apps/web/dist, and the tests run it on every release variant.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { isAppPath, SiteManifest } from '@threadbuz/contracts';

const WEB = fileURLToPath(new URL('..', import.meta.url));
const ARTICLES = path.join(WEB, 'src/marketing/content/articles');
/** Compressed scripts the home page loads before anyone touches it. */
export const SCRIPT_BUDGET = 160 * 1024;
/** The same for the page a client opens, often on a phone and from the middle of something else. */
const REVIEW_BUDGET = 100 * 1024;

interface Tag {
  name: string;
  attrs: Record<string, string>;
  /** What follows, up to the next tag. */
  text: string;
  /** Everything up to the closing tag of the same name. */
  inner: () => string;
}
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'" };
const decode = (text: string) => text.replace(/&(#x27|#39|amp|lt|gt|quot);/g, (_, name: string) => ENTITIES[name]!);
/** The renderer writes every attribute in double quotes and escapes everything else, so this finds all tags. */
function tagsOf(html: string): Tag[] {
  return [...html.matchAll(/<([a-z][a-z0-9-]*)((?:\s+[^\s=>/"]+(?:="[^"]*")?)*)\s*\/?>([^<]*)/gi)].map((match) => {
    const name = match[1]!.toLowerCase();
    const start = match.index + match[0].length - match[3]!.length;
    return {
      name,
      attrs: Object.fromEntries([...match[2]!.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map(([, key, value]) => [key!.toLowerCase(), decode(value ?? '')])),
      text: decode(match[3]!).trim(),
      inner: () => decode(html.slice(start, html.indexOf(`</${name}>`, start)).replace(/<[^>]+>/g, '')).trim(),
    };
  });
}

const filesIn = (dir: string, inside = ''): string[] =>
  readdirSync(path.join(dir, inside), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesIn(dir, path.join(inside, entry.name)) : [path.join(inside, entry.name)]));

/** Width and height of a PNG or JPEG file. */
export function pictureSize(file: string): [number, number] {
  const bytes = readFileSync(file);
  if (bytes.readUInt16BE(0) !== 0xffd8) return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  // A JPEG is a list of segments. The one that starts a frame knows the size.
  for (let at = 2; at < bytes.length; at += 2 + bytes.readUInt16BE(at + 2)) {
    if ([0xc0, 0xc1, 0xc2].includes(bytes[at + 1]!)) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
  }
  throw new Error(`${file} is no picture`);
}

export interface Report {
  pages: number;
  indexed: number;
  scriptBytes: number;
  reviewBytes: number;
  problems: string[];
}

/** Articles nobody has published yet, as they lie in the source. */
const draftsInSource = (): string[] => readdirSync(ARTICLES).map((name) => readFileSync(path.join(ARTICLES, name), 'utf8')).filter((text) => /^state: draft$/m.test(text));

export function checkSite(dir: string, drafts = draftsInSource()): Report {
  const problems: string[] = [];
  const site = SiteManifest.parse(JSON.parse(readFileSync(path.join(dir, 'site.json'), 'utf8')));
  const files = filesIn(dir);
  const has = (address: string) => files.includes(address.replace(/^\//, ''));
  const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
  const documents = [...Object.entries(site.pages).map(([address, page]) => ({ address, ...page })), { address: null, file: '404.html', index: false }].map((page) => {
    const html = read(page.file);
    return { ...page, html, tags: tagsOf(html) };
  });
  const idsAt = new Map(documents.map((page) => [page.address, new Set(page.tags.flatMap(({ attrs }) => (attrs.id === undefined ? [] : [attrs.id])))]));
  const seen = { title: new Map<string, string>(), description: new Map<string, string>() };

  for (const { address, file, index, html, tags } of documents) {
    const wrong = (what: string) => problems.push(`${address ?? '404 page'}: ${what}`);
    const all = (name: string) => tags.filter((tag) => tag.name === name);
    const meta = (name: string) => tags.find((tag) => tag.name === 'meta' && (tag.attrs.name ?? tag.attrs.property) === name)?.attrs.content;
    const unique = (kind: 'title' | 'description', value: string) => {
      const other = seen[kind].get(value);
      if (other) wrong(`has the same ${kind} as ${other}`);
      seen[kind].set(value, address ?? '404 page');
    };

    /* What a search result or a shared link shows */
    if (all('html')[0]?.attrs.lang !== 'en') wrong('does not name its language');
    const title = all('title')[0]?.text ?? '';
    if (!title) wrong('has no title');
    unique('title', title);
    if (index === (meta('robots') === 'noindex')) wrong(index ? 'should be listed but says noindex' : 'must say noindex');
    if (address !== null && address !== '/dev/events') {
      const description = meta('description') ?? '';
      if (!description || description.length > 170) wrong(`has a description of ${description.length} characters`);
      unique('description', description);
      const url = site.origin + address;
      const canonical = tags.filter((tag) => tag.name === 'link' && tag.attrs.rel === 'canonical').map((tag) => tag.attrs.href);
      if (canonical.length !== 1 || canonical[0] !== url) wrong(`names ${canonical.join(', ') || 'no address'} as its own`);
      for (const [name, value] of [['og:url', url], ['og:title', title], ['og:description', description], ['twitter:card', 'summary_large_image']] as const) if (meta(name) !== value) wrong(`${name} differs from the page`);
      const cover = meta('og:image') ?? '';
      if (!cover.startsWith(`${site.origin}/`) || !has(cover.slice(site.origin.length))) wrong('shares a picture that does not exist');
      else if (pictureSize(path.join(dir, cover.slice(site.origin.length))).join('x') !== `${meta('og:image:width')}x${meta('og:image:height')}`) wrong('describes its picture in the wrong size');
      if (!meta('og:image:alt')) wrong('shares a picture without a description');
      for (const [, json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
        const data = JSON.parse(json!) as Record<string, unknown>;
        if (data['@context'] !== 'https://schema.org' || !data['@type']) wrong('has incomplete structured data');
        if (/"(?:offers|aggregateRating|review|price)"/.test(json!)) wrong('claims offers or ratings in structured data');
      }
    }

    /* Structure */
    const headings = tags.filter((tag) => /^h[1-6]$/.test(tag.name));
    if (all('h1').length !== 1) wrong(`has ${all('h1').length} main headings`);
    headings.reduce((before, heading) => {
      const level = Number(heading.name[1]);
      if (level > before + 1 && before > 0) wrong(`jumps from heading ${before} to ${level} at “${heading.inner()}”`);
      if (!heading.inner()) wrong('has an empty heading');
      return level;
    }, 0);
    for (const name of ['main', 'header', 'footer']) if (!all(name).length) wrong(`has no ${name}`);
    const ids = tags.flatMap(({ attrs }) => (attrs.id === undefined ? [] : [attrs.id]));
    for (const id of new Set(ids)) if (ids.filter((item) => item === id).length > 1) wrong(`uses the id ${id} more than once`);
    for (const { name, attrs } of tags) {
      for (const key of ['aria-controls', 'aria-labelledby', 'aria-describedby', 'for']) {
        for (const id of attrs[key]?.split(' ') ?? []) if (!ids.includes(id)) wrong(`${name} refers to a missing part, ${id}`);
      }
      if (attrs.style !== undefined || Object.keys(attrs).some((key) => /^on[a-z]/.test(key))) wrong(`${name} has inline code, which the content policy blocks`);
      if (name === 'img' && (attrs.alt === undefined || !attrs.width || !attrs.height)) wrong(`the picture ${attrs.src} needs a description, a width and a height`);
      if (name === 'script' && !attrs.src && attrs.type !== 'application/ld+json') wrong('has an inline script');
      for (const source of [attrs.src, name === 'link' && /^(?:stylesheet|modulepreload|preload|icon)$/.test(attrs.rel ?? '') ? attrs.href : undefined]) if (source !== undefined && !has(source)) wrong(`loads ${source}, which does not exist`);
    }

    /* Links. A door that is closed must not be on the page at all. */
    for (const link of all('a')) {
      const href = link.attrs.href ?? '';
      if (!link.inner() && !link.attrs['aria-label']) wrong(`has a link to ${href} without words`);
      if (href.startsWith('https://') || href.startsWith('mailto:')) continue;
      const [target, anchor] = href.startsWith('#') ? [address, href.slice(1)] : [href.split('#')[0]!, href.split('#')[1]];
      if (target !== null && isAppPath(target)) {
        if (!(target === '/signin' ? site.signin : target === '/start' ? site.signup : false)) wrong(`offers ${target}, which this release does not have`);
      } else if (!idsAt.has(target)) wrong(`links to ${href}, which does not exist`);
      else if (anchor !== undefined && !idsAt.get(target)!.has(anchor)) wrong(`links to a missing part, ${href}`);
    }
    // Every page is reachable from another one.
    if (address && address !== '/' && address !== '/dev/events' && !documents.some((page) => page.file !== file && page.tags.some((tag) => tag.name === 'a' && tag.attrs.href === address))) wrong('is not linked from any other page');
  }

  /* What search engines and readers are told */
  const listed = documents.filter((page) => page.index).map((page) => site.origin + page.address!);
  const robots = read('robots.txt');
  if (has('/sitemap.xml') !== listed.length > 0) problems.push('sitemap.xml: exists only when at least one page may be listed');
  if (has('/sitemap.xml')) {
    const entries = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => decode(url!));
    if (entries.toSorted().join() !== listed.toSorted().join()) problems.push('sitemap.xml: does not match the pages that may be listed');
  }
  if (robots.includes(`Sitemap: ${site.origin}/sitemap.xml`) !== has('/sitemap.xml')) problems.push('robots.txt: names a sitemap that does not exist, or hides one');
  const posts = Object.keys(site.pages).filter((address) => address.startsWith('/blog/'));
  if (has('/feed.xml')) {
    const entries = [...read('feed.xml').matchAll(/<guid[^>]*>([^<]+)<\/guid>/g)].map(([, url]) => decode(url!));
    if (entries.some((url) => !posts.includes(url.slice(site.origin.length)))) problems.push('feed.xml: lists an article that is not on the site');
    if (drafts.some((text) => read('feed.xml').includes(/^title: (.+)$/m.exec(text)![1]!))) problems.push('feed.xml: lists a draft');
  }

  /* What must stay on the machine it was written on */
  const texts = files.filter((file) => /\.(?:html|js|css|xml|txt|svg|json)$/.test(file) && file !== 'licenses.txt').map((file) => ({ file, text: read(file) }));
  const nowhere = (what: string, pattern: RegExp | string) => {
    for (const { file, text } of texts) if (typeof pattern === 'string' ? text.includes(pattern) : pattern.test(text)) problems.push(`${file}: contains ${what}`);
  };
  nowhere('the owner’s name', /\bburhan\b|\bjaved\b/i);
  nowhere('pictures of the original prototype', /people\.png|sola\.png|desk\.js/);
  nowhere('an address nobody has verified', site.origin.endsWith('threadbuz.com') ? /threadbuz\.example/ : /threadbuz\.com/);
  if (!site.review) {
    // React Router uses http://localhost, without a port, as a stand-in when it reads relative addresses.
    nowhere('an address of this machine', /https?:\/\/(?:localhost|127\.0\.0\.1):\d/);
    nowhere('a label for drafts', /class="draft|Only this local build/);
    nowhere('an unfinished template', /\[(?:Legal name|Hosting provider|To be written|How to export|A verified address)/);
    for (const text of drafts) {
      const slug = /^slug: (.+)$/m.exec(text)![1]!;
      nowhere(`the draft ${slug}`, `/blog/${slug}`);
      // The first sentence of the text itself.
      nowhere(`the text of the draft ${slug}`, text.split('---\n')[2]!.trim().split('. ')[0]!);
    }
  }
  if (has('/preview.html')) problems.push('preview.html: fixtures must not be released');

  /* Everything built is used by something. What nobody loads was not meant to be here. */
  const textOf = (file: string) => texts.find((item) => item.file === file)?.text ?? '';
  const follow = (text: string, found = new Set<string>()): Set<string> => {
    for (const file of files) {
      if (!file.startsWith('assets/') || found.has(file) || !text.includes(path.basename(file))) continue;
      follow(textOf(file), found.add(file));
    }
    return found;
  };
  const used = new Set<string>();
  for (const { file, text } of texts) if (!file.startsWith('assets/')) follow(text, used);
  for (const file of files) if (file.startsWith('assets/') && !used.has(file)) problems.push(`${file}: nothing loads it`);

  const scriptsOf = (tags: Tag[]) => tags.filter((tag) => (tag.name === 'link' && tag.attrs.rel === 'modulepreload') || (tag.name === 'script' && tag.attrs.src)).map((tag) => tag.attrs.src ?? tag.attrs.href!);
  const weigh = (page: string, tags: Tag[], budget: number) => {
    const bytes = scriptsOf(tags).reduce((sum, file) => sum + gzipSync(readFileSync(path.join(dir, file))).length, 0);
    if (bytes > budget) problems.push(`${page}: loads ${Math.round(bytes / 1024)} KiB of compressed scripts`);
    return bytes;
  };
  const scriptBytes = weigh('/', documents.find((page) => page.address === '/')!.tags, SCRIPT_BUDGET);

  /* What people do in the application, and what a client opens, is not counted by anything the public pages use for that. */
  for (const page of ['app.html', 'review.html']) {
    const text = textOf(page);
    if (!text.includes('<meta name="robots" content="noindex') || !text.includes('<meta name="referrer" content="no-referrer"')) problems.push(`${page}: must stay out of search engines, and links in it must not tell where they were followed`);
    for (const file of follow(text)) if (textOf(file).includes('marketing_view')) problems.push(`${page}: loads ${file}, which counts visits to the public pages`);
  }
  const reviewBytes = weigh('review.html', tagsOf(textOf('review.html')), REVIEW_BUDGET);
  return { pages: Object.keys(site.pages).length, indexed: listed.length, scriptBytes, reviewBytes, problems };
}

const kib = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`;
if (import.meta.main) {
  const dir = path.resolve(process.argv[2] ?? path.join(WEB, 'dist'));
  if (!existsSync(path.join(dir, 'site.json'))) {
    console.error('There is no build to check. Run pnpm build first.');
    process.exit(1);
  }
  const { pages, indexed, scriptBytes, reviewBytes, problems } = checkSite(dir);
  if (problems.length) {
    console.error(`${problems.length} problems in ${pages} pages:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`${pages} pages checked, ${indexed} may be listed by search engines. The home page loads ${kib(scriptBytes)} of compressed scripts, the page a client opens ${kib(reviewBytes)}.`);
}
