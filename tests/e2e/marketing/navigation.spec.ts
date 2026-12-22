import { expect, test, type Page } from '@playwright/test';
import { at } from './releases.ts';
import { ready, visit } from './support.ts';

const menu = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name });
const open = async (page: Page, path = '/') => {
  await visit(page, at('local', path));
  await ready(page, 'Header');
};

test.describe('the header', () => {
  test('opens one menu at a time and closes it in every usual way', async ({ page }) => {
    await open(page);
    const [product, compare] = [menu(page, 'Product'), menu(page, 'Compare')];
    await product.click();
    await expect(product).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('link', { name: 'All features' }).first()).toBeVisible();
    await compare.click();
    await expect(product).toHaveAttribute('aria-expanded', 'false');
    await expect(compare).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(compare).toHaveAttribute('aria-expanded', 'false');
    await expect(compare).toBeFocused();
    await compare.click();
    await page.locator('.hero').click({ position: { x: 30, y: 300 } });
    await expect(compare).toHaveAttribute('aria-expanded', 'false');
    await compare.click();
    await compare.click();
    await expect(compare).toHaveAttribute('aria-expanded', 'false');
  });
  test('works with the keyboard alone', async ({ page }) => {
    await open(page);
    await menu(page, 'Product').focus();
    await page.keyboard.press('Enter');
    await expect(menu(page, 'Product')).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveText('All features');
    // Leaving the menu closes it, so it never covers what comes next.
    for (let step = 0; step < 5; step++) await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveText('Pricing');
    await menu(page, 'Resources').focus();
    await expect(menu(page, 'Product')).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(at('local', '/resources/approval-checklist'));
  });
  test('says which page this is', async ({ page }) => {
    await open(page, '/pricing');
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Pricing' })).toHaveAttribute('aria-current', 'page');
  });
  test('stays at the top without covering a heading somebody jumps to', async ({ page }) => {
    await open(page);
    await page.locator('.hero').getByRole('link', { name: 'See how it works' }).click();
    await expect(page).toHaveURL(at('local', '/#how-it-works'));
    const heading = page.getByRole('heading', { name: 'Which caption did the client approve?' });
    await expect(heading).toBeInViewport({ ratio: 1 });
    const [bar, box] = [(await page.locator('.site-head').boundingBox())!, (await heading.boundingBox())!];
    expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  });
  test('can be skipped', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveText('Try the demo');
  });
});

test.describe('the menu on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 } });
  test('takes over the page while it is open and gives the focus back', async ({ page }) => {
    await open(page);
    const opener = page.getByRole('button', { name: 'Menu', exact: true });
    await opener.click();
    const sheet = page.getByRole('dialog', { name: 'Menu' });
    await expect(sheet).toBeVisible();
    // Nothing behind it can be reached: the browser keeps the focus inside, or in its own controls.
    for (let step = 0; step < 30; step++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('dialog'))).toBe(true);
    }
    const before = await page.evaluate(() => scrollY);
    await page.mouse.move(5, 400);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => scrollY)).toBe(before);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await sheet.getByRole('button', { name: 'Close menu' }).click();
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();
  });
  test('closes when a link is followed, also within the page', async ({ page }) => {
    await open(page, '/pricing');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Menu' });
    await sheet.getByRole('link', { name: 'Threads' }).click();
    await expect(page).toHaveURL(at('local', '/features/threads'));
    await page.goBack();
    await expect(sheet).toBeHidden();
  });
  test('closes when the screen becomes wide', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.setViewportSize({ width: 1100, height: 700 });
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
    await expect(menu(page, 'Product')).toBeVisible();
  });
  test('keeps the main action in the bar while there is room', async ({ page }) => {
    await open(page);
    const action = page.locator('.site-head .bar-actions').getByRole('link', { name: 'Try the demo' });
    await expect(action).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.hero-example')).toBeInViewport();
  });
});

test.describe('moving around', () => {
  test('back, forward and reload show the right page', async ({ page }) => {
    await open(page);
    await page.locator('.essentials').getByRole('link', { name: 'See how threads work' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Keep the feedback beside the draft.');
    await page.getByRole('link', { name: 'See a client review' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Get a clear answer on one version.');
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Keep the feedback beside the draft.');
    await page.goForward();
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Get a clear answer on one version.');
  });
  test('every page can be opened from the one above it', async ({ page }) => {
    const opened: string[] = [];
    for (const [parent, count] of [['/features', 4], ['/compare', 4], ['/blog', 3], ['/resources', 5]] as const) {
      await visit(page, at('local', parent));
      const links = await page.locator('main .rows a').evaluateAll((list) => list.map((link) => (link as HTMLAnchorElement).pathname));
      expect(links).toHaveLength(count);
      for (const link of links) {
        await visit(page, at('local', parent));
        await page.locator(`main .rows a[href="${link}"]`).click();
        await expect(page).toHaveURL(at('local', link));
        opened.push(link);
      }
    }
    expect(new Set(opened).size).toBe(13);
  });
  test('an address with a slash or capitals leads to the one page, and an unknown one says so', async ({ page, request }) => {
    await visit(page, at('pilot', '/Features/Threads/?ref=x'));
    await expect(page).toHaveURL(at('pilot', '/features/threads?ref=x'));
    const response = await visit(page, at('pilot', '/resources/export'));
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('We couldn’t find that page.');
    await expect(page.locator('main').getByRole('link')).toHaveText(['Go home', 'Try the demo']);
    await page.getByRole('link', { name: 'Go home' }).click();
    await expect(page).toHaveURL(at('pilot'));
    // Unfinished pages don’t exist outside this machine, whatever they are called.
    for (const path of ['/privacy', '/terms', '/contact', '/blog/unwritten', '/dev/events', '/preview.html']) expect((await request.get(at('pilot', path))).status(), path).toBe(404);
    // Lists for search engines and readers are only made where the pages are meant to be found.
    for (const path of ['/feed.xml', '/sitemap.xml']) expect([(await request.get(at('local', path))).status(), (await request.get(at('pilot', path))).status()], path).toEqual([404, 200]);
  });
});

for (const path of ['/', '/demo', '/pricing', '/resources/approval-checklist']) {
  test(`every control on ${path} can be reached with Tab, is not hidden by the header and shows the focus`, async ({ page }) => {
    test.slow(path === '/', 'The longest page has the most stops.');
    await open(page, path);
    const seen = new Set<string>();
    for (let step = 0; step < 120; step++) {
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(async () => {
        const node = document.activeElement;
        if (!node || node === document.body) return null;
        const label = node.closest('label');
        const uncovered = () => {
          const box = node.getBoundingClientRect();
          const top = document.elementFromPoint(Math.min(Math.max(box.left + box.width / 2, 1), innerWidth - 1), Math.min(Math.max(box.top + box.height / 2, 1), innerHeight - 1));
          return !!top && (node.contains(top) || top.contains(node) || !!label?.contains(top));
        };
        // Safari scrolls to the new place a moment after the focus has moved.
        for (const until = performance.now() + 2000; performance.now() < until;) {
          for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
          if (uncovered()) break;
        }
        const style = getComputedStyle(node);
        return {
          id: `${node.tagName} ${node.textContent?.trim().slice(0, 40)} ${node.id} ${node.getAttribute('href')} ${node.closest('footer, header, main')?.tagName}`,
          outline: parseFloat(style.outlineWidth) * Number(style.outlineStyle !== 'none'),
          uncovered: uncovered(),
        };
      });
      if (!focus) break;
      expect(focus.outline, focus.id).toBeGreaterThanOrEqual(3);
      expect(focus.uncovered, `${focus.id} is covered`).toBe(true);
      seen.add(focus.id);
    }
    expect(seen.size).toBeGreaterThan(20);
  });
}
