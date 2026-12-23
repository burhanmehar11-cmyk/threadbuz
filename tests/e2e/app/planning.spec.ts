/** Groups, folders, planning and drafts, as several people see them. */
import { expect, test } from '@playwright/test';
import { admit, fits, query, sit, studio } from './support.ts';

const shot = process.env.SHOTS;
test('three people talk in a group, plan a message and share one', async ({ browser }) => {
  const [maya, leo, zoe] = [await sit(browser, 'Maya'), await sit(browser, 'Leo'), await sit(browser, 'Zoe')];
  const place = await studio(maya, 'Planning');
  await admit(maya, place, leo, zoe);
  const { page } = maya;
  await page.goto(place.at(''));
  await page.getByRole('button', { name: 'New message', exact: true }).first().click();
  await page.getByRole('button', { name: 'Write to several people' }).click();
  for (const name of ['Leo', 'Zoe']) await page.getByRole('option', { name: new RegExp(`^.*${name}`) }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Leo, Zoe' }).first()).toBeVisible();
  const box = page.getByRole('textbox', { name: 'Message Leo, Zoe' });
  await box.fill('Meet at ten?');
  await box.press('Enter');
  await zoe.page.goto(place.at('/unread'));
  await expect(zoe.page.getByRole('region', { name: 'Leo, Maya' }).getByText('Meet at ten?')).toBeVisible();
  await fits(zoe.page, 'Unread');
  if (shot) await zoe.page.screenshot({ path: `${shot}/unread.png` });
  await zoe.page.getByRole('button', { name: 'Mark as read' }).click();
  await expect(zoe.page.getByText('You’re up to date')).toBeVisible();

  // A message for tomorrow, whose time then comes.
  await box.fill('Slides are ready');
  await page.getByRole('button', { name: 'Send later' }).click();
  await fits(page, 'Send later');
  if (shot) await page.screenshot({ path: `${shot}/later.png` });
  await page.getByRole('button', { name: 'Tomorrow at 9:00' }).click();
  await expect(box).toHaveValue('');
  await page.goto(place.at('/drafts'));
  const planned = page.getByRole('region', { name: 'To be sent later' });
  await expect(planned.getByText('Slides are ready')).toBeVisible();
  await expect(planned.getByText(/^Goes out .*9:00/)).toBeVisible();
  if (shot) await page.screenshot({ path: `${shot}/planned.png` });
  const [item] = await query<{ id: string }>(`UPDATE scheduled SET run_at = now() WHERE workspace_id = $1 RETURNING id`, [place.id]);
  await query(`UPDATE outbox_jobs SET run_at = now() WHERE data->>'id' = $1`, [item!.id]);
  await query(`SELECT pg_notify('tb_job', '')`);
  await expect(planned).toHaveCount(0);
  await leo.page.goto(place.at('/unread'));
  await expect(leo.page.getByText('Slides are ready')).toBeVisible();

  // Shared into a channel: somebody outside the conversation sees no words of it.
  const kim = await sit(browser, 'Kim');
  await admit(maya, place, kim);
  await page.getByRole('button', { name: /^Leo, Zoe/ }).click();
  await page.getByRole('article', { name: /^Maya/ }).filter({ hasText: 'Meet at ten?' }).hover();
  await page.getByRole('article', { name: /^Maya/ }).filter({ hasText: 'Meet at ten?' }).getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Share message…' }).click();
  await page.getByLabel('Share in').selectOption({ label: '#general' });
  await page.getByLabel('Add a note (optional)').fill('As agreed');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open the linked message' })).toContainText('Meet at ten?');
  if (shot) await page.screenshot({ path: `${shot}/shared.png` });
  await kim.page.goto(place.at(''));
  await expect(kim.page.getByText('You can’t see the linked message.')).toBeVisible();
  await expect(kim.page.getByText('Meet at ten?')).toHaveCount(0);
});

test('folders, kept searches and drafts follow a person to another device', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya, 'Order');
  const phone = await sit(browser, maya.who);
  const { page } = maya;
  await page.goto(place.at(''));
  await phone.page.goto(place.at(''));
  const nav = (seat: typeof maya) => seat.page.getByRole('navigation', { name: 'Channels and direct messages' });
  await nav(maya).getByRole('button', { name: 'general', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New folder…' }).click();
  await page.getByLabel('Name').fill('Every day');
  await fits(page, 'Folder');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(nav(maya).getByRole('region', { name: 'Every day' }).getByRole('button', { name: 'general', exact: true })).toBeVisible();
  await expect(nav(phone).getByRole('region', { name: 'Every day' }).getByRole('button', { name: 'general', exact: true })).toBeVisible();
  await expect(nav(phone).getByRole('region', { name: 'Channels' }).getByRole('button', { name: 'general', exact: true })).toHaveCount(0);
  if (shot) await page.screenshot({ path: `${shot}/folder.png` });

  await page.getByRole('textbox', { name: 'Message #general' }).fill('Half a thought');
  await expect(phone.page.getByRole('textbox', { name: 'Message #general' })).toHaveValue('Half a thought');
  await phone.page.getByRole('textbox', { name: 'Message #general' }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'Message #general' })).toHaveValue('');

  await page.goto(place.at('/search?q=thought'));
  await page.getByRole('button', { name: 'Keep this search' }).click();
  await phone.page.goto(place.at('/search'));
  await phone.page.getByRole('button', { name: 'thought', exact: true }).click();
  await expect(phone.page.getByText('Half a thought')).toBeVisible();
});
