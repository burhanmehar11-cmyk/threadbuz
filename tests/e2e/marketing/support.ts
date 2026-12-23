import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Request, type Response } from '@playwright/test';

/** Everything the browser complains about while a page is open. */
export function complaints(page: Page): string[] {
  const list: string[] = [];
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && !/was preloaded using link preload but not used within a few seconds/.test(message.text()) && list.push(message.text()));
  page.on('pageerror', (error) => list.push(error.message));
  page.on('requestfailed', (request) => list.push(`${request.url()} ${request.failure()?.errorText}`));
  // Firefox prints everything the content policy stops. Here every browser does.
  void page.addInitScript(() => document.addEventListener('securitypolicyviolation', (event) => console.error(`The policy stopped ${event.blockedURI} (${event.effectiveDirective}) in ${event.sourceFile}`)));
  return list;
}
/** Opens a page and waits until it has loaded. If something never arrives, the failure names it. */
export async function visit(page: Page, url: string): Promise<Response | null> {
  const open = new Set<Request>();
  const asked = (request: Request) => void open.add(request);
  const answered = (request: Request) => void open.delete(request);
  page.on('request', asked).on('requestfinished', answered).on('requestfailed', answered);
  try {
    return await page.goto(url, { timeout: 12_000 });
  } catch (error) {
    throw new Error(`${url} did not finish loading. Still open: ${[...open].map((request) => request.url()).join(', ') || 'nothing'}. ${(error as Error).message}`, { cause: error });
  } finally {
    page.off('request', asked).off('requestfinished', answered).off('requestfailed', answered);
  }
}
/** What assistive technology would stumble over. Read from the top, where the fixed header covers nothing. */
export async function barriers(page: Page, tags?: string[]): Promise<string[]> {
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  const audit = new AxeBuilder({ page });
  const { violations } = await (tags ? audit.withTags(tags) : audit).analyze();
  return violations.map((item) => `${item.id} ${item.nodes.map((node) => node.target.join(' ')).join(', ')}`);
}
/** Waits until a part of the page answers. Parts further down wake up when they come near. */
export async function ready(page: Page, name: string): Promise<void> {
  const part = page.locator(`[data-island="${name}"]`).first();
  await part.scrollIntoViewIfNeeded();
  await expect(part).toHaveAttribute('data-ready', 'true');
}
export async function allReady(page: Page): Promise<void> {
  const parts = page.locator('[data-island]');
  for (let index = 0; index < (await parts.count()); index++) {
    await parts.nth(index).scrollIntoViewIfNeeded();
    await expect(parts.nth(index)).toHaveAttribute('data-ready', 'true');
  }
}
export const overflow = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Text that is cut off at a side, and controls that lie on top of each other. Scenery that nobody has to read may end anywhere. */
export const collisions = (page: Page): Promise<string[]> => page.evaluate(() => {
  const found: string[] = [];
  // What only screen readers get is painted in a single pixel.
  const visible = (node: Element) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && node.clientWidth !== 1 && !node.closest('.sr, .skip, [inert]');
  const name = (node: Element) => `${node.tagName.toLowerCase()} “${(node.textContent || node.getAttribute('aria-label') || '').trim().slice(0, 40)}”`;
  const clips = new Map([...document.body.querySelectorAll('*')].filter((node) => ['hidden', 'clip'].includes(getComputedStyle(node).overflowX)).map((node) => [node, node.getBoundingClientRect()]));
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    const parent = text.parentElement!;
    if (!text.textContent!.trim() || parent.closest('[aria-hidden="true"], script, style, noscript, textarea') || !visible(parent)) continue;
    range.selectNodeContents(text);
    const lines = [...range.getClientRects()];
    for (let box: Element | null = parent; box; box = box.parentElement) {
      const edge = clips.get(box);
      if (edge && edge.width > 1 && lines.some((line) => line.right > edge.right + 1 || line.left < edge.left - 1)) {
        found.push(`${name(parent)} is cut off`);
        break;
      }
    }
  }
  const controls = [...document.querySelectorAll('main a, main button, main input, main textarea, main summary, .site-head a, .site-head button')].filter(visible).map((node) => ({ node, lines: [...node.getClientRects()] }));
  controls.forEach((one, index) => {
    for (const two of controls.slice(index + 1)) {
      if (one.node.closest('.site-head') !== two.node.closest('.site-head') || one.node.contains(two.node) || two.node.contains(one.node)) continue;
      // Line by line, because a link inside a text can continue on the next one.
      const touch = one.lines.some((a) => two.lines.some((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
      if (touch) found.push(`${name(one.node)} covers ${name(two.node)}`);
    }
  });
  return found;
});
