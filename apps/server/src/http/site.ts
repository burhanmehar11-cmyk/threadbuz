import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Config } from '../config.ts';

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
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    xFrameOptions: { action: 'deny' },
    strictTransportSecurity: config.hosted ? { maxAge: 31_536_000, includeSubDomains: false } : false,
  });
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()');
  });
}

/** Serves the built client. Each page is its own document with its own bundle. */
export async function site(app: FastifyInstance, config: Config): Promise<(url: string, reply: FastifyReply) => FastifyReply | null> {
  const root = config.WEB_ROOT;
  if (!existsSync(path.join(root, 'index.html'))) {
    app.log.info('no web build found, serving the API only');
    return () => null;
  }
  const page = (name: string) => {
    const file = path.join(root, name);
    return existsSync(file) ? readFileSync(file) : null;
  };
  const pages = { app: page('index.html')!, review: page('review.html'), ops: page('ops.html') };
  await app.register(fastifyStatic, {
    root,
    index: false,
    wildcard: false,
    setHeaders(reply, file) {
      const hashed = file.includes(`${path.sep}assets${path.sep}`);
      reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  return (url, reply) => {
    const pathname = url.split('?', 1)[0]!;
    // A missing file is a real 404. Only page addresses fall back to a document.
    if (/\.[a-z0-9]{2,5}$/i.test(pathname) || pathname.startsWith('/assets/')) return null;
    const html = pathname.startsWith('/review/') ? pages.review : pathname === '/ops' || pathname.startsWith('/ops/') ? pages.ops : pages.app;
    return html ? reply.code(200).header('cache-control', 'no-store').type('text/html; charset=utf-8').send(html) : null;
  };
}
