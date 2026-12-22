import { readFileSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { SiteManifest } from '@threadbuz/contracts';
import { expect, test } from '@playwright/test';
import { checkSite } from '../../../apps/web/site/check.ts';
import { at, filesOf, PAGES, type Release } from './releases.ts';
import { allReady, collisions, complaints, overflow } from './support.ts';

/** Browser zoom halves the CSS viewport, so 1280x800 at 200% is 640x400. */
const SIZES = [[320, 640], [360, 740], [390, 844], [640, 400], [768, 1024], [1024, 768], [1440, 900]] as const;

test.describe('the files of', () => {
  for (const [release, listed] of [['local', 0], ['pilot', 0], ['launch', 19]] as const) {
    test(`the ${release} release`, () => {
      const dir = filesOf(release);
      const site = SiteManifest.parse(JSON.parse(readFileSync(path.join(dir, 'site.json'), 'utf8')));
      expect(Object.keys(site.pages).sort()).toEqual([...PAGES[release]].sort());
      // In the simulated launch the articles are published, so nothing counts as a draft.
      const report = release === 'launch' ? checkSite(dir, []) : checkSite(dir);
      expect(report.problems).toEqual([]);
      expect(report.indexed).toBe(listed);
    });
  }
});

test.describe('page', () => {
  for (const path of PAGES.local) {
    test(`${path} works on a direct visit, at every width and for assistive technology`, async ({ page }) => {
      const problems = complaints(page);
      const response = await page.goto(at('local', path));
      expect(response?.status()).toBe(200);
      await allReady(page);
      await expect(page.locator('h1')).toHaveCount(1);
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        expect(await overflow(page), `${width} px`).toBeLessThanOrEqual(0);
        expect(await collisions(page), `${width} px`).toEqual([]);
        if (width === 390 || width === 1440) {
          const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
          expect(violations.map((item) => `${width}: ${item.id} ${item.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([]);
        }
      }
      expect(problems).toEqual([]);
    });
  }
  for (const [release, paths] of [['pilot', ['/', '/pricing', '/status']], ['launch', ['/', '/pricing', '/contact', '/blog/request-client-approval']]] as [Release, string[]][]) {
    test(`${paths.join(', ')} of the ${release} release fit too`, async ({ page }) => {
      const problems = complaints(page);
      for (const path of paths) {
        await page.goto(at(release, path));
        await allReady(page);
        for (const [width, height] of SIZES) {
          await page.setViewportSize({ width, height });
          expect(await overflow(page), `${path} at ${width} px`).toBeLessThanOrEqual(0);
          expect(await collisions(page), `${path} at ${width} px`).toEqual([]);
        }
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations.map((item) => `${path}: ${item.id}`)).toEqual([]);
      }
      expect(problems).toEqual([]);
    });
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('the home page is complete and leads on', async ({ page }) => {
    await page.goto(at('local'));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your team’s conversations and approvals, together.');
    await expect(page.getByRole('heading', { level: 2 })).toContainText(['Start with a channel for each client.', 'Which caption did the client approve?', 'Share the creative. Keep the discussion private.', 'Find the approved version on publishing day.', 'Already using another chat tool?', 'Frequently asked questions', 'Bring one campaign into focus.']);
    await expect(page.getByText('Friday works. Please add the day to the caption.').first()).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link')).toHaveText(['Product', 'Pricing', 'Compare', 'Resources']);
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Pricing' }).click();
    await expect(page).toHaveURL(at('local', '/pricing'));
  });
  test('the demo explains itself in order', async ({ page }) => {
    await page.goto(at('local', '/demo'));
    // Playwright’s text search skips noscript, so this reads what is painted.
    const text = await page.locator('main').innerText();
    for (const part of ['The interactive steps need JavaScript.', 'Sola is almost here.', 'Please mention Friday in the caption.', 'Sola arrives Friday.', 'Version 2 approved.']) expect(text).toContain(part);
    await expect(page.locator('main noscript li')).toHaveCount(4);
    // Buttons that can’t do anything are not shown.
    await expect(page.getByRole('button', { name: 'Preview client view' })).toBeHidden();
  });
  test('questions open, and articles and comparisons can be read', async ({ page }) => {
    await page.goto(at('local'));
    await page.getByText('Can I invite a real client from this demo?').click();
    await expect(page.getByText('No. This walkthrough uses sample people and sample decisions.')).toBeVisible();
    await page.goto(at('local', '/compare/slack'));
    await expect(page.getByRole('cell', { name: 'Paid Slack plans support guests with access to selected channels.' })).toBeVisible();
    await page.goto(at('local', '/status'));
    expect(await page.locator('main').innerText()).toContain('Live status is unavailable.');
  });
});
