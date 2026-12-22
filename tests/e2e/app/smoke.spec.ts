import { expect, test } from '@playwright/test';

test('the built client starts under the strict content policy', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(error.message));
  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain("default-src 'none'");
  await expect(page.getByText('ThreadBuz', { exact: true }).first()).toBeVisible();
  expect(problems).toEqual([]);
});
test('fixture pages are not part of the build', async ({ request }) => {
  expect((await request.get('/preview.html')).status()).toBe(404);
});
