/** Notes, tasks and links that several people work on. */
import { expect, test } from '@playwright/test';
import { admit, fits, sit, studio } from './support.ts';

const shot = process.env.SHOTS;
test('two people write one note, and nothing gets lost', async ({ browser }) => {
  const [maya, leo] = [await sit(browser, 'Maya'), await sit(browser, 'Leo')];
  const place = await studio(maya, 'Notes');
  await admit(maya, place, leo);
  const { page } = maya;
  await page.goto(place.at(''));
  await page.getByRole('tab', { name: 'Notes' }).click();
  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Launch plan');
  const text = page.getByRole('textbox', { name: 'Note' });
  await text.fill('**Goals**\n- calm launch\n- no surprises\n\nWe start on Monday.');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await leo.page.goto(page.url());
  await expect(leo.page.getByRole('heading', { name: 'Launch plan' })).toBeVisible();
  await expect(leo.page.getByRole('article').locator('li')).toHaveCount(2);
  await leo.page.getByRole('button', { name: 'Edit' }).click();
  const his = leo.page.getByRole('textbox', { name: 'Note' });
  await his.fill('**Goals**\n- calm launch\n- happy clients\n\nWe start on Monday.');
  // While both write, each sees what the other one saved.
  await expect(text).toHaveValue(/happy clients/);
  await text.fill((await text.inputValue()).replace('calm launch', 'very calm launch'));
  await expect(his).toHaveValue('**Goals**\n- very calm launch\n- happy clients\n\nWe start on Monday.');
  await fits(page, 'Writing a note');
  if (shot) await page.screenshot({ path: `${shot}/note.png` });

  // The same line at the same time: somebody has to choose.
  await leo.context.setOffline(true);
  await his.fill('**Goals**\n- very calm launch\n- happy clients\n\nWe start on Tuesday.');
  await text.fill('**Goals**\n- very calm launch\n- happy clients\n\nWe start on Friday.');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await leo.context.setOffline(false);
  await expect(leo.page.getByText('Maya changed the same lines.')).toBeVisible({ timeout: 15_000 });
  await fits(leo.page, 'Two versions');
  if (shot) await leo.page.screenshot({ path: `${shot}/conflict.png` });
  await leo.page.getByRole('button', { name: 'Keep theirs' }).click();
  await expect(his).toHaveValue(/We start on Friday\.$/);
  await leo.page.getByRole('button', { name: 'Done' }).click();
  await leo.page.getByRole('button', { name: 'Earlier versions' }).click();
  await expect(leo.page.getByRole('dialog').getByRole('listitem').first()).toContainText('now');
  await leo.page.keyboard.press('Escape');
  await expect(leo.page.getByRole('button', { name: 'Delete this note' })).toHaveCount(0);
});

test('a message becomes a task that somebody finishes', async ({ browser }) => {
  const [maya, leo] = [await sit(browser, 'Maya'), await sit(browser, 'Leo')];
  const place = await studio(maya, 'Tasks');
  await admit(maya, place, leo);
  const { page } = maya;
  await page.goto(place.at(''));
  const box = page.getByRole('textbox', { name: 'Message #general' });
  await box.fill('Send the brochure to print');
  await box.press('Enter');
  const message = page.getByRole('article', { name: /^Maya/ }).last();
  await message.hover();
  await message.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Make a task…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('What is to be done?')).toHaveValue('Send the brochure to print');
  await dialog.getByLabel('Who?').selectOption({ label: 'Leo' });
  await dialog.getByLabel('Until when?').fill('2026-01-15');
  await dialog.getByLabel('List', { exact: true }).fill('Print');
  await fits(page, 'New task');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await page.getByRole('textbox', { name: 'New task' }).fill('Book the room');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Print' }).getByText('Send the brochure to print')).toBeVisible();
  await expect(page.getByText('Book the room')).toBeVisible();
  await fits(page, 'Tasks');
  if (shot) await page.screenshot({ path: `${shot}/tasks.png` });

  await leo.page.goto(place.at('/tasks'));
  const overdue = leo.page.getByRole('region', { name: 'Overdue' });
  await overdue.getByRole('button', { name: 'Show the message' }).click();
  await expect(leo.page.locator('[data-message]').getByText('Send the brochure to print')).toBeVisible();
  await leo.page.goto(place.at('/tasks'));
  await overdue.getByRole('checkbox', { name: 'Done: Send the brochure to print' }).check();
  await expect(leo.page.getByText('Nothing to do')).toBeVisible();
  await page.getByRole('button', { name: /what is done \(1\)/ }).click();
  await expect(page.getByRole('region', { name: 'Done' }).getByText('Send the brochure to print')).toBeVisible();

  // A link for everyone, and everything found again.
  await page.getByRole('button', { name: 'Conversation options' }).click();
  await page.getByRole('menuitem', { name: 'Links at the top…' }).click();
  await dialog.getByLabel('Name').fill('Price list');
  await dialog.getByLabel('Address').fill('nothing');
  await dialog.getByRole('button', { name: 'Add link' }).click();
  await expect(dialog.getByText('Use an address that begins with https://.')).toBeVisible();
  await dialog.getByLabel('Address').fill('https://example.com/prices');
  await dialog.getByRole('button', { name: 'Add link' }).click();
  await leo.page.goto(place.at(''));
  await expect(leo.page.getByRole('link', { name: 'Price list' })).toHaveAttribute('rel', 'noopener noreferrer nofollow');
  await leo.page.goto(place.at('/search?type=notes&q=brochure'));
  await expect(leo.page.getByRole('region', { name: 'Tasks found' }).getByText('Send the brochure to print')).toBeVisible();
});
