/**
 * Draws the pictures that links to ThreadBuz show on other sites, with the browser that runs the tests.
 * Run it after changing a text in src/marketing/seo/covers.ts or the artwork: pnpm --filter @threadbuz/web covers
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { COVER_SIZE, COVERS } from '../src/marketing/seo/covers.ts';

const at = (file: string) => new URL(file, import.meta.url);
export const ARTWORK = at('../src/marketing/art/sola.svg');
export const RECORD = at('covers.json');
export const PICTURES = at('../public/social/');
/** What the pictures were drawn from. A test compares it with the current texts, so an outdated picture is noticed. */
export const drawnFrom = () => ({ artwork: createHash('sha256').update(readFileSync(ARTWORK)).digest('hex'), texts: COVERS as Record<string, string> });

const inline = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
/** The can alone. This crop would cut through the large lettering beside it. */
const can = () => readFileSync(ARTWORK, 'utf8').replace(/<use href="#sola" stroke="#fff1d9"[^>]*>|<text[\s\S]*<\/text>/g, '');
const drawing = (text: string) => `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0 }
  body { display: flex; align-items: center; gap: 48px; width: ${COVER_SIZE.width}px; height: ${COVER_SIZE.height}px; padding: 64px 0 64px 72px; overflow: hidden; background: linear-gradient(90deg, #fff 896px, #f0eaff 896px); font-family: system-ui, 'Segoe UI', sans-serif }
  section { display: flex; flex: 0 0 560px; flex-direction: column; justify-content: space-between; height: 100% }
  .logo { width: 290px; height: auto }
  h1 { color: #321542; font-size: 66px; line-height: 70px; letter-spacing: -2.4px; font-weight: 700; text-wrap: balance }
  .art { width: 472px; min-width: 0; height: 502px; border-radius: 28px; object-fit: cover; object-position: 81% 50%; box-shadow: 0 30px 70px -28px #32154280 }
</style><section><img class="logo" src="${inline(readFileSync(at('../../../brand/ThreadBuz-light.svg'), 'utf8'))}"><h1>${text}</h1></section><img class="art" src="${inline(can())}">`;

if (import.meta.main) {
  mkdirSync(PICTURES, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { ...COVER_SIZE } });
  for (const [family, text] of Object.entries(COVERS)) {
    await page.setContent(drawing(text), { waitUntil: 'load' });
    await page.screenshot({ path: new URL(`${family}.png`, PICTURES).pathname });
  }
  await browser.close();
  writeFileSync(RECORD, `${JSON.stringify(drawnFrom(), null, 2)}\n`);
  console.log(`${Object.keys(COVERS).length} pictures drawn.`);
}
