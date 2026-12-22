import { expect, type Page } from '@playwright/test';

/** Everything the browser complains about while a page is open. */
export function complaints(page: Page): string[] {
  const list: string[] = [];
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && list.push(message.text()));
  page.on('pageerror', (error) => list.push(error.message));
  page.on('requestfailed', (request) => list.push(`${request.url()} ${request.failure()?.errorText}`));
  return list;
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

/** Text that is cut off, and controls that lie on top of each other. */
export const collisions = (page: Page): Promise<string[]> => page.evaluate(() => {
  const found: string[] = [];
  // What only screen readers get is painted in a single pixel.
  const visible = (node: Element) => node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && node.clientWidth !== 1 && !node.closest('.sr, .skip, [inert]');
  const name = (node: Element) => `${node.tagName.toLowerCase()} “${(node.textContent || node.getAttribute('aria-label') || '').trim().slice(0, 40)}”`;
  for (const node of document.body.querySelectorAll('*')) {
    if (!visible(node) || !['hidden', 'clip'].includes(getComputedStyle(node).overflowX) || node.matches('textarea, input')) continue;
    if (node.scrollWidth > node.clientWidth + 1) found.push(`${name(node)} is cut off`);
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
