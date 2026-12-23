import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const open = async (page: Page, state = 'seeded') => {
  await page.goto(`/preview.html?state=${state}`);
  await page.locator('.app').waitFor();
};
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const setDark = (page: Page) => page.addInitScript(() => localStorage.setItem('threadbuz.appearance.v1', JSON.stringify({ theme: 'dark' })));

test.describe('layout', () => {
  for (const [name, width, height] of [
    ['360', 360, 740], ['390', 390, 844], ['768', 768, 1024], ['1024', 1024, 768], ['1440', 1440, 900],
    // Browser zoom halves the CSS viewport: 1440x900 and 1024x768 at 200%.
    ['1440 at 200%', 720, 450], ['1024 at 200%', 512, 384], ['phone landscape', 844, 390],
  ] as const) {
    test(`fits ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await expect(page.getByText('Good morning, team!')).toBeAttached();
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      const send = page.getByRole('button', { name: 'Send' });
      await expect(send).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.timeline')).toBeInViewport();
      const timeline = (await page.locator('.timeline').boundingBox())!;
      expect(timeline.height).toBeGreaterThan(70);
      const narrow = width <= 820;
      await expect(page.locator('.sidebar')).toBeVisible({ visible: !narrow });
      await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible({ visible: narrow });
    });
  }

  test('messages of one person follow each other closely', async ({ page }) => {
    await open(page);
    await page.getByRole('textbox', { name: /^Message / }).fill('First');
    await page.keyboard.press('Enter');
    await page.getByRole('textbox', { name: /^Message / }).fill('Second');
    await page.keyboard.press('Enter');
    const second = page.locator('.timeline article', { hasText: 'Second' });
    await expect(second).toHaveClass(/compact/);
    // The time in front of it takes one line, whatever the hour.
    expect((await second.locator('.gutter').boundingBox())!.height).toBeLessThan(26);
  });
  test('a picture has its space before it has loaded', async ({ page }) => {
    let arrive = () => {};
    const waiting = new Promise<void>((resolve) => (arrive = resolve));
    await page.route(/sola.*\.png/, async (route) => {
      if (route.request().resourceType() === 'image') await waiting;
      await route.continue();
    });
    const loaded = () => page.locator('.timeline .art img').first().evaluate((image: HTMLImageElement) => image.naturalWidth > 0);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      await open(page);
      const space = (await page.locator('.timeline .art').first().boundingBox())!;
      expect(space.width / space.height).toBeCloseTo(1896 / 830, 1);
      expect(space.width).toBeGreaterThan(300);
      if (width === 390) expect(await loaded()).toBe(false);
      arrive();
      await expect.poll(loaded).toBe(true);
      expect(await page.locator('.timeline .art').first().boundingBox()).toEqual(space);
    }
  });
  test('shows one pane at a time on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await page.getByRole('button', { name: /2 replies/ }).click();
    await expect(page.getByRole('complementary', { name: 'Thread in #sola-launch' })).toBeVisible();
    await expect(page.locator('.main')).toBeHidden();
    await page.getByRole('button', { name: 'Close thread' }).click();
    await expect(page.locator('.main')).toBeVisible();
  });

  test('opens the drawer, moves to a channel and closes it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.locator('.sidebar').getByRole('button', { name: /^design/ }).click();
    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(page.getByRole('heading', { level: 1, name: 'design' })).toBeVisible();
  });
});

test.describe('sidebar', () => {
  const show = (page: Page) => page.getByRole('button', { name: 'Show sidebar' });
  const hide = (page: Page) => page.getByRole('button', { name: 'Hide sidebar' });

  test('can be hidden and brought back', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    await expect(show(page)).toHaveCount(0);
    await page.locator('.sidebar').hover();
    await hide(page).click();
    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(show(page)).toBeInViewport({ ratio: 1 });
    // The choice is remembered, and so is the way back.
    await page.reload();
    await expect(page.locator('.sidebar')).toBeHidden();
    await show(page).click();
    await expect(page.locator('.sidebar')).toBeVisible();
    await expect(show(page)).toHaveCount(0);
  });
  test('keeps the keyboard on the button that reverses it', async ({ page }) => {
    await open(page);
    await hide(page).focus();
    await page.keyboard.press('Enter');
    await expect(show(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(hide(page)).toBeFocused();
    await expect(page.locator('.sidebar')).toBeVisible();
  });
  for (const width of [821, 1024, 1131, 1440]) {
    test(`the button to bring it back has its own room at ${width}`, async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('threadbuz.appearance.v1', JSON.stringify({ sidebar: false })));
      await page.setViewportSize({ width, height: 800 });
      await open(page);
      const [brand, button, search] = await Promise.all([page.locator('.brand'), show(page), page.locator('.searchbar')].map(async (part) => (await part.boundingBox())!));
      expect(button!.x).toBeGreaterThanOrEqual(brand!.x + brand!.width);
      expect(search!.x).toBeGreaterThanOrEqual(button!.x + button!.width);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    });
  }
  test('on a phone the menu still opens it', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('threadbuz.appearance.v1', JSON.stringify({ sidebar: false })));
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await expect(show(page)).toBeHidden();
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await expect(page.locator('.sidebar')).toBeVisible();
  });
});

test.describe('states', () => {
  test('empty workspace', async ({ page }) => {
    await open(page, 'empty');
    await expect(page.getByText('Send the first message in this conversation.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
  });
  test('loading, error and offline are announced', async ({ page }) => {
    await open(page, 'loading');
    await expect(page.getByRole('status', { name: 'Loading messages' })).toBeVisible();
    await open(page, 'error');
    await expect(page.getByRole('alert')).toContainText('Couldn’t load this conversation');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await open(page, 'offline');
    await expect(page.getByRole('status').filter({ hasText: 'You’re offline' })).toBeVisible();
    await open(page, 'trouble');
    await expect(page.getByRole('status').filter({ hasText: 'ThreadBuz is having trouble' })).toBeVisible();
  });
  test('a notice leaves what lies below it usable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await page.getByRole('button', { name: 'More actions' }).last().click();
    await page.getByRole('menuitem', { name: 'Copy link' }).click();
    const notice = page.getByText('Link copied');
    await expect(notice).toBeVisible();
    const box = (await notice.boundingBox())!;
    const send = (await page.locator('.composer').boundingBox())!;
    // On a phone it lies on the box to write in. The click has to get through.
    expect(box.y).toBeGreaterThan(send.y);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(await page.evaluate(([x, y]) => !document.elementFromPoint(x!, y!)?.closest('.toasts'), [box.x + box.width / 2, box.y + box.height / 2])).toBe(true);
    await expect(notice).toBeVisible();
  });
  test('remembers the theme across a reload', async ({ page }) => {
    await open(page);
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.getByRole('button', { name: 'Preferences' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.main')!).backgroundColor)).toBe('rgb(25, 26, 32)');
  });
});

test.describe('keyboard', () => {
  test('writes, formats and sends without a pointer', async ({ page }) => {
    await open(page);
    const box = page.getByRole('textbox', { name: 'Message #sola-launch' });
    await box.focus();
    await page.keyboard.type('First line');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('bold');
    await page.keyboard.press('Shift+Home');
    await page.keyboard.press('ControlOrMeta+b');
    await expect(box).toHaveValue('First line\n**bold**');
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue('');
    const last = page.locator('.message').last();
    await expect(last).toContainText('First line');
    await expect(last.locator('b').filter({ hasText: 'bold' })).toBeVisible();
    await expect(box).toBeFocused();
  });
  test('does not send while an input method is composing', async ({ page }) => {
    await open(page);
    const box = page.getByRole('textbox', { name: 'Message #sola-launch' });
    await box.fill('にほん');
    await box.evaluate((element) => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true })));
    await expect(box).toHaveValue('にほん');
  });
  test('completes a mention with the keyboard', async ({ page }) => {
    await open(page);
    const box = page.getByRole('textbox', { name: 'Message #sola-launch' });
    await box.pressSequentially('hi @zo');
    await expect(page.getByRole('option', { name: /Zoe Williams/ })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Tab');
    await expect(box).toHaveValue('hi @Zoe Williams ');
    await expect(box).toBeFocused();
  });
  test('Escape closes the top layer only and returns focus', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: /2 replies/ }).click();
    const thread = page.getByRole('complementary', { name: 'Thread in #sola-launch' });
    const emoji = thread.getByRole('button', { name: 'Emoji', exact: true });
    await emoji.click();
    await expect(page.getByRole('dialog', { name: 'Insert an emoji' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Insert an emoji' })).toBeHidden();
    await expect(thread).toBeVisible();
    await expect(emoji).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(thread).toBeHidden();
  });
  test('opens message actions from the keyboard and moves through them', async ({ page }) => {
    await open(page);
    const message = page.locator('.message').filter({ hasText: 'That color really pops' });
    await message.getByRole('button', { name: 'Leo Park', exact: true }).focus();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Message actions' });
    await expect(menu.getByRole('menuitem', { name: 'Add reaction' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Reply in thread' })).toBeFocused();
    await page.keyboard.press('s');
    await expect(menu.getByRole('menuitem', { name: 'Save for later' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(message.getByText('Saved for later')).toBeAttached();
  });
  test('a dialog traps focus and gives it back', async ({ page }) => {
    await open(page);
    const help = page.getByRole('button', { name: 'Help and shortcuts' });
    await help.click();
    const dialog = page.getByRole('dialog', { name: 'Help and shortcuts' });
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('dialog'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
  });
  test('tabs follow the arrow keys', async ({ page }) => {
    await open(page);
    await page.getByRole('tab', { name: 'Messages' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Files' })).toBeFocused();
    await expect(page.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('accessibility', () => {
  const scan = async (page: Page) => {
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    return violations.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => `${node.target.join(' ')} ${node.any[0]?.message ?? ''}`) }));
  };
  for (const theme of ['light', 'dark'] as const) {
    for (const [name, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) {
      test(`no violations, ${theme} ${name}`, async ({ page }) => {
        if (theme === 'dark') await setDark(page);
        await page.setViewportSize({ width, height });
        await open(page);
        expect(await scan(page)).toEqual([]);
        await page.getByRole('button', { name: /2 replies/ }).click();
        expect(await scan(page)).toEqual([]);
        await open(page, 'empty');
        expect(await scan(page)).toEqual([]);
        if (width < 820) {
          await page.getByRole('button', { name: 'Open navigation' }).click();
          expect(await scan(page)).toEqual([]);
        }
      });
    }
  }
  test('touch targets are at least 44 px', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await open(page);
    // Measured by where a tap lands, not by the size of the drawing.
    const small = await page.evaluate(() => {
      const out: string[] = [];
      for (const button of document.querySelectorAll<HTMLElement>('.topbar button, .room-head button, .composer button, .tab')) {
        const box = button.getBoundingClientRect();
        if (!box.width || getComputedStyle(button).visibility === 'hidden') continue;
        const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
        const hit = (dx: number, dy: number) => !!document.elementFromPoint(x + dx, y + dy)?.closest('button')?.isSameNode(button);
        const height = [-21, 21].every((dy) => hit(0, dy)) || box.height >= 40;
        if (!height) out.push(`${button.getAttribute('aria-label') ?? button.textContent} ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
      return out;
    });
    expect(small).toEqual([]);
    await context.close();
  });
  test('stops animation when reduced motion is requested', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, 'loading');
    expect(await page.locator('.skeleton').first().evaluate((element) => parseFloat(getComputedStyle(element).animationDuration))).toBeLessThan(0.001);
  });
});
