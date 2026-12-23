/** The border between the public pages and the private application, with real accounts. */
import { expect, test, type Page } from '@playwright/test';
import { admit, ORIGIN, sit, studio } from './support.ts';

const actions = (page: Page) => page.getByRole('banner').locator('.bar-actions').getByRole('link');
const ORDINARY = ['Sign in', 'Try the demo'];

test('a member finds the way back to the conversation they left', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya, 'Confidential Client Studio');
  const { roomId } = await maya.must<{ roomId: string }>('POST', `/workspaces/${place.id}/rooms`, { kind: 'public', name: 'sola-launch', memberIds: [] });
  await maya.page.goto(place.at(`/c/${roomId}`));
  await expect(maya.composer).toBeVisible();

  const asked: string[] = [];
  maya.page.on('request', (request) => new URL(request.url()).pathname.startsWith('/api') && asked.push(new URL(request.url()).pathname));
  await maya.page.goto('/');
  await expect(actions(maya.page)).toHaveText(['Open workspace']);
  expect(asked).toEqual(['/api/v1/session']);
  // Neither the page nor the answer behind the button says whose it is.
  expect(await maya.page.content()).not.toMatch(new RegExp(`Confidential|${place.id}|${maya.who.email}|${maya.who.id}`));
  expect((await maya.api('GET', '/session')).body).toEqual({ signedIn: true, workspace: true });
  await actions(maya.page).click();
  await expect(maya.page).toHaveURL(place.at(`/c/${roomId}`));
  await expect(maya.composer).toBeVisible();

  // The home page is the same file for her and for a stranger.
  const [mine, theirs] = await Promise.all([maya.context.request.get('/'), browser.newContext({ baseURL: ORIGIN }).then((context) => context.request.get('/'))]);
  expect(await mine.text()).toBe(await theirs.text());
});

test('somebody with several workspaces chooses, and then returns to that one', async ({ browser }) => {
  const zoe = await sit(browser, 'Zoe');
  const [, second] = [await studio(zoe, 'Northstar'), await studio(zoe, 'Harbor')];
  await zoe.page.goto('/open');
  await expect(zoe.page.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
  await zoe.page.getByRole('link', { name: 'Harbor' }).click();
  await expect(zoe.composer).toBeVisible();
  await zoe.page.goto('/');
  await zoe.page.locator('.hero-copy').getByRole('link', { name: 'Open workspace' }).click();
  await expect(zoe.page).toHaveURL(new RegExp(`${second.id}/c/`));
});

test('a removed member can’t follow the button that is still on the screen', async ({ browser }) => {
  const [owner, leo] = await Promise.all([sit(browser, 'Owner'), sit(browser, 'Leo')]);
  const place = await studio(owner, 'Studio he leaves');
  await admit(owner, place, leo);
  await leo.page.goto(place.at(`/c/${place.generalId}`));
  await expect(leo.composer).toBeVisible();
  await leo.page.goto('/');
  await expect(actions(leo.page)).toHaveText(['Open workspace']);
  await owner.must('DELETE', `/workspaces/${place.id}/members/${leo.who.id}`);

  await actions(leo.page).click();
  await expect(leo.page).toHaveURL('/start');
  await expect(leo.page.getByRole('heading', { name: 'Create a workspace' })).toBeVisible();
  await expect(leo.page.locator('body')).not.toContainText('Studio he leaves');
  await leo.page.goto(place.at(`/c/${place.generalId}`));
  await expect(leo.page.getByRole('heading', { name: 'This workspace isn’t available' })).toBeVisible();
  await expect(leo.page.locator('body')).not.toContainText('Studio he leaves');
  // The next visit to the home page offers what is left to him.
  const answered = leo.page.waitForResponse('**/api/v1/session');
  await leo.page.goto('/');
  expect(await (await answered).json()).toEqual({ signedIn: true, workspace: false });
  await expect(actions(leo.page)).toHaveText(ORDINARY);
});

test('after signing out, neither the home page nor the back button shows anything', async ({ browser }) => {
  const nora = await sit(browser, 'Nora', { signedIn: false });
  await nora.signIn();
  await expect(nora.page).toHaveURL('/start');
  const place = await studio(nora, 'Harbor');
  await nora.page.goto(place.at(`/c/${place.generalId}`));
  await nora.say('Only for us');
  await expect(nora.timeline).toContainText('Only for us');
  await nora.signOut();
  await nora.page.goBack();
  await expect(nora.page).toHaveURL(/\/sign(?:in|up)$/);
  await expect(nora.page.locator('body')).not.toContainText('Only for us');
  await nora.page.goto(place.at(`/c/${place.generalId}`));
  await expect(nora.page).toHaveURL('/signin');
  await expect(nora.page.locator('body')).not.toContainText(/Only for us|Harbor/);

  // What the sign-in page asks is no business of this test, so it may finish first.
  await expect(nora.page.getByLabel('Email')).toBeVisible();
  await nora.page.waitForLoadState('networkidle');
  const asked: string[] = [];
  nora.page.on('request', (request) => request.url().includes('/api/') && asked.push(request.url()));
  await nora.page.goto('/');
  await expect(actions(nora.page)).toHaveText(ORDINARY);
  await nora.page.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
  expect((await nora.api('GET', `/workspaces/${place.id}/bootstrap`)).status).toBe(401);
});

test('the demo leaves no trace among real decisions and messages', async ({ browser }) => {
  const ayaan = await sit(browser, 'Ayaan');
  const place = await studio(ayaan, 'Studio');
  const before = await ayaan.must<{ rooms: unknown[] }>('GET', `/workspaces/${place.id}/bootstrap`);
  await ayaan.page.goto('/demo');
  await expect(ayaan.page.locator('[data-island="Demo"]')).toHaveAttribute('data-ready', 'true');
  const sent: string[] = [];
  ayaan.page.on('request', (request) => request.method() !== 'GET' && sent.push(request.url()));
  for (const name of ['Preview client view', 'Approve version 1', 'Confirm sample approval']) await ayaan.page.getByRole('button', { name, exact: true }).click();
  await expect(ayaan.page.getByText('Version 1 approved')).toBeVisible();
  expect(sent).toEqual([]);
  expect((await ayaan.must<{ rooms: unknown[] }>('GET', `/workspaces/${place.id}/bootstrap`)).rooms).toEqual(before.rooms);
});
