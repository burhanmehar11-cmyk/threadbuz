import { expect, test, type Page, type Request } from '@playwright/test';
import { at, type Release } from './releases.ts';
import { complaints, ready, visit } from './support.ts';

const FIRST = 'A little sunshine in every sip. Sola is almost here.';
const FRIDAY = 'A little sunshine in every sip. Sola arrives Friday.';
const PRIVATE = /budget|Zoe|Maya|Ayaan|Can we confirm/;

async function start(page: Page, release: Release = 'pilot') {
  await visit(page, at(release, '/demo'));
  await ready(page, 'Demo');
  const demo = page.locator('.demo');
  const press = (name: string) => demo.getByRole('button', { name, exact: true }).click();
  return { demo, press, heading: demo.getByRole('heading', { level: 2 }), draft: demo.getByLabel('Caption for version 2') };
}

for (const [width, height] of [[1280, 800], [390, 844]] as const) {
  test(`a double click takes one step, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const { demo } = await start(page);
    const twice = async (name: string, phase: string) => {
      await demo.getByRole('button', { name, exact: true }).dblclick();
      await expect(page.locator(`.demo[data-phase="${phase}"]`)).toBeVisible();
    };
    await twice('Preview client view', 'review');
    await twice('Request changes', 'request');
    await demo.getByLabel('Feedback for the team').fill('Please add the day.');
    await twice('Send sample feedback', 'revise');
    await demo.getByLabel('Caption for version 2').fill(FRIDAY);
    await twice('Preview version 2', 'review2');
    await twice('Approve version 2', 'confirm2');
    await twice('Confirm sample approval', 'record');
    expect(page.url()).toBe(at('pilot', '/demo'));
  });
}

test('approving the first version ends with its original words', async ({ page }) => {
  const { demo, press, heading } = await start(page);
  await expect(demo.getByText('Step 1 of 4')).toBeVisible();
  await press('Preview client view');
  await expect(demo.getByText('Step 2 of 4')).toBeVisible();
  await press('Approve version 1');
  await expect(heading).toHaveText('Approve version 1?');
  await expect(demo.getByText(FIRST)).toBeVisible();
  await press('Confirm sample approval');
  await expect(demo.getByText('Step 4 of 4')).toBeVisible();
  await expect(demo.getByText('Version 1 approved')).toBeVisible();
  await expect(demo.getByText(FIRST)).toBeVisible();
  await expect(demo.getByText('18 Dec 2026 · 10:30 UTC · Example')).toBeVisible();
  await expect(demo.getByText('Earlier feedback on version 1')).toHaveCount(0);
  await expect(demo.getByRole('link', { name: 'Compare plans' })).toHaveAttribute('href', '/pricing');
});

test('a change request leads to a second version and its approval', async ({ page }) => {
  const { demo, press, heading, draft } = await start(page);
  await press('Preview client view');
  await press('Request changes');
  const feedback = demo.getByLabel('Feedback for the team');
  await expect(feedback).toHaveValue('Please mention Friday in the caption.');
  await feedback.fill('   ');
  await press('Send sample feedback');
  await expect(demo.getByRole('alert')).toHaveText('Add a short note about what to change.');
  await expect(feedback).toBeFocused();
  await expect(feedback).toHaveAttribute('aria-invalid', 'true');
  await feedback.fill('Say that it starts on Friday, please.');
  await expect(demo.getByRole('alert')).toHaveCount(0);
  await press('Send sample feedback');

  await expect(heading).toHaveText('Write version 2');
  await expect(demo.getByRole('status').last()).toHaveText('The sample feedback is back with the team.');
  await expect(demo.getByText('Say that it starts on Friday, please.')).toBeVisible();
  await expect(demo.getByText('Caption in version 1')).toBeVisible();
  const preview = demo.getByRole('button', { name: 'Preview version 2' });
  // Unchanged and blank words can't be shown to a client.
  await expect(preview).toBeDisabled();
  await draft.fill('  ');
  await expect(preview).toBeDisabled();
  await expect(demo.getByText('Write a caption to preview version 2.')).toBeVisible();
  await draft.fill(` ${FIRST} `);
  await expect(preview).toBeDisabled();
  await press('Use Friday caption');
  await expect(draft).toHaveValue(FRIDAY);
  await preview.click();

  await expect(heading).toHaveText('Show version 2 to the client');
  await press('Back to edit');
  await expect(draft).toHaveValue(FRIDAY);
  await preview.click();
  await press('Approve version 2');
  await expect(demo.getByText(FRIDAY)).toBeVisible();
  await press('Back to edit');
  await expect(draft).toHaveValue(FRIDAY);
  await preview.click();
  await press('Approve version 2');
  // A second click of an impatient visitor changes nothing.
  await demo.getByRole('button', { name: 'Confirm sample approval' }).dblclick();
  await expect(demo.getByText('Version 2 approved')).toBeVisible();
  await expect(demo.getByRole('status').last()).toHaveText('Sample approval recorded.');
  await expect(demo.getByText(FRIDAY)).toBeVisible();
  await expect(demo.getByText('Say that it starts on Friday, please.')).toBeVisible();
});

test('own words are shown as text, counted, and copied exactly', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Reading the clipboard back needs a permission only Chromium has.');
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: at('pilot').slice(0, -1) });
  const { demo, press, draft } = await start(page);
  await press('Preview client view');
  await press('Request changes');
  await press('Send sample feedback');
  await draft.fill('x'.repeat(300));
  await expect(draft).toHaveValue('x'.repeat(280));
  await expect(demo.getByText('280 of 280 characters')).toBeVisible();
  const words = 'Sola <img src=x onerror=alert(1)> & “Friday” 🍊\nSecond line';
  await draft.fill(words);
  await press('Preview version 2');
  await expect(demo.locator('.caption')).toHaveText(words, { useInnerText: true });
  await expect(demo.locator('img')).toHaveCount(1);
  await press('Approve version 2');
  await press('Confirm sample approval');
  await press('Copy approved caption');
  await expect(demo.getByText('Caption copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(words);
});

test('without a clipboard the words can be selected instead', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('blocked')) } }));
  const { demo, press } = await start(page);
  await press('Preview client view');
  await press('Approve version 1');
  await press('Confirm sample approval');
  await press('Copy approved caption');
  await expect(demo.getByText('Select the caption to copy it.')).toBeVisible();
  await expect(demo.getByText('Caption copied')).toHaveCount(0);
  const field = demo.getByLabel('Approved caption');
  await expect(field).toHaveValue(FIRST);
  await expect(field).toBeFocused();
  expect(await field.evaluate((node: HTMLTextAreaElement) => node.value.slice(node.selectionStart, node.selectionEnd))).toBe(FIRST);
});

test('the client’s side never contains the team’s words', async ({ page }) => {
  const { demo, press } = await start(page);
  await expect(demo).toContainText('Leave the media budget in our internal brief.');
  const seen = async () => `${await demo.innerHTML()} ${await demo.ariaSnapshot()}`;
  await press('Preview client view');
  expect(await seen()).not.toMatch(PRIVATE);
  await press('Approve version 1');
  expect(await seen()).not.toMatch(PRIVATE);
  await press('Back to the review');
  await press('Request changes');
  expect(await seen()).not.toMatch(PRIVATE);
  await press('Send sample feedback');
  await press('Use Friday caption');
  await press('Preview version 2');
  expect(await seen()).not.toMatch(PRIVATE);
});

test('starting over and reloading forget everything', async ({ page }) => {
  const { demo, press, heading, draft } = await start(page);
  await expect(demo.getByRole('button', { name: 'Start over' })).toBeDisabled();
  await press('Preview client view');
  await press('Request changes');
  await demo.getByLabel('Feedback for the team').fill('Something private');
  await press('Send sample feedback');
  await draft.fill('My own caption');
  await press('Start over');
  await expect(heading).toHaveText('The team’s thread');
  await expect(heading).toBeFocused();
  await press('Preview client view');
  await press('Request changes');
  await expect(demo.getByLabel('Feedback for the team')).toHaveValue('Please mention Friday in the caption.');
  await press('Send sample feedback');
  await expect(draft).toHaveValue(FIRST);
  await draft.fill('My own caption');
  await page.reload();
  await ready(page, 'Demo');
  await expect(heading).toHaveText('The team’s thread');
});

test('it stays in this tab: no request, no storage, no address', async ({ page, context }) => {
  const loaded = new Set<string>();
  const requests: string[] = [];
  const atStart = (request: Request) => void loaded.add(request.url());
  page.on('request', atStart);
  const { press, draft } = await start(page);
  await page.waitForLoadState('networkidle');
  page.off('request', atStart);
  // Safari takes a picture it already has through its loader again when a new step shows it.
  page.on('request', (request) => !loaded.has(request.url()) && requests.push(request.url()));
  await press('Preview client view');
  await press('Request changes');
  await press('Send sample feedback');
  await draft.fill('My own caption');
  await press('Preview version 2');
  await press('Approve version 2');
  await press('Confirm sample approval');
  await page.waitForTimeout(300);
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, location.href])).toEqual([0, 0, at('pilot', '/demo')]);
  expect(await context.cookies()).toEqual([]);
});

test('works with the keyboard alone, and the focus follows each step', async ({ page }) => {
  const problems = complaints(page);
  const { demo, heading } = await start(page);
  const reach = async (name: string) => {
    for (let step = 0; step < 25; step++) {
      await page.keyboard.press('Tab');
      if (await demo.getByRole('button', { name, exact: true }).evaluate((node) => node === document.activeElement).catch(() => false)) return;
    }
    throw new Error(`${name} can’t be reached`);
  };
  for (const [button, title] of [['Preview client view', 'What the client sees'], ['Request changes', 'What should change?'], ['Send sample feedback', 'Write version 2']] as const) {
    await reach(button);
    await page.keyboard.press('Enter');
    await expect(heading).toHaveText(title);
    await expect(heading).toBeFocused();
    await expect(demo.getByText(/^Step \d of 4$/)).toBeInViewport({ ratio: 1 });
  }
  await reach('Use Friday caption');
  await page.keyboard.press('Space');
  await reach('Preview version 2');
  await page.keyboard.press('Enter');
  await reach('Approve version 2');
  await page.keyboard.press('Enter');
  await reach('Confirm sample approval');
  await page.keyboard.press('Enter');
  await expect(heading).toHaveText('The decision, on record');
  await expect(heading).toBeFocused();
  expect(problems).toEqual([]);
});

test('moves gently, or not at all for people who prefer that', async ({ page }) => {
  const { press } = await start(page);
  const motion = () => page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('.demo-body')!);
    return { name: style.animationName, seconds: parseFloat(style.animationDuration) };
  });
  await press('Preview client view');
  const gentle = await motion();
  expect(gentle.name).not.toBe('none');
  expect(gentle.seconds).toBe(0.22);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await press('Request changes');
  const still = await motion();
  expect(still.name === 'none' || still.seconds < 0.01).toBe(true);
});

test('after a launch the last step offers a workspace', async ({ page }) => {
  const { demo, press } = await start(page, 'launch');
  await press('Preview client view');
  await press('Approve version 1');
  await press('Confirm sample approval');
  await expect(demo.getByRole('link', { name: 'Start a workspace' })).toHaveAttribute('href', '/start');
});
