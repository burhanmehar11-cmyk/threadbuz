import { defineConfig, devices } from '@playwright/test';
import { PORTS } from './marketing/releases.ts';

/** The public pages as built files, served by the real delivery code. Needs no database and no account. */
const BROWSERS = { chromium: devices['Desktop Chrome'], firefox: devices['Desktop Firefox'], webkit: devices['Desktop Safari'] };
const wanted = (process.env.SITE_BROWSERS ?? 'chromium').split(',') as (keyof typeof BROWSERS)[];

export default defineConfig({
  testDir: './marketing',
  outputDir: '../../test-results/marketing',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 4,
  reporter: [['list']],
  timeout: 30_000,
  expect: { timeout: 7_000 },
  use: { trace: 'off', screenshot: 'only-on-failure', locale: 'en-US', viewport: { width: 1280, height: 800 } },
  projects: wanted.map((name) => ({
    name,
    use: { ...BROWSERS[name], viewport: { width: 1280, height: 800 } },
    // Without a graphics chip, Safari's engine takes its time to draw the home page.
    timeout: name === 'webkit' ? 60_000 : 30_000,
  })),
  webServer: {
    command: 'node marketing/server.ts',
    // The last one to open. All three are ready by then.
    url: `http://127.0.0.1:${PORTS.launch}/`,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
  },
});
