import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const api = process.env.API_ORIGIN ?? 'http://127.0.0.1:3001';
const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  // Browser tests use their own cache, so they can run next to `pnpm dev`.
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  plugins: [react()],
  build: {
    target: 'es2022',
    sourcemap: false,
    // Small assets stay files, so the content policy never needs data: scripts or styles.
    assetsInlineLimit: 0,
    // preview.html shows fixtures for interface work. It is never part of a build.
    rollupOptions: { input: { app: page('index.html') } },
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.WEB_PORT ?? 3000),
    strictPort: true,
    fs: { allow: ['../..'] },
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/socket.io': { target: api, ws: true, changeOrigin: false },
    },
  },
});
