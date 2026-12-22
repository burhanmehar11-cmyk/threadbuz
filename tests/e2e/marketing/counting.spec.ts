import { expect, test, type Page } from '@playwright/test';
import type { BrowserEvent } from '@threadbuz/contracts';
import { at } from './releases.ts';
import { ready, visit } from './support.ts';

/** The developers' viewer in a second tab. It exists in a local test build only. */
async function viewer(page: Page) {
  const events = await page.context().newPage();
  await visit(events, at('local', '/dev/events'));
  await ready(events, 'Events');
  const list = async () => (await events.locator('.event-log code').allTextContents()).map((text) => JSON.parse(text) as BrowserEvent);
  return { list, cell: (label: string) => events.getByRole('row', { name: label }).getByRole('cell') };
}
const step = (page: Page, name: string) => page.locator('.demo').getByRole('button', { name, exact: true });

test('off, which is the default, means no request, no channel and no trace', async ({ page, context }) => {
  await page.addInitScript(() => {
    const calls = ((window as unknown as { calls: string[] }).calls = []) as string[];
    for (const name of ['BroadcastChannel', 'WebSocket', 'EventSource', 'XMLHttpRequest'] as const) Object.defineProperty(window, name, { value: class { constructor() { calls.push(name); } } });
    navigator.sendBeacon = () => (calls.push('sendBeacon'), true);
    window.fetch = (...args) => (calls.push(`fetch ${String(args[0])}`), Promise.reject(new Error('unexpected')));
  });
  const requests: string[] = [];
  page.on('request', (request) => requests.push(`${request.method()} ${new URL(request.url()).pathname}`));
  await visit(page, at('pilot'));
  await ready(page, 'HeroExample');
  await page.locator('.hero-copy').getByRole('link', { name: 'Try the demo' }).click();
  await ready(page, 'Demo');
  for (const name of ['Preview client view', 'Approve version 1', 'Confirm sample approval']) await step(page, name).click();
  expect(await page.evaluate(() => (window as unknown as { calls: string[] }).calls)).toEqual([]);
  // Only this site's own pages, scripts, styles and pictures.
  expect(requests.filter((request) => !/^GET \/(?:$|demo$|assets\/|ThreadBuz\.svg$)/.test(request))).toEqual([]);
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test('counts one visit, one deliberate click and one run, with nothing personal in them', async ({ page }) => {
  const { list, cell } = await viewer(page);
  await expect(cell('Demo completion')).toHaveText('No starts yet');
  await visit(page, at('local', '/compare/slack?utm_source=newsletter&email=someone@example.com'));
  await ready(page, 'Header');
  // Both clicks reach this page. In real life the second one can land on the page that follows.
  await page.getByRole('link', { name: 'Try the review flow' }).evaluate((link: HTMLElement) => {
    for (const detail of [1, 2]) link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  });
  await expect(page).toHaveURL(at('local', '/demo'));
  await ready(page, 'Demo');
  await step(page, 'Preview client view').dblclick();
  // The second click of the pair landed on the next step or on nothing. Either way there is one start.
  await expect(step(page, 'Back to the review').or(step(page, 'Request changes'))).toBeVisible();
  if (await step(page, 'Back to the review').isVisible()) await step(page, 'Back to the review').click();
  await step(page, 'Request changes').click();
  await page.getByLabel('Feedback for the team').fill('secret feedback');
  await step(page, 'Send sample feedback').click();
  await page.getByLabel('Caption for version 2').fill('secret caption');
  await step(page, 'Preview version 2').click();
  await step(page, 'Back to edit').click();
  await step(page, 'Preview version 2').click();
  await step(page, 'Approve version 2').click();
  await step(page, 'Confirm sample approval').dblclick();
  await expect.poll(list).toEqual([
    { name: 'marketing_view', route: 'slack' },
    { name: 'cta_click', route: 'slack', placement: 'comparison', destination: 'demo' },
    { name: 'marketing_view', route: 'demo' },
    { name: 'demo_start', source: 'comparison' },
    { name: 'demo_revision', source: 'comparison' },
    { name: 'demo_complete', branch: 'revised' },
  ]);
  await expect(cell('Demo completion')).toHaveText('100%');
  // Starting over is a new run.
  await step(page, 'Start over').first().click();
  await step(page, 'Preview client view').click();
  await expect(cell('Demo starts')).toHaveText('2');
  await expect(cell('Demo completion')).toHaveText('50%');
  expect(JSON.stringify(await list())).not.toMatch(/secret|utm|newsletter|@|http|\//);
});

test('looking at an example is not a finished review, and a tool counts its answer', async ({ page }) => {
  const { list, cell } = await viewer(page);
  await visit(page, at('local'));
  await ready(page, 'Walkthrough');
  await page.getByRole('tab', { name: /Check the decision/ }).click();
  await visit(page, at('local', '/pricing'));
  await ready(page, 'PlanFit');
  await page.getByRole('button', { name: 'Find a plan' }).click();
  for (const [label, value] of [['Staff', '16'], ['Active projects', '20'], ['Review invitations a month', '400']]) await page.getByLabel(label!, { exact: true }).fill(value!);
  await page.getByRole('button', { name: 'Find a plan' }).click();
  await visit(page, at('local', '/resources/approval-checklist'));
  await ready(page, 'Checklist');
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await page.getByRole('checkbox').first().uncheck();
  await page.getByRole('checkbox').first().check();
  await expect.poll(list).toEqual([
    { name: 'marketing_view', route: 'home' }, { name: 'marketing_view', route: 'pricing' }, { name: 'plan_estimate', result: 'none' },
    { name: 'marketing_view', route: 'approval_checklist' }, { name: 'checklist_complete', checklist: 'client_approval' },
  ]);
  await expect(cell('Completed after a change')).toHaveText('0');
});

test('the site works when counting fails', async ({ page }) => {
  await page.addInitScript(() => {
    BroadcastChannel.prototype.postMessage = () => {
      throw new Error('blocked');
    };
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await visit(page, at('local', '/demo'));
  await ready(page, 'Demo');
  for (const name of ['Preview client view', 'Approve version 1', 'Confirm sample approval']) await step(page, name).click();
  await expect(page.getByText('Version 1 approved')).toBeVisible();
  await page.locator('.record').getByRole('link', { name: 'Compare plans' }).click();
  await expect(page).toHaveURL(at('local', '/pricing'));
  expect(errors).toEqual([]);
});

test('a page has no way to claim a real outcome', async ({ page }) => {
  await visit(page, at('local'));
  for (const name of ['first_client_decision', 'workspace_created']) {
    const response = await page.request.post(at('local', '/api/v1/events'), { data: { name } });
    expect(response.status()).toBe(404);
  }
});
