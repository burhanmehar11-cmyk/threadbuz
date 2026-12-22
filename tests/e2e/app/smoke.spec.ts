import { expect, test } from '@playwright/test';

test('the built client starts under the strict content policy', async ({ page }) => {
  const problems: string[] = [];
  // A visitor without a session is answered with 401, which browsers always print.
  page.on('console', (message) => message.type() === 'error' && !message.text().includes('status of 401') && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(error.message));
  const home = await page.goto('/');
  expect(home?.headers()['content-security-policy']).toContain("default-src 'none'");
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your team’s conversations and approvals, together.');
  await page.getByRole('banner').getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/signin');
  await expect(page.getByRole('heading', { name: 'Sign in to ThreadBuz' })).toBeVisible();
  const application = await page.goto('/open');
  expect(application?.headers()).toMatchObject({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'content-security-policy': home!.headers()['content-security-policy']! });
  await expect(page).toHaveURL('/signin');
  expect(problems).toEqual([]);
});
test('fixture pages are not part of the build', async ({ request }) => {
  expect((await request.get('/preview.html')).status()).toBe(404);
});
