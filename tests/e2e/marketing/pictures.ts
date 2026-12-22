/**
 * Takes the pictures in docs/evidence/M1.5 from the invitation-only release: `node tests/e2e/marketing/pictures.ts`.
 * All people and work in them are the site's own sample data.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import sharp from 'sharp';
import { at } from './releases.ts';
import './server.ts';
import { allReady } from './support.ts';

const folder = fileURLToPath(new URL('../../../docs/evidence/M1.5/', import.meta.url));
mkdirSync(folder, { recursive: true });
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const press = async (page: Page, ...names: string[]) => {
  for (const name of names) await page.locator('.demo').getByRole('button', { name, exact: true }).click();
};
const TO_VERSION_2 = ['Preview client view', 'Request changes', 'Send sample feedback', 'Use Friday caption', 'Preview version 2'];

const pictures: { name: string; path: string; viewport: typeof DESKTOP; whole?: boolean; before?: (page: Page) => Promise<unknown> }[] = [
  { name: 'home-desktop', path: '/', viewport: DESKTOP, whole: true },
  { name: 'home-phone', path: '/', viewport: PHONE, whole: true },
  { name: 'menu-desktop', path: '/', viewport: DESKTOP, before: (page) => page.getByRole('button', { name: 'Product' }).click() },
  { name: 'menu-phone', path: '/', viewport: PHONE, before: (page) => page.getByRole('button', { name: 'Menu', exact: true }).click() },
  { name: 'demo-client-desktop', path: '/demo', viewport: DESKTOP, before: (page) => press(page, 'Preview client view') },
  { name: 'demo-decision-phone', path: '/demo', viewport: PHONE, before: (page) => press(page, ...TO_VERSION_2, 'Approve version 2', 'Confirm sample approval') },
  { name: 'threads-desktop', path: '/features/threads', viewport: DESKTOP, whole: true, before: (page) => page.getByRole('button', { name: '2 replies' }).click() },
  { name: 'compare-planable-phone', path: '/compare/planable', viewport: PHONE, whole: true },
  { name: 'pricing-desktop', path: '/pricing', viewport: DESKTOP, whole: true },
  { name: 'checklist-desktop', path: '/resources/approval-checklist', viewport: DESKTOP, whole: true, before: (page) => page.getByRole('checkbox').first().check() },
];

const browser = await chromium.launch();
await Promise.all(pictures.map(async ({ name, path, viewport, whole = false, before }) => {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, reducedMotion: 'reduce', locale: 'en-US' });
  await page.goto(at('pilot', path));
  await allReady(page);
  await before?.(page);
  if (whole || path === '/') await page.evaluate(() => scrollTo(0, 0));
  await page.waitForLoadState('networkidle');
  await sharp(await page.screenshot({ fullPage: whole })).webp({ quality: 74 }).toFile(`${folder}${name}.webp`);
  await page.close();
}));
await browser.close();
process.exit(0);
