/** Programs that take part in a channel, and small workflows. */
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { admit, fits, sit, studio } from './support.ts';

const shot = process.env.SHOTS;
test('an owner connects an app, a colleague calls it, and removing it ends everything', async ({ browser, request }) => {
  const [maya, leo] = [await sit(browser, 'Maya'), await sit(browser, 'Leo')];
  const place = await studio(maya, 'Machines');
  await admit(maya, place, leo);
  let secret = '';
  const sent: { event: string; text?: string; user: { name: string } }[] = [];
  const program = createServer((incoming, reply) => {
    let text = '';
    incoming.on('data', (part) => (text += part));
    incoming.on('end', () => {
      // What a careful program does: nothing without a good signature.
      const { 'x-threadbuz-timestamp': at, 'x-threadbuz-signature': signature } = incoming.headers;
      if (signature !== `v1=${createHmac('sha256', secret).update(`${String(at)}.${text}`).digest('hex')}`) return reply.writeHead(401).end();
      const event = JSON.parse(text) as (typeof sent)[number];
      sent.push(event);
      reply.end(event.event === 'command' ? JSON.stringify({ text: `Deploying **${event.text}** for ${event.user.name}.` }) : '');
    });
  });
  await new Promise<void>((done) => program.listen(0, '127.0.0.1', done));
  const { page } = maya;
  await page.goto(place.at('/settings/apps'));
  await expect(page.getByText('No app is connected.')).toBeVisible();
  await page.getByRole('button', { name: 'Connect an app' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Allow and connect' }).click();
  await expect(dialog.getByText('Enter a name.')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Build robot');
  await dialog.getByRole('checkbox', { name: 'Answer a command' }).check();
  await dialog.getByRole('textbox', { name: 'Address of the app' }).fill(`http://127.0.0.1:${(program.address() as AddressInfo).port}/`);
  await dialog.getByRole('textbox', { name: 'Command' }).fill('/deploy');
  await dialog.getByRole('textbox', { name: 'What people write after it' }).fill('name of the project');
  await dialog.getByRole('checkbox', { name: '#general' }).check();
  await fits(page, 'Connecting an app');
  if (shot) await page.screenshot({ path: `${shot}/connect.png` });
  await dialog.getByRole('button', { name: 'Allow and connect' }).click();
  const token = await dialog.getByRole('textbox', { name: 'Token' }).inputValue();
  secret = await dialog.getByRole('textbox', { name: 'Signing secret' }).inputValue();
  await fits(page, 'Keys');
  await dialog.getByRole('button', { name: 'I’ve stored them' }).click();

  const hook = (text: string) => request.post(new URL('/api/v1/hooks/messages', page.url()).href, { headers: { authorization: `Bearer ${token}` }, data: { text } });
  await leo.page.goto(place.at(''));
  expect((await hook('Build **42** is ready.')).status()).toBe(201);
  const line = leo.page.locator('article', { hasText: 'Build 42 is ready.' });
  await expect(line).toContainText('Build robot');
  await expect(line.getByText('App', { exact: true })).toBeVisible();
  const box = leo.page.getByRole('textbox', { name: /^Message/ });
  await box.fill('/de');
  await leo.page.getByRole('option', { name: /\/deploy/ }).click();
  await box.pressSequentially('Northstar');
  await box.press('Enter');
  await expect(leo.page.locator('article', { hasText: 'Deploying Northstar for Leo.' })).toBeVisible();
  await expect(leo.page.getByText('/deploy Northstar')).toHaveCount(0);
  // A slash that no app knows is an ordinary message.
  await box.fill('/shrug');
  await box.press('Enter');
  await expect(leo.page.locator('article', { hasText: '/shrug' })).toBeVisible();
  await fits(leo.page, 'An app in a channel');
  if (shot) await leo.page.screenshot({ path: `${shot}/command.png` });
  // Everybody in the channel can see that it is there.
  await leo.page.getByRole('button', { name: /^general/ }).last().click();
  await expect(leo.page.getByRole('dialog').getByRole('list').filter({ hasText: 'Build robot' })).toContainText('Writes · /deploy');
  await leo.page.keyboard.press('Escape');

  await page.getByRole('button', { name: /Build robot/ }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Command' })).toContainText('Arrived (200)');
  await dialog.getByRole('button', { name: 'Send a test' }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Test' })).toContainText('Arrived', { timeout: 15_000 });
  await fits(page, 'One app');
  if (shot) await page.screenshot({ path: `${shot}/deliveries.png` });
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No app is connected.')).toBeVisible();
  expect((await hook('Still here?')).status()).toBe(401);
  await expect(line).toBeVisible();
  program.close();
});

test('a workflow welcomes whoever joins a channel', async ({ browser }) => {
  const [maya, leo] = [await sit(browser, 'Maya'), await sit(browser, 'Leo')];
  const place = await studio(maya, 'Routines');
  const { page } = maya;
  await page.goto(place.at('/settings/apps'));
  await page.getByRole('button', { name: 'New workflow' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Welcome');
  await dialog.getByRole('textbox', { name: 'Text of step 1' }).fill('Good to have you here, {name}!');
  await dialog.getByRole('button', { name: 'Add a step' }).click();
  await dialog.getByRole('combobox', { name: 'Step 2' }).selectOption('task');
  await dialog.getByRole('textbox', { name: 'Text of step 2' }).fill('Show {name} around');
  await dialog.getByRole('checkbox', { name: '#general' }).check();
  await fits(page, 'A new workflow');
  if (shot) await page.screenshot({ path: `${shot}/workflow.png` });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /Welcome/ })).toContainText('#general');
  await page.goto(place.at(''));
  await admit(maya, place, leo);
  await expect(page.locator('article', { hasText: 'Good to have you here, Leo!' })).toBeVisible();
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await expect(page.getByRole('button', { name: 'Show Leo around' })).toBeVisible();
});
