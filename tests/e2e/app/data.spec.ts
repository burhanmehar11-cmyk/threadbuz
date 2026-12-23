/** What a workspace needs before real clients come: a second step at sign-in, a way out with the data, and an end. */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { totp } from '../../../packages/testkit/src/totp.ts';
import { admit, fits, ORIGIN, PASSWORD, person, sit, studio } from './support.ts';

test('asks for a code from the phone after the password, and lets a recovery code replace it once', async ({ browser }) => {
  const ana = await sit(browser, await person('Ana'));
  const place = await studio(ana);
  const { page } = ana;
  await page.goto(place.at('/settings/security'));
  await page.getByRole('button', { name: 'Turn on' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Your password').fill('something else');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByText('That isn’t your password.')).toBeVisible();
  await dialog.getByLabel('Your password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByRole('img', { name: /Code to scan/ }).locator('path')).toHaveAttribute('d', /^M/);
  await fits(page, 'Two-step setup');
  await dialog.getByText('I can’t scan it').click();
  const secret = (await dialog.locator('.manual code').innerText()).replace(/\s/g, '');
  await dialog.getByLabel('Code from the app').fill(totp(secret));
  await dialog.getByRole('button', { name: 'Turn it on' }).click();
  await expect(dialog.getByRole('heading', { name: 'Your recovery codes' })).toBeVisible();
  const code = await dialog.locator('.codes code').first().innerText();
  await dialog.getByRole('button', { name: 'I’ve kept them' }).click();
  await expect(page.getByRole('region', { name: 'Two-step sign-in' })).toContainText('On');

  // On another device.
  const phone = await sit(browser, ana.who, { signedIn: false });
  const enter = async () => {
    await phone.page.goto(`${ORIGIN}/signin`);
    await phone.page.getByLabel('Email').fill(ana.who.email);
    await phone.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await phone.page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(phone.page.getByRole('heading', { name: 'One more step' })).toBeVisible();
  };
  await enter();
  await fits(phone.page, 'Second step');
  await phone.page.getByLabel('Code').fill('000 000');
  await phone.page.getByRole('button', { name: 'Sign in' }).click();
  await expect(phone.page.getByRole('alert')).toContainText('isn’t valid');
  await phone.page.getByRole('button', { name: 'I don’t have my phone' }).click();
  await phone.page.getByLabel('Recovery code').fill(code);
  await phone.page.getByRole('button', { name: 'Sign in' }).click();
  await expect(phone.page.getByRole('heading', { name: 'general', exact: true })).toBeVisible();
});

test('shows what is used, hands the data over, and closes the workspace for everybody', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya, 'Short-lived');
  await admit(maya, place, zoe);
  await maya.must('POST', `/workspaces/${place.id}/rooms/${place.generalId}/messages`, { clientMessageId: crypto.randomUUID(), body: 'Worth keeping' });
  await zoe.page.goto(place.at(`/c/${place.generalId}`));
  await expect(zoe.page.getByText('Worth keeping')).toBeVisible();

  const { page } = maya;
  await page.goto(place.at('/settings/data'));
  await expect(page.getByRole('region', { name: 'What you use' })).toContainText('1 message');
  await expect(page.getByRole('region', { name: 'What was done' })).toContainText('Zoe joined');
  await fits(page, 'Usage and data');
  const exporting = page.getByRole('region', { name: 'Take your data with you' });
  await exporting.getByLabel('Your password').fill(PASSWORD);
  const [download] = await Promise.all([page.waitForEvent('download'), exporting.getByRole('button', { name: 'Download' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^threadbuz-.*\.zip$/);
  const file = await readFile(await download.path());
  expect(file.subarray(0, 2).toString()).toBe('PK');
  expect(file.includes('conversations/general-')).toBe(true);

  await page.getByRole('button', { name: 'Delete workspace' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Type/).fill('Short');
  await dialog.getByLabel('Your password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Delete for everyone' }).click();
  await expect(dialog.getByText('Type the name exactly as it is.')).toBeVisible();
  await dialog.getByLabel(/^Type/).fill('Short-lived');
  await dialog.getByRole('button', { name: 'Delete for everyone' }).click();
  await expect(page.getByText(/^Short-lived is closed\. Everything in it is deleted for good on/)).toBeVisible();
  // Whoever has it open loses it without a reload.
  await expect(zoe.page.getByText('Worth keeping')).toHaveCount(0);
  for (const seat of [maya, zoe]) await expect(seat.page.getByRole('heading', { name: 'This workspace isn’t available' })).toBeVisible();
});
