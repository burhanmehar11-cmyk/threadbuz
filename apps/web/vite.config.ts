import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { sitePages } from './site/dev.ts';

const api = process.env.API_ORIGIN ?? 'http://127.0.0.1:3001';
const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  // Browser tests use their own cache, so they can run next to `pnpm dev`.
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  plugins: [react(), sitePages()],
  // The application, a client's review and each public page are documents of their own. No address falls back to another one.
  appType: 'mpa',
  build: {
    target: 'es2022',
    sourcemap: false,
    // Small assets stay files, so the content policy never needs data: scripts or styles.
    assetsInlineLimit: 0,
    // site/build.ts renders the public pages. preview.html shows fixtures for interface work and is never part of a build.
    rolldownOptions: {
      input: { app: page('app.html'), review: page('review.html'), site: page('src/marketing/client.tsx') },
      output: {
        codeSplitting: {
          groups: [
            // Shared by the application and the public pages, so it is downloaded once.
            { name: 'react', test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ },
            // Small pieces that nearly every example needs. Together they are one request instead of six.
            { name: 'example', test: /[\\/]src[\\/]marketing[\\/](?:components[\\/](?:frame|useTabs|useMedia)|demo[\\/](?:ClientReview|sample))\.tsx?$/ },
          ],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.WEB_PORT ?? 3000),
    strictPort: true,
    fs: { allow: ['../..'] },
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/socket.io': { target: api, ws: true, changeOrigin: false },
      // The status page asks this.
      '/readyz': { target: api, changeOrigin: false },
    },
  },
});
