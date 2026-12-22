/** Everything on the home page that moves: when it does, how it stops, and that nothing depends on it. */
import { expect, test, type Page } from '@playwright/test';
import { at } from './releases.ts';
import { allReady, barriers, ready, visit } from './support.ts';

const stage = (page: Page) => page.locator('.stage');
const phone = (page: Page) => page.getByRole('group', { name: 'What the client sees' });
const reply = (page: Page) => page.getByRole('tabpanel', { name: 'Team view' }).getByText('Friday works. Please add the day to the caption.');
/** What moves at this moment, apart from what follows the reader's own scrolling. */
const moving = (page: Page) => page.evaluate(() => document.getAnimations()
  .filter((item) => item.playState === 'running' && item.timeline === document.timeline)
  .map((item) => `${(item as CSSAnimation).animationName ?? (item as CSSTransition).transitionProperty} ${((item.effect as KeyframeEffect).target as Element).className}`));
/** Lets time pass. After each step the page may draw and set its next timer, however slow the machine is. */
const later = async (page: Page, ms: number, step = 100) => {
  for (let passed = 0; passed < ms; passed += step) {
    await page.clock.runFor(step);
    await page.evaluate(async () => {
      for (let turn = 0; turn < 3; turn++) await new Promise((go) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = go; port2.postMessage(0); });
    });
  }
};

test.slow(({ browserName }) => browserName === 'webkit', 'Without a graphics chip, Safari’s engine takes its time to draw this page.');

test.describe('the opening example', () => {
  test.beforeEach(async ({ page }) => {
    // Time only passes when a test says so, however long the browser takes to draw.
    await page.clock.install({ time: '2026-12-22T09:00:00Z' });
    await page.clock.pauseAt('2026-12-22T09:00:01Z');
    await visit(page, at('pilot'));
    await ready(page, 'HeroExample');
  });
  test('plays once, from the first draft to the answer, and rests there', async ({ page }) => {
    await expect(phone(page)).toBeHidden();
    await expect(stage(page)).toHaveAttribute('data-step', '0');
    await expect(reply(page)).toBeHidden();
    await later(page, 2000);
    await expect(page.getByText('Ayaan is typing')).toBeVisible();
    await later(page, 1500);
    await expect(reply(page)).toBeVisible();
    await later(page, 6000);
    await expect(phone(page)).toBeVisible();
    await expect(phone(page).getByRole('button')).toHaveText('Approve version 2');
    await later(page, 5400);
    await expect(phone(page).getByRole('button')).toHaveText('Approved');
    await expect(stage(page)).toHaveAttribute('data-end', 'true');
    await expect(page.getByRole('button', { name: 'Keep the answer' })).toHaveAttribute('aria-current', 'step');
    await later(page, 30_000, 1000);
    await expect(stage(page)).toHaveAttribute('data-end', 'true');
    // Watching is not deciding, so nothing is announced.
    await expect(stage(page).getByRole('status')).toHaveText('');
    await page.getByRole('button', { name: 'Play the example again' }).click();
    await expect(stage(page)).toHaveAttribute('data-step', '0');
    await expect(phone(page)).toBeHidden();
  });
  test('waits for a visitor who takes over', async ({ page }) => {
    await page.getByRole('button', { name: 'Show the client' }).click();
    await expect(phone(page)).toBeVisible();
    await later(page, 30_000, 1000);
    const approve = phone(page).getByRole('button');
    await expect(approve).toHaveText('Approve version 2');
    await expect(page.getByRole('tabpanel', { name: 'Team view' })).toContainText('Waiting');
    await approve.click();
    await expect(approve).toHaveText('Approved');
    await expect(page.getByRole('tabpanel', { name: 'Team view' })).toContainText('Approved');
    await expect(stage(page).getByRole('status')).toHaveText('Version 2 is approved in this example.');
    await page.getByRole('button', { name: 'Share the draft' }).click();
    await expect(phone(page)).toBeHidden();
    await expect(reply(page)).toBeHidden();
  });
  test('stands still with everything else after one press, and goes on after another', async ({ page }) => {
    await page.getByRole('button', { name: 'Pause all movement' }).click();
    await expect.poll(() => moving(page)).toEqual([]);
    const step = await stage(page).getAttribute('data-step');
    await later(page, 30_000, 1000);
    await expect(stage(page)).toHaveAttribute('data-step', step!);
    // Parts further down obey too.
    await page.locator('.river').scrollIntoViewIfNeeded();
    await expect.poll(() => moving(page).then((all) => all.filter((item) => !/opacity|translate|transform/.test(item)))).toEqual([]);
    await page.getByRole('button', { name: 'Resume all movement' }).click();
    await expect.poll(async () => (await moving(page)).length).toBeGreaterThan(0);
    await later(page, 20_000, 200);
    await expect(stage(page)).toHaveAttribute('data-end', 'true');
  });
});

test('parts further down come in once and are complete afterwards', async ({ page }) => {
  test.slow(); // It walks the whole page, and without a graphics chip every part takes a while to draw.
  await visit(page, at('pilot'));
  await allReady(page);
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'on');
  for (const scene of await page.locator('[data-scene]').all()) {
    await scene.scrollIntoViewIfNeeded();
    await expect(scene).toHaveAttribute('data-seen', '');
  }
  const unfinished = () => page.locator('[data-scene], .pop, .stamp').evaluateAll((all) => all.filter((node) => getComputedStyle(node).opacity !== '1' || !['none', '0px'].includes(getComputedStyle(node).translate)).map((node) => node.className));
  await expect.poll(unfinished).toEqual([]);
  // The checks take long where a page is drawn without a graphics chip, so they look at it standing still.
  await page.getByRole('button', { name: 'Pause all movement' }).click();
  expect(await barriers(page)).toEqual([]);
});

test.describe('for somebody who asked for less movement', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test('nothing moves, and the example shows its end', async ({ page }) => {
    await visit(page, at('pilot'));
    await ready(page, 'HeroExample');
    await expect(phone(page).getByRole('button')).toHaveText('Approved');
    await expect(reply(page)).toBeVisible();
    // There is nothing to pause.
    await expect(page.getByRole('button', { name: /all movement/ })).toBeHidden();
    await allReady(page);
    await expect.poll(() => moving(page)).toEqual([]);
    expect(await page.locator('[data-scene]').evaluateAll((all) => all.filter((node) => getComputedStyle(node).opacity !== '1').length)).toBe(0);
    // The chapters still work, without anything in between.
    await page.getByRole('button', { name: 'Show the client' }).click();
    await expect(phone(page).getByRole('button')).toHaveText('Approve version 2');
    await phone(page).getByRole('button').click();
    await expect(phone(page).getByRole('button')).toHaveText('Approved');
  });
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('the whole story can be read, and no button is there that does nothing', async ({ page }) => {
    await visit(page, at('pilot'));
    for (const text of ['Friday works. Please add the day to the caption.', 'Leave the media budget in our internal brief.', 'A little sunshine in every sip. Sola arrives Friday.']) await expect(page.locator('.stage').getByText(text).first()).toBeVisible();
    await expect(page.locator('.stage, .story, .devices').getByRole('button')).toHaveCount(0);
    expect(await page.locator('[data-scene]').evaluateAll((all) => all.every((node) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })))).toBe(true);
  });
});

test('one conversation can be seen by day and by night', async ({ page }) => {
  await visit(page, at('pilot'));
  await ready(page, 'Devices');
  const look = page.getByRole('group', { name: 'Look' });
  const screen = page.getByRole('group', { name: 'Sample channel on a computer' });
  await expect(look.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  await expect(screen).toHaveClass(/dark/);
  await expect(screen).toContainText('The green one reads best from a distance.');
  const box = await page.locator('#devices').boundingBox();
  await look.getByRole('button', { name: 'Light' }).click();
  await expect(look.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
  await expect(screen).not.toHaveClass(/dark/);
  await expect(screen).toContainText('The green one reads best from a distance.');
  expect((await page.locator('#devices').boundingBox())!.height).toBeCloseTo(box!.height, 1);
  await expect.poll(async () => (await barriers(page))).toEqual([]);
});
