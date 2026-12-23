import type { Plugin, ViteDevServer } from 'vite';
import { isAppPath, isReviewPath } from '@threadbuz/contracts';
import type * as Renderer from '../src/marketing/render.tsx';
import type { Assets } from '../src/marketing/seo/head.ts';
import { resolveSettings } from '../src/marketing/settings.ts';

const ASSETS: Assets = { entry: '/src/marketing/client.tsx', preload: [], styles: ['/src/marketing/styles/site.css'], islands: {} };

/** Shows the public pages in development the way a build does, rendered again for every request. */
export function sitePages(): Plugin {
  const answer = async (server: ViteDevServer, pathname: string): Promise<{ status: number; type: string; body: string } | null> => {
    const { renderSite } = (await server.ssrLoadModule('/src/marketing/render.tsx')) as typeof Renderer;
    const { settings } = resolveSettings(process.env, { today: new Date().toISOString().slice(0, 10) });
    const site = renderSite(settings, ASSETS);
    const file = site.files.find((item) => `/${item.file}` === pathname && item.file !== '404.html');
    if (file) return { status: 200, type: file.file.endsWith('.xml') ? 'application/xml' : 'text/plain', body: file.body };
    if (/\.\w+$/.test(pathname)) return null;
    const page = site.pages.find((item) => item.path === pathname);
    const html = page?.html ?? site.files.find((item) => item.file === '404.html')!.body;
    return { status: page ? 200 : 404, type: 'text/html', body: await server.transformIndexHtml(pathname, html) };
  };
  return {
    name: 'threadbuz:pages',
    apply: 'serve',
    config: () => ({ define: { __ANALYTICS_TEST__: process.env.MARKETING_ANALYTICS === 'test' } }),
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://localhost');
        if (isAppPath(url.pathname) || isReviewPath(url.pathname)) {
          request.url = `/${isAppPath(url.pathname) ? 'app' : 'review'}.html${url.search}`;
          return next();
        }
        const internal = /^\/(?:@|src\/|node_modules\/|api(?:\/|$)|socket\.io|__)/.test(url.pathname);
        if (internal || (request.method !== 'GET' && request.method !== 'HEAD')) return next();
        answer(server, url.pathname).then((result) => {
          if (!result) return next();
          response.writeHead(result.status, { 'content-type': `${result.type}; charset=utf-8`, 'cache-control': 'no-store', 'referrer-policy': 'same-origin' });
          response.end(request.method === 'HEAD' ? undefined : result.body);
        }, (error: Error) => {
          server.ssrFixStacktrace(error);
          next(error);
        });
      });
    },
    hotUpdate({ modules, file, server }) {
      // Most of a public page is plain HTML. A change to it only shows after loading the page again.
      if (this.environment.name === 'client' && file.includes('/src/marketing/') && !modules.length) server.ws.send({ type: 'full-reload' });
    },
  };
}
