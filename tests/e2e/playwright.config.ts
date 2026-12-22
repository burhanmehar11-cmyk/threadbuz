import { defineConfig, devices } from '@playwright/test';

const uiPort = Number(process.env.UI_PORT ?? 3190);
const appUrl = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  reporter: [['list']],
  timeout: 30_000,
  expect: { timeout: 7_000 },
  use: { trace: 'off', screenshot: 'only-on-failure', locale: 'en-US' },
  projects: [
    // Interface on fixture data. Needs no database.
    { name: 'ui', testDir: './ui', use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${uiPort}` } },
    // The built application with a real API, worker, PostgreSQL and captured mail. Started by scripts/e2e.ts.
    ...(appUrl ? [{ name: 'app', testDir: './app', use: { ...devices['Desktop Chrome'], baseURL: appUrl } }] : []),
  ],
  webServer: {
    command: 'node node_modules/vite/bin/vite.js',
    cwd: '../../apps/web',
    env: { WEB_PORT: String(uiPort), VITE_CACHE_DIR: 'node_modules/.vite-e2e' },
    url: `http://127.0.0.1:${uiPort}/preview.html`,
    reuseExistingServer: !process.env.CI,
  },
});
