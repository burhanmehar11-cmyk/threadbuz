/** Arriving from another chat, closing an account, and installing the application. */
import { expect, test } from '@playwright/test';
import { zip } from '../../../apps/server/src/lib/zip.ts';
import { admit, fits, PASSWORD, person, query, sit, studio } from './support.ts';

async function slackExport(files: Record<string, unknown>): Promise<Buffer> {
  const entries = async function* () {
    for (const [name, value] of Object.entries(files)) yield { name, content: Buffer.from(await Promise.resolve(JSON.stringify(value))) };
  };
  const parts: Buffer[] = [];
  for await (const part of zip(entries())) parts.push(part);
  return Buffer.concat(parts);
}

test('an owner looks into a Slack export, brings one channel, and takes it back', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya, 'Movers');
  const { page } = maya;
  const file = { name: 'export.zip', mimeType: 'application/zip', buffer: await slackExport({
    'channels.json': [{ id: 'C1', name: 'brand', members: ['U1'] }, { id: 'C2', name: 'random', members: [] }], 'dms.json': [{ id: 'D1' }],
    'users.json': [{ id: 'U1', name: 'priya', profile: { real_name: 'Priya Shah' } }],
    'brand/2023-11-14.json': [{ ts: '1700000001.000100', user: 'U1', text: 'The <https://a.example|moodboard> is up' }, { ts: '1700000002.000100', user: 'U1', subtype: 'channel_join', text: 'x' }],
    'random/2023-11-14.json': [{ ts: '1700000001.000100', user: 'U1', text: 'Cake!' }],
  }) };
  await page.goto(place.at('/settings/data'));
  const panel = page.getByRole('region', { name: 'Bring conversations from Slack' });
  await panel.locator('input[type=file]').setInputFiles({ ...file, buffer: Buffer.from('nothing') });
  await expect(panel.getByText(/isn’t a complete ZIP file/)).toBeVisible();
  await panel.locator('input[type=file]').setInputFiles(file);
  await expect(panel.getByText('#brand 1 message')).toBeVisible();
  await expect(panel.getByText(/1 line without words.*1 private conversation in the file stays out/)).toBeVisible();
  await panel.getByLabel(/^#random/).uncheck();
  const go = panel.getByRole('button', { name: 'Import 1 message' });
  await expect(go).toBeDisabled();
  await panel.getByLabel(/I may bring/).check();
  await fits(page, 'Import');
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/import.png` });
  await go.click();
  await expect(page.getByText('1 message imported.')).toBeVisible();

  await page.getByRole('button', { name: 'brand', exact: true }).click();
  const message = page.getByRole('article', { name: /^Priya Shah/ });
  await expect(message).toContainText('The moodboard (https://a.example) is up');
  await expect(message.getByText('Imported')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/imported.png` });

  await page.goto(place.at('/settings/data'));
  await panel.getByRole('button', { name: 'Take back' }).click();
  await expect(panel.getByText(/^Taken back, 1 message/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'brand', exact: true })).toHaveCount(0);
});

test('somebody closes their account', async ({ browser }) => {
  const who = await person('Leaver');
  const seat = await sit(browser, who);
  await seat.must('POST', '/workspaces', { name: 'Only mine', displayName: 'Leaver' });
  const other = await sit(browser, 'Other');
  const place = await studio(other, 'Shared');
  await admit(other, place, seat);
  const { page } = seat;
  await page.goto(place.at('/settings/security'));
  const panel = page.getByRole('region', { name: 'Close your account' });
  await panel.getByRole('button', { name: 'Close account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Your password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Close my account' }).click();
  await expect(dialog.getByRole('alert')).toContainText(/owner/);
  await query(`UPDATE workspaces SET status = 'deleting' WHERE name = 'Only mine'`);
  await dialog.getByRole('button', { name: 'Close my account' }).click();
  await expect(page).toHaveURL('/signin');
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
});

test('can be installed, and is found working in its own window', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const { page } = maya;
  await studio(maya, 'Window');
  await page.goto('/open');
  await expect(page.getByRole('textbox').first()).toBeVisible();
  const manifest = await page.evaluate(async () => (await fetch(document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href)).json() as Promise<{ icons: { src: string }[]; start_url: string }>);
  expect(manifest.start_url).toBe('/open');
  for (const { src } of manifest.icons) expect((await page.request.get(src)).headers()['content-type']).toBe('image/png');
  const cdp = await maya.context.newCDPSession(page);
  expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.filter(({ errorId }) => errorId !== 'in-incognito')).toEqual([]);
});
