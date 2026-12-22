import { expect, test } from '@playwright/test';

test('the built client starts under the strict content policy', async ({ page }) => {
  const problems: string[] = [];
  // A visitor without a session is answered with 401, which browsers always print.
  page.on('console', (message) => message.type() === 'error' && !message.text().includes('status of 401') && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(error.message));
  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain("default-src 'none'");
  await expect(page.getByRole('heading', { name: 'Sign in to ThreadBuz' })).toBeVisible();
  await expect(page).toHaveURL(/\/signin$/);
  expect(problems).toEqual([]);
});
test('fixture pages are not part of the build', async ({ request }) => {
  expect((await request.get('/preview.html')).status()).toBe(404);
});
