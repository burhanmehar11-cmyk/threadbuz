import { expect, test } from '@playwright/test';
import { sit, studio } from './support.ts';

test('a short answer is asked for, and every sentence leads to its message', async ({ browser }) => {
  const owner = await sit(browser, 'Burhan');
  const place = await studio(owner, 'Answers');
  const { page } = owner;
  await page.goto(place.at('/'));
  await owner.say('Good morning! The **launch** moved to Friday at 10:30. Who brings cake?');
  await page.goto(place.at('/search?q=launch'));
  await expect(page.getByRole('list', { name: 'Messages found' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Give me the short answer' })).toHaveCount(0);
  await page.goto(place.at('/settings/general'));
  await page.getByRole('button', { name: 'Turn them on' }).click();
  await expect(page.getByText(/0 answers/)).toBeVisible();
  await page.goto(place.at('/search?q=launch'));
  await page.getByRole('button', { name: 'Give me the short answer' }).click();
  const answer = page.getByRole('region', { name: 'Short answer' });
  await expect(answer.getByRole('listitem')).toHaveText(/^The launch moved to Friday at 10:30\. Open the message$/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/answer.png` });
  await answer.getByRole('button', { name: 'Open the message' }).click();
  await expect(owner.timeline.getByRole('article').filter({ hasText: 'launch' })).toBeVisible();
});
