/** Small conveniences of a working day that the public pages promise. */
import { expect, test } from '@playwright/test';
import { admit, sit, studio, type Seat, type Studio } from './support.ts';

const heading = (seat: Seat) => seat.page.getByRole('heading', { level: 1 });
async function enter(seat: Seat, place: Studio): Promise<void> {
  await seat.page.goto(place.at(`/c/${place.generalId}`));
  await expect(seat.composer).toBeVisible();
}
const channel = (seat: Seat, place: Studio, name: string) => seat.must<{ roomId: string }>('POST', `/workspaces/${place.id}/rooms`, { kind: 'public', name, memberIds: [] });

test('jumps to a channel or a person from the keyboard', async ({ browser }) => {
  const [maya, ayaan] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Ayaan')]);
  const place = await studio(maya);
  await admit(maya, place, ayaan);
  for (const name of ['design', 'halden-labels']) await channel(maya, place, name);
  await enter(maya, place);
  const goTo = maya.page.getByRole('combobox', { name: 'Go to a conversation or person' });
  const jump = async (text: string, chosen: string) => {
    await maya.page.keyboard.press('ControlOrMeta+k');
    await expect(goTo).toBeFocused();
    await maya.page.keyboard.type(text);
    await expect(maya.page.getByRole('option', { selected: true })).toContainText(chosen);
    await maya.page.keyboard.press('Enter');
    await expect(goTo).toBeHidden();
    await expect(heading(maya)).toHaveText(chosen);
  };
  await jump('lab', 'halden-labels');
  await jump('desi', 'design');
  // They have never written to each other. The conversation starts here.
  await jump('aya', 'Ayaan');
  await maya.say('Do you have a minute?');
  await expect(maya.timeline).toContainText('Do you have a minute?');
});

test('keeps an unfinished message in its own conversation', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya);
  await channel(maya, place, 'design');
  await enter(maya, place);
  const go = async (name: string) => {
    await maya.page.getByRole('navigation', { name: 'Channels and direct messages' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect(heading(maya)).toHaveText(name);
  };
  await maya.composer.fill('The campaign starts on');
  await go('design');
  await expect(maya.composer).toHaveValue('');
  await maya.composer.fill('Could the can be');
  await go('general');
  await expect(maya.composer).toHaveValue('The campaign starts on');
  await maya.page.reload();
  await expect(maya.composer).toHaveValue('The campaign starts on');
  await maya.composer.press('Enter');
  await expect(maya.timeline).toContainText('The campaign starts on');
  // What was sent is no draft any more. The other one still is.
  await maya.page.reload();
  await expect(maya.composer).toHaveValue('');
  await go('design');
  await expect(maya.composer).toHaveValue('Could the can be');
});

test('follows the look of the device, and packs messages closer when asked', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya);
  await enter(maya, place);
  await maya.say('Good morning.');
  const message = maya.timeline.locator('article', { hasText: 'Good morning.' });
  await expect(message).toBeVisible();
  const [page, look] = [maya.page, maya.page.locator('html')];
  const space = () => message.evaluate((node) => parseFloat(getComputedStyle(node).paddingBlockStart));
  const comfortable = await space();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(look).not.toHaveClass(/dark/);
  await page.getByRole('button', { name: /Profile and status$/ }).click();
  await page.getByRole('menuitem', { name: 'Preferences' }).click();
  const dialog = page.getByRole('dialog', { name: 'Preferences' });
  await dialog.getByRole('radio', { name: 'Same as this device' }).check();
  await expect(look).toHaveClass(/dark/);
  await dialog.getByRole('checkbox', { name: 'Compact spacing' }).check();
  await page.keyboard.press('Escape');
  expect(await space()).toBeLessThan(comfortable);
  // Both stay, and the look keeps changing with the device.
  await page.reload();
  await expect(message).toBeVisible();
  await expect(look).toHaveClass(/dark/);
  expect(await space()).toBeLessThan(comfortable);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(look).not.toHaveClass(/dark/);
});
