/**
 * Takes the pictures in docs/evidence/M1.5 from the invitation-only release: `node tests/e2e/marketing/pictures.ts`.
 * All people and work in them are the site's own sample data. The two pictures of the sign-in page come from the running app.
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

/** A long page is laid out in columns. A picture can only be so tall, and nobody could look at it. */
async function inColumns(page: Buffer, count: number) {
  const { width, height } = await sharp(page).metadata();
  const tall = Math.ceil(height / count);
  const gap = 24;
  const strips = await Promise.all(Array.from({ length: count }, async (_, index) => ({
    input: await sharp(page).extract({ left: 0, top: index * tall, width, height: Math.min(tall, height - index * tall) }).toBuffer(),
    left: index * (width + gap),
    top: 0,
  })));
  return sharp({ create: { width: count * width + (count - 1) * gap, height: tall, channels: 3, background: '#e6e2ee' } }).composite(strips);
}
/** Pictures further down load when they come near. */
const walk = (page: Page) => page.evaluate(async () => {
  for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight / 2) {
    scrollTo(0, y);
    await new Promise((go) => setTimeout(go, 50));
  }
  await Promise.all([...document.images].filter((image) => image.checkVisibility()).map((image) => image.decode()));
});

const pictures: { name: string; path: string; viewport: typeof DESKTOP; whole?: boolean; columns?: number; before?: (page: Page) => Promise<unknown> }[] = [
  { name: 'home-desktop', path: '/', viewport: DESKTOP, whole: true, columns: 3 },
  { name: 'home-phone', path: '/', viewport: PHONE, whole: true, columns: 5 },
  { name: 'menu-desktop', path: '/', viewport: DESKTOP, before: (page) => page.getByRole('button', { name: 'Product' }).click() },
  { name: 'menu-phone', path: '/', viewport: PHONE, before: (page) => page.getByRole('button', { name: 'Menu', exact: true }).click() },
  { name: 'demo-client-desktop', path: '/demo', viewport: DESKTOP, before: (page) => press(page, 'Preview client view') },
  { name: 'demo-decision-phone', path: '/demo', viewport: PHONE, before: (page) => press(page, ...TO_VERSION_2, 'Approve version 2', 'Confirm sample approval') },
  { name: 'threads-desktop', path: '/features/threads', viewport: DESKTOP, whole: true, before: (page) => page.getByRole('button', { name: '2 replies' }).click() },
  { name: 'compare-planable-phone', path: '/compare/planable', viewport: PHONE, whole: true },
  { name: 'article-desktop', path: '/blog/request-client-approval', viewport: DESKTOP, whole: true },
  { name: 'pricing-desktop', path: '/pricing', viewport: DESKTOP, whole: true },
  { name: 'checklist-desktop', path: '/resources/approval-checklist', viewport: DESKTOP, whole: true, before: (page) => page.getByRole('checkbox').first().check() },
];

const browser = await chromium.launch();
await Promise.all(pictures.map(async ({ name, path, viewport, whole = false, columns = 1, before }) => {
  const page = await browser.newPage({ viewport, deviceScaleFactor: columns > 1 ? 1 : 1.5, reducedMotion: 'reduce', locale: 'en-US' });
  await page.goto(at('pilot', path));
  await allReady(page);
  await before?.(page);
  if (whole) await walk(page);
  if (whole || path === '/') await page.evaluate(() => scrollTo(0, 0));
  await page.waitForLoadState('networkidle');
  const taken = await page.screenshot({ fullPage: whole });
  await (columns > 1 ? await inColumns(taken, columns) : sharp(taken)).webp({ quality: 74 }).toFile(`${folder}${name}.webp`);
  await page.close();
}));
await browser.close();
process.exit(0);
