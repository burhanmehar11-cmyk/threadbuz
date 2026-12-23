import { expect, test, type Page } from '@playwright/test';
import { at } from './releases.ts';
import { ready, visit } from './support.ts';

const FIRST = 'A little sunshine in every sip. Sola is almost here.';
const FRIDAY = 'A little sunshine in every sip. Sola arrives Friday.';
const open = async (page: Page, path: string, part: string) => {
  await visit(page, at('pilot', path));
  await ready(page, part);
  return page.locator(`[data-island="${part}"]`).first();
};
/** Where the content below an example starts. If it moves, reading is interrupted. */
const bottom = (page: Page, selector: string) => page.locator(selector).evaluate((node) => Math.round(node.getBoundingClientRect().bottom + scrollY));

test.describe('home page', () => {
  test('switches between the team and the client without moving the page', async ({ page }) => {
    const hero = await open(page, '/', 'HeroExample');
    await expect(hero.getByRole('tabpanel', { name: 'Team view' })).toContainText('Can we confirm the launch day?');
    const before = await bottom(page, '.hero-example');
    await hero.getByRole('tab', { name: 'Client view' }).click();
    const client = hero.getByRole('tabpanel', { name: 'Client view' });
    await expect(client).toContainText(FIRST);
    await expect(client).not.toContainText(/Maya|Ayaan|launch day/);
    await expect(hero.getByRole('tabpanel', { name: 'Team view' })).toBeHidden();
    expect(await bottom(page, '.hero-example')).toBe(before);
    // The arrows move between tabs and keep the focus there.
    await page.keyboard.press('ArrowLeft');
    await expect(hero.getByRole('tab', { name: 'Team view' })).toBeFocused();
    await expect(hero.getByRole('tab', { name: 'Team view' })).toHaveAttribute('aria-selected', 'true');
  });
  test('walks through three states in any order', async ({ page }) => {
    const walk = await open(page, '/', 'Walkthrough');
    const before = await bottom(page, '.walk');
    await expect(walk.getByRole('tabpanel', { name: /Discuss the draft/ })).toContainText('Leave the media budget in our internal brief.');
    await walk.getByRole('tab', { name: /Check the decision/ }).click();
    const decision = walk.getByRole('tabpanel', { name: /Check the decision/ });
    await expect(decision).toContainText('Version 2 approved');
    await expect(decision).toContainText(FRIDAY);
    await expect(decision).toContainText('18 Dec 2026 · 10:30 UTC · Example');
    await walk.getByRole('tab', { name: /Show the client/ }).click();
    await expect(walk.getByRole('tabpanel', { name: /Show the client/ })).not.toContainText(/budget|Zoe|Maya/);
    expect(await bottom(page, '.walk')).toBe(before);
    await expect(walk.getByRole('link', { name: 'Try the full review' })).toHaveAttribute('href', '/demo');
  });
  test('shows both sides of a review next to each other, or behind two tabs on a phone', async ({ page }) => {
    const sides = await open(page, '/', 'Boundary');
    const [team, client] = [sides.getByRole('group', { name: 'Inside the team' }), sides.getByRole('group', { name: 'Sent for review' })];
    await expect(team).toBeVisible();
    await expect(client).toBeVisible();
    for (const side of [team, client]) await expect(side).toContainText(FRIDAY);
    await expect(team).toContainText('Leave the media budget in our internal brief.');
    await expect(client).not.toContainText(/budget|Zoe|Ayaan/);
    await page.setViewportSize({ width: 390, height: 780 });
    await expect(sides.getByRole('tabpanel', { name: 'Inside the team' })).toBeVisible();
    await expect(sides.getByRole('tabpanel', { name: 'Sent for review' })).toBeHidden();
    await sides.getByRole('tab', { name: 'Sent for review' }).click();
    await expect(sides.getByRole('tabpanel', { name: 'Sent for review' })).toBeVisible();
    await expect(sides.getByRole('tabpanel', { name: 'Inside the team' })).toBeHidden();
  });
  test('shows the words of either version and never changes what was decided', async ({ page }) => {
    const versions = await open(page, '/', 'Versions');
    const [second, first] = [versions.getByRole('tab', { name: /Version 2/ }), versions.getByRole('tab', { name: /Version 1/ })];
    await expect(second).toContainText('Approved');
    await expect(first).toContainText('Changes requested');
    await first.click();
    await expect(versions.getByText(FIRST)).toBeVisible();
    await expect(versions.getByText(FRIDAY)).toBeHidden();
    await expect(second).toContainText('Approved');
    await expect(first).toContainText('Changes requested');
  });
  test('opens the first answer on a wide screen only', async ({ page }) => {
    await open(page, '/', 'Header');
    const answers = page.locator('.faq details');
    await expect(answers).toHaveCount(14);
    await expect(answers.first()).toHaveAttribute('open', '');
    await page.setViewportSize({ width: 390, height: 780 });
    await page.reload();
    await expect(answers.first()).not.toHaveAttribute('open');
  });
});

test.describe('features', () => {
  test('channels and a direct message stay apart, with a way back', async ({ page }) => {
    const chat = await open(page, '/features/team-chat', 'ChannelsExample');
    const [launch, design, maya] = ['sola-launch', 'design', 'Maya'].map((name) => chat.getByRole('button', { name, exact: true }));
    await expect(launch!).toHaveAttribute('aria-current', 'true');
    await expect(chat).toContainText('The artwork is ready for review.');
    await design!.click();
    await expect(chat).toContainText('Can we crop the image for mobile?');
    await expect(chat).not.toContainText('The artwork is ready for review.');
    await expect(chat.getByRole('status')).toHaveText('design');
    await maya!.click();
    await expect(chat).toContainText('Is the launch still on Friday?');
    await expect(maya!).toHaveAttribute('aria-current', 'true');
    await expect(design!).not.toHaveAttribute('aria-current');
    await chat.getByRole('button', { name: 'Back to #design' }).click();
    await expect(chat).toContainText('Can we crop the image for mobile?');
  });
  test('a thread opens beside its message and gives the focus back', async ({ page }) => {
    const thread = await open(page, '/features/threads', 'ThreadExample');
    const replies = thread.getByRole('button', { name: '2 replies' });
    await replies.click();
    await expect(replies).toHaveAttribute('aria-expanded', 'true');
    await expect(thread.getByText('Friday works. Please add the day to the caption.')).toBeVisible();
    await expect(thread.getByRole('heading', { name: 'Thread' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(replies).toBeFocused();
    await expect(thread.getByText('Friday works. Please add the day to the caption.')).toBeHidden();
    await page.setViewportSize({ width: 390, height: 780 });
    await replies.click();
    await expect(thread.getByText('Can we confirm the launch day?')).toBeHidden();
    await thread.getByRole('button', { name: 'Back to channel' }).click();
    await expect(thread.getByText('Can we confirm the launch day?')).toBeVisible();
    await expect(replies).toBeFocused();
  });
  test('approvals compare two versions and lead to the demo', async ({ page }) => {
    const versions = await open(page, '/features/client-approvals', 'Versions');
    await versions.getByRole('tab', { name: /Version 1/ }).click();
    await expect(versions.getByText(FIRST)).toBeVisible();
    await page.getByRole('link', { name: 'Try the review' }).click();
    await expect(page).toHaveURL(at('pilot', '/demo'));
  });
  test('search filters the sample and asks no server', async ({ page }) => {
    const search = await open(page, '/features/search', 'SearchExample');
    await page.waitForLoadState('networkidle');
    // The picture of a decision is one of the site's own files and may load now.
    const requests: string[] = [];
    page.on('request', (request) => new URL(request.url()).pathname.startsWith('/assets/') || requests.push(request.url()));
    const field = search.getByLabel('Search the sample campaign');
    await expect(field).toHaveValue('Friday');
    await expect(search.getByRole('status')).toHaveText('2 messages and 1 decision found');
    await search.getByRole('button', { name: /Ayaan · #sola-launch/ }).click();
    await expect(search.locator('.context')).toContainText('Can we confirm the launch day?');
    await search.getByRole('tab', { name: 'Decisions' }).click();
    await search.getByRole('button', { name: /Version 2 approved/ }).click();
    await expect(search.locator('.context')).toContainText(FRIDAY);
    await field.fill('zebra');
    await expect(search.getByRole('status')).toHaveText('No sample matches. Try Friday or Sola.');
    await search.getByRole('button', { name: 'Clear search' }).click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await field.fill('sOLa');
    await expect(search.getByRole('status')).toContainText('1 decision found');
    expect(requests).toEqual([]);
    expect(page.url()).toBe(at('pilot', '/features/search'));
  });

  test('the search stays usable on the narrowest phone, also with wide letters', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const search = await open(page, '/features/search', 'SearchExample');
    await page.evaluate(() => document.body.style.setProperty('font-family', 'DejaVu Sans, Verdana'));
    const field = search.getByLabel('Search the sample campaign');
    // The whole word that is searched for can be read.
    expect(await field.evaluate((node: HTMLInputElement) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    const [frame, tabs] = await Promise.all([search.locator('.search-example'), search.getByRole('tablist')].map((part) => part.evaluate((node) => node.getBoundingClientRect().right)));
    expect(tabs).toBeLessThan(frame! - 12);
    await search.getByRole('button', { name: 'Clear search' }).click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
  });
});

test.describe('tools', () => {
  test('the plan finder answers from three numbers and explains mistakes', async ({ page }) => {
    await visit(page, at('local', '/pricing'));
    await ready(page, 'PlanFit');
    const fit = page.locator('.fit');
    const ask = async (staff: string, projects: string, reviews: string) => {
      await fit.getByLabel('Staff').fill(staff);
      await fit.getByLabel('Active projects').fill(projects);
      await fit.getByLabel('Review invitations a month').fill(reviews);
      await fit.getByRole('button', { name: 'Find a plan' }).click();
    };
    const answer = fit.getByRole('status');
    for (const [staff, projects, reviews, text] of [['5', '5', '100', 'Studio covers this.'], ['6', '5', '100', 'Agency covers this.'], ['5', '5', '101', 'Agency covers this.'], ['15', '20', '400', 'Agency covers this.'], ['16', '20', '400', 'These plans don’t cover that combination.']] as const) {
      await ask(staff, projects, reviews);
      await expect(answer).toContainText(text);
      await expect(answer).toContainText('Estimate based on seats, projects and invitations. Check storage separately.');
    }
    await ask('5', '5', '100');
    await expect(answer).toContainText('10 GB');
    // An answer for other numbers would mislead.
    await fit.getByLabel('Staff').fill('7');
    await expect(answer).toHaveText('');
    await ask('0', '1.5', '');
    await expect(fit.getByLabel('Staff')).toBeFocused();
    await expect(fit.locator('.error')).toHaveText(['Enter a whole number of 1 or more.', 'Enter a whole number of 1 or more.', 'Enter a whole number of 0 or more.']);
    await expect(fit.getByLabel('Active projects')).toHaveAttribute('aria-invalid', 'true');
    await expect(answer).toHaveText('');
  });
  test('the checklist counts, starts over and prints with room for notes', async ({ page }) => {
    await page.addInitScript(() => {
      window.print = () => document.body.setAttribute('data-printed', 'yes');
    });
    const list = await open(page, '/resources/approval-checklist', 'Checklist');
    const boxes = list.getByRole('checkbox');
    await expect(boxes).toHaveCount(6);
    for (const index of [0, 2, 5]) await boxes.nth(index).check();
    await expect(list.getByRole('status')).toHaveText('3 of 6 checked');
    await list.getByRole('button', { name: 'Print or save as PDF' }).click();
    await expect(page.locator('body')).toHaveAttribute('data-printed', 'yes');
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('heading', { name: 'Client approval checklist' })).toBeVisible();
    await expect(page.getByText('Notes', { exact: true })).toBeVisible();
    for (const hidden of ['.site-head', '.site-foot', '.checklist .actions', '.crumbs', '.onward']) await expect(page.locator(hidden).first()).toBeHidden();
    await expect(boxes.nth(2)).toBeChecked();
    await page.emulateMedia({ media: 'screen' });
    await list.getByRole('button', { name: 'Reset checklist' }).click();
    await expect(list.getByRole('status')).toHaveText('0 of 6 checked');
    await boxes.nth(1).check();
    await page.reload();
    await expect(page.locator('[data-island="Checklist"]').getByRole('status')).toHaveText('0 of 6 checked');
  });
  test('the status page reports what the service answers, and nothing it doesn’t know', async ({ page, context }) => {
    const state = async (value: string) => {
      await context.addCookies([{ name: 'stand-in', value, url: at('pilot') }]);
      await visit(page, at('pilot', '/status'));
    };
    await state('up');
    await expect(page.getByText('The service and its database answered.')).toBeVisible();
    await expect(page.getByText(/^Checked from your browser on .+ This is one check, not a history\.$/)).toBeVisible();
    await state('down');
    await expect(page.getByText('The service answered that it isn’t ready.')).toBeVisible();
    await state('broken');
    await expect(page.getByText('Live status is unavailable.')).toBeVisible();
    await page.route('**/readyz', (route) => route.abort());
    await page.reload();
    await expect(page.getByText('Live status is unavailable.')).toBeVisible();
  });
});
