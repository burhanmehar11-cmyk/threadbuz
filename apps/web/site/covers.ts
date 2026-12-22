/**
 * Draws the pictures that links to ThreadBuz show on other sites, with the browser that runs the tests.
 * Run it after changing a text in src/marketing/seo/covers.ts or one of the pictures: pnpm --filter @threadbuz/web covers
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from '@playwright/test';
import { COVER_CHANNEL, COVER_SIZE, COVERS } from '../src/marketing/seo/covers.ts';

const at = (file: string) => new URL(file, import.meta.url);
const art = (file: string) => at(`../src/marketing/art/${file}`);
const FILES = {
  sola: art('sola.svg'), halden: art('halden.svg'), tidewater: art('tidewater.svg'), mono: art('mono.svg'),
  maya: art('people/maya.webp'), ayaan: art('people/ayaan.webp'), zoe: art('people/zoe.webp'), portrait: art('people/zoe-tall.webp'), mark: at('../../../brand/ThreadBuz.svg'),
} as const;
export const RECORD = at('covers.json');
export const PICTURES = at('../public/social/');
/** What the pictures were drawn from. A test compares it with the current texts and files, so an outdated picture is noticed. */
export const drawnFrom = () => ({
  files: Object.fromEntries(Object.entries(FILES).map(([name, file]) => [name, createHash('sha256').update(readFileSync(file)).digest('hex')])),
  covers: COVERS as Record<string, object>,
});

const data = (type: string, file: URL | string) => `data:${type};base64,${readFileSync(file).toString('base64')}`;
const picture = (name: keyof typeof FILES) => data(FILES[name].pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/webp', FILES[name]);
const face = (name: 'maya' | 'ayaan' | 'zoe') => `<img class="face" src="${picture(name)}">`;
const drawing = ({ text, art: work }: (typeof COVERS)[keyof typeof COVERS]) => `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Figtree; font-weight: 300 900; src: url(${data('font/woff2', createRequire(import.meta.url).resolve('@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2'))}) }
  * { box-sizing: border-box; margin: 0 }
  body { position: relative; width: ${COVER_SIZE.width}px; height: ${COVER_SIZE.height}px; overflow: hidden; color: #321542; font-family: Figtree;
    background: radial-gradient(720px 560px at 0 0, #b99bff, transparent), radial-gradient(760px 600px at 100% 0, #ff9fcb, transparent), radial-gradient(700px 520px at 100% 100%, #8fd6ff, transparent), radial-gradient(640px 460px at 0 100%, #ffcf96, transparent), #fbf4ff }
  section { position: absolute; inset: 58px auto 56px 68px; display: flex; flex-direction: column; justify-content: space-between; width: 580px }
  .logo { display: flex; align-items: center; gap: 15px; font-size: 41px; font-weight: 700; letter-spacing: -.03em }
  .logo img { width: 54px; height: 54px; border-radius: 14px }
  h1 { font-size: 77px; line-height: 1.02; letter-spacing: -.045em; font-weight: 700; text-wrap: balance }
  .who { display: flex; align-items: center; gap: 16px; font-size: 27px; font-weight: 600; color: #4b2c8f }
  .who span { display: flex }
  .face { width: 56px; height: 56px; border-radius: 15px }
  .who .face { border-radius: 50%; box-shadow: 0 0 0 4px #fff }
  .who .face + .face { margin-left: -12px }
  .chat { position: absolute; top: 60px; right: -26px; width: 510px; height: 590px; padding: 0 0 0 26px; border-radius: 34px; background: #fff; box-shadow: 0 0 0 1px #32154214, 0 60px 100px -30px #321542a6; rotate: 3deg }
  .chat header { display: flex; gap: 8px; padding: 24px 0 18px; font-size: 27px; font-weight: 700; letter-spacing: -.02em }
  .chat header i { color: #7c6a8a; font-style: normal; font-weight: 500 }
  .chat div { display: flex; gap: 15px; padding-top: 14px; font-size: 23px; line-height: 31px; color: #3c3844 }
  .chat b { display: block; color: #321542 }
  .work { display: block; width: 372px; margin-top: 12px; border-radius: 18px }
  .chat footer { margin: 26px 60px 0 0; padding: 15px 20px; border: 2px solid #cfc8d8; border-radius: 16px; color: #68666f; font-size: 22px }
  .portrait { position: absolute; left: 584px; bottom: 44px; width: 118px; height: 147px; border: 5px solid #fff; border-radius: 28px; object-fit: cover; box-shadow: 0 34px 50px -22px #321542cc; rotate: -5deg }
  .stamp { position: absolute; top: 398px; right: 34px; display: flex; align-items: center; gap: 11px; padding: 11px 25px 11px 18px; border-radius: 40px; background: #0b7a5c; color: #fff; font-size: 28px; font-weight: 700; box-shadow: 0 24px 40px -16px #08614a; rotate: -5deg }
</style>
<section>
  <p class="logo"><img src="${picture('mark')}">ThreadBuz</p>
  <h1>${text}</h1>
  <p class="who"><span>${face('maya')}${face('ayaan')}${face('zoe')}</span>Team chat for agencies</p>
</section>
<article class="chat">
  <header><i>#</i>${COVER_CHANNEL[work]}</header>
  <div>${face('maya')}<p><b>Maya</b>Version 2 is ready to look at.<img class="work" src="${picture(work)}"></p></div>
  <div>${face('ayaan')}<p><b>Ayaan</b>That’s the one. Sending it over.</p></div>
  <footer>Message #${COVER_CHANNEL[work]}</footer>
</article>
<img class="portrait" src="${picture('portrait')}">
<p class="stamp"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m8 12.4 2.8 2.8L16.2 9.6"/></svg>Approved</p>`;

if (import.meta.main) {
  mkdirSync(PICTURES, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { ...COVER_SIZE } });
  for (const [family, cover] of Object.entries(COVERS)) {
    await page.setContent(drawing(cover), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    // A photograph and soft colours: as a PNG this would be four times as large.
    await page.screenshot({ path: new URL(`${family}.jpg`, PICTURES).pathname, type: 'jpeg', quality: 90 });
  }
  await browser.close();
  writeFileSync(RECORD, `${JSON.stringify(drawnFrom(), null, 2)}\n`);
  console.log(`${Object.keys(COVERS).length} pictures drawn.`);
}
