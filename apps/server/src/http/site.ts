import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import { APP_PAGES, isAppPath, isReviewPath, SiteManifest } from '@threadbuz/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ConfigError, type Config } from '../config.ts';

/** Response headers for every route. The page needs no inline script or style, so none is allowed. */
export async function securityHeaders(app: FastifyInstance, config: { APP_ORIGIN: string | undefined; hosted: boolean }): Promise<void> {
  // 'self' covers sockets in current browsers. The full address is for older ones.
  const socket = config.APP_ORIGIN ? [config.APP_ORIGIN.replace(/^http/, 'ws')] : [];
  await app.register(helmet, {
    global: true,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'blob:', 'data:'],
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'", ...socket],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'"],
        formAction: ["'self'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
      },
    },
    // Review locators and invitation tokens live in paths, so no address is ever sent onwards.
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginEmbedderPolicy: false,
    // Only the application asks for this, see DOCUMENT.
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    xFrameOptions: { action: 'deny' },
    strictTransportSecurity: config.hosted ? { maxAge: 31_536_000, includeSubDomains: false } : false,
  });
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('permissions-policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()');
  });
}

/** What each kind of document adds to the headers above. The hosting setup sends the same. */
export const DOCUMENT = {
  /** The same for every visitor. A copy may be kept if it is checked for changes each time. */
  public: { 'cache-control': 'public, max-age=0, must-revalidate', 'referrer-policy': 'same-origin' },
  /**
   * The application, and the page a client opens. Their addresses and what they show are private, so no copy is kept, no
   * search engine lists them, and a window that opened one loses its handle on it. Public pages do without the last one.
   * They have nothing to protect, and it makes the browser start a new process for everybody who arrives from another site.
   */
  app: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'cross-origin-opener-policy': 'same-origin' },
  unlisted: { 'x-robots-tag': 'noindex' },
} as const;
/** Link previews on other sites load these pictures. */
export const SHARED_PICTURES = { 'cross-origin-resource-policy': 'cross-origin' } as const;
export const HASHED_FILES = { 'cache-control': 'public, max-age=31536000, immutable' } as const;

type Release = Pick<Config, 'WEB_ROOT' | 'hosted' | 'ALLOW_PUBLIC_SIGNUP'>;
/** A build knows what it was made for. Serving it for something else would publish drafts or offer doors that are closed. */
function checkRelease(site: SiteManifest, config: Release): void {
  const problems: string[] = [];
  if (config.hosted && site.review) problems.push('The web pages were built for one machine and can contain drafts. Run pnpm build again with PUBLIC_SITE_ORIGIN or APP_ORIGIN set to the public https address');
  if (site.signup && !config.ALLOW_PUBLIC_SIGNUP) problems.push('The web pages offer signing up, which this server refuses. Set ALLOW_PUBLIC_SIGNUP=true, or run pnpm build again without it');
  if (problems.length) throw new ConfigError(problems);
}

interface Page {
  body: Buffer;
  status: number;
  headers: Record<string, string>;
}

/** Serves the built client: one document for the application, finished HTML for each public page, and a real 404. */
export async function site(app: FastifyInstance, config: Release): Promise<(request: FastifyRequest, reply: FastifyReply) => FastifyReply | null> {
  const root = config.WEB_ROOT;
  const described = path.join(root, 'site.json');
  if (!existsSync(described)) {
    app.log.info('no web build found, serving the API only');
    return () => null;
  }
  const built = SiteManifest.parse(JSON.parse(readFileSync(described, 'utf8')));
  checkRelease(built, config);

  const load = (file: string, headers: Record<string, string>, status = 200): Page => {
    const body = readFileSync(path.join(root, file));
    return { body, status, headers: { ...headers, etag: `"${createHash('sha256').update(body).digest('base64url')}"` } };
  };
  const pages = new Map(Object.entries(built.pages).map(([address, page]) => [address, load(page.file, { ...DOCUMENT.public, ...(page.index ? {} : DOCUMENT.unlisted) })]));
  const application = load('app.html', DOCUMENT.app);
  const review = load('review.html', DOCUMENT.app);
  const missing = load('404.html', { ...DOCUMENT.public, ...DOCUMENT.unlisted }, 404);
  const known = new Set<string>([...pages.keys(), ...APP_PAGES]);

  await app.register(fastifyStatic, {
    root,
    index: false,
    wildcard: false,
    // Pages are reachable under their address only.
    globIgnore: ['**/*.html', 'site.json'],
    setHeaders(reply, file) {
      const folder = path.relative(root, file).split(path.sep)[0];
      for (const [name, value] of Object.entries({ 'cache-control': 'no-cache', ...(folder === 'assets' ? HASHED_FILES : folder === 'social' ? SHARED_PICTURES : {}) })) reply.header(name, value);
    },
  });

  return (request, reply) => {
    const end = request.url.indexOf('?');
    const pathname = end < 0 ? request.url : request.url.slice(0, end);
    const send = ({ body, status, headers }: Page) => {
      reply.headers(headers);
      if (status === 200 && request.headers['if-none-match'] === headers.etag) return reply.code(304).send();
      return reply.code(status).type('text/html; charset=utf-8').send(body);
    };
    const page = isAppPath(pathname) ? application : isReviewPath(pathname) ? review : pages.get(pathname);
    if (page) return send(page);
    // One redirect for a trailing slash, capital letters or the file name of the home page, and only to an address on the list.
    const tidy = pathname.toLowerCase().replace(/^\/index\.html$|\/+$/, '') || '/';
    if (known.has(tidy)) return reply.redirect(tidy + (end < 0 ? '' : request.url.slice(end)), 308);
    return send(missing);
  };
}
