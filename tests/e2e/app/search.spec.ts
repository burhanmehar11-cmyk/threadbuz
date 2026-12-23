import { expect, test } from '@playwright/test';
import { admit, fits, sit, studio } from './support.ts';

test('finds a message by its words, narrows the search and jumps to it', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya);
  await admit(maya, place, zoe);
  const say = (roomId: string, body: string, more: object = {}) => maya.must<{ messageId: string }>('POST', `/workspaces/${place.id}/rooms/${roomId}/messages`, { clientMessageId: crypto.randomUUID(), body, ...more });
  const channel = async (kind: string, name: string) => (await maya.must<{ roomId: string }>('POST', `/workspaces/${place.id}/rooms`, { kind, name, memberIds: [] })).roomId;
  const [labels, budget] = [await channel('public', 'labels'), await channel('private', 'budget')];
  const { messageId } = await say(place.generalId, 'The **label** proof is due on Friday');
  for (let n = 1; n <= 12; n++) await say(place.generalId, `Filler ${n}${'\nand more'.repeat(6)}`);
  await say(place.generalId, 'I can check it at noon', { rootId: messageId });
  await say(labels, 'Labels arrive Friday too');
  await say(budget, 'Friday label budget: 40k');

  const { page } = zoe;
  await page.goto(place.at(`/c/${place.generalId}`));
  await expect(zoe.composer).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('friday label');
  await expect(page.getByRole('option', { selected: true })).toHaveText('Search messages for “friday label”');
  await page.keyboard.press('Enter');
  const results = page.getByRole('list', { name: 'Messages found' });
  // Newest first. The private channel isn't hers, and nothing says that there would be more.
  await expect(results.getByRole('listitem')).toHaveCount(2);
  await expect(results.getByRole('listitem').first()).toContainText('Labels arrive Friday too');
  await expect(results.locator('mark')).toHaveText(['Labels', 'Friday', 'label', 'Friday']);
  await expect(page.locator('body')).not.toContainText('40k');
  await fits(page, 'Search');
  await page.getByLabel('Conversation', { exact: true }).selectOption({ label: '#general' });
  await expect(results.getByRole('listitem')).toHaveCount(1);
  await page.getByLabel('Person', { exact: true }).selectOption({ label: 'Zoe' });
  await expect(page.getByText('Nothing found')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await results.getByRole('button', { name: /proof is due/ }).click();
  await expect(zoe.timeline.locator('.message').filter({ hasText: 'proof is due' })).toBeInViewport();
  // Going back finds the search again.
  await page.goBack();
  await expect(page.getByRole('searchbox', { name: 'Words to look for' })).toHaveValue('friday label');
  await page.getByRole('searchbox', { name: 'Words to look for' }).fill('noon');
  await results.getByRole('button', { name: /check it at noon/ }).click();
  await expect(page.getByRole('complementary').getByText('I can check it at noon')).toBeVisible();
  await page.getByRole('button', { name: 'Search this conversation' }).click();
  await expect(page.getByLabel('Conversation', { exact: true })).toHaveValue(place.generalId);
  await page.getByRole('group', { name: 'Look in' }).getByRole('button', { name: 'Files' }).click();
  await page.getByRole('searchbox', { name: 'Words to look for' }).fill('hero');
  await expect(page.getByText('No file has that name')).toBeVisible();
});
