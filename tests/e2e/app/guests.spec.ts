/** People from another company, in the channels chosen for them. */
import { expect, test } from '@playwright/test';
import { fits, mailed, query, sit, studio } from './support.ts';

const shot = process.env.SHOTS;
test('a guest sees the chosen channel, and nothing after the goodbye', async ({ browser }) => {
  const [maya, ann] = [await sit(browser, 'Maya'), await sit(browser, 'Ann')];
  const place = await studio(maya, 'Northlight');
  await maya.api('POST', `/workspaces/${place.id}/rooms`, { kind: 'private', name: 'acme-launch' });
  await maya.api('POST', `/workspaces/${place.id}/rooms`, { kind: 'public', name: 'margins' });
  const { page } = maya;
  await page.goto(place.at('/settings/members'));
  await page.getByRole('button', { name: 'Invite people' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Guests from another company').click();
  await dialog.getByLabel('Email addresses').fill(ann.who.email);
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(dialog.getByText('Enter the name of their company.')).toBeVisible();
  await dialog.getByLabel('Their company').fill('Acme');
  await expect(dialog.getByText('Choose at least one channel.')).toBeVisible();
  await dialog.getByRole('checkbox', { name: /acme-launch/ }).check();
  await fits(page, 'Inviting guests');
  if (shot) await page.screenshot({ path: `${shot}/invite.png` });
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(dialog.getByText('Invitations sent')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Guest from Acme')).toBeVisible();

  await ann.page.goto(`/join#${await mailed(ann.who.email, /invited you/)}`);
  await expect(ann.page.getByText('You’ll join as a guest from Acme. You take part in #acme-launch and see nothing else.')).toBeVisible();
  await fits(ann.page, 'Joining as a guest');
  await ann.page.getByRole('button', { name: 'Join workspace' }).click();
  await expect(ann.page.getByRole('heading', { name: 'acme-launch', level: 1 })).toBeVisible();
  const nav = ann.page.getByRole('navigation', { name: 'Channels and direct messages' });
  for (const name of ['margins', 'general', 'Add channels', 'All reviews', 'New channel']) await expect(nav.getByRole('button', { name })).toHaveCount(0);
  await expect(ann.page.getByRole('tab', { name: 'Reviews' })).toHaveCount(0);
  const box = ann.page.getByRole('textbox', { name: 'Message #acme-launch' });
  await box.fill('Good morning from Acme');
  await box.press('Enter');
  await fits(ann.page, 'A guest at work');

  await nav.page().bringToFront();
  await page.getByRole('navigation', { name: 'Channels and direct messages' }).getByRole('button', { name: /acme-launch/ }).click();
  await expect(page.getByText('With Acme')).toBeVisible();
  const line = page.getByRole('article', { name: /^Ann/ });
  await expect(line.getByText('Acme', { exact: true })).toBeVisible();
  await fits(page, 'A channel with a guest');
  if (shot) await page.screenshot({ path: `${shot}/channel.png` });

  await page.goto(place.at('/settings/members'));
  await page.getByRole('button', { name: 'Actions for Ann' }).click();
  await page.getByRole('menuitem', { name: 'Change the last day…' }).click();
  await dialog.getByLabel('Last day').fill('2099-05-01');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Until May 1, 2099')).toBeVisible();
  await fits(page, 'Guests');
  if (shot) await page.screenshot({ path: `${shot}/members.png` });
  await page.getByRole('button', { name: 'Disconnect Acme' }).click();
  await dialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Guests' })).toHaveCount(0);
  // Without a click, the open page of the guest is empty.
  await expect(ann.page.getByText('Good morning from Acme')).toHaveCount(0);
  expect((await query<{ status: string }>(`SELECT status FROM memberships WHERE guest_of = 'Acme' AND workspace_id = $1`, [place.id]))[0]!.status).toBe('removed');
});
