import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { company } from '../../company.ts';
import { admit, fits, query, sit, studio } from './support.ts';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

test('a company brings its own sign-in, and nobody gets around it', async ({ browser }) => {
  const acme = await company();
  const owner = await sit(browser, 'Burhan');
  const maya = await sit(browser, 'Maya');
  const place = await studio(owner, 'Acme');
  await admit(owner, place, maya);
  await maya.page.goto(place.at('/'));
  await expect(maya.composer).toBeVisible();

  const { page } = owner;
  await page.goto(place.at('/settings/access'));
  await page.getByRole('button', { name: 'Set up' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('/api/auth/callback/company')).toBeVisible();
  await dialog.getByLabel('Issuer').fill(acme.issuer);
  await dialog.getByLabel('Client ID').fill(acme.clientId);
  await dialog.getByLabel('Client secret', { exact: true }).fill(acme.secret);
  await dialog.getByRole('button', { name: 'Connect' }).click();
  // Not before it is known to work.
  const required = page.getByRole('checkbox', { name: /Members have to use it/ });
  await expect(required).toBeDisabled();
  acme.sit({ sub: 'b', email: owner.who.email, name: owner.who.name });
  await page.getByRole('button', { name: 'Try it yourself first' }).click();
  await expect(owner.composer).toBeVisible();
  await page.goto(place.at('/settings/access'));
  await expect(page.getByText('You came through. It works.')).toBeVisible();
  await required.click();
  await expect(required).toBeChecked();
  await expect(page.getByText('Required', { exact: true })).toBeVisible();
  await fits(page, 'access');
  await shot(page, 'access');

  // The page that Maya has open closes by itself, and what was on it is gone.
  await expect(maya.page.getByRole('heading', { name: 'Sign in with your company' })).toBeVisible();
  await expect(maya.composer).toHaveCount(0);
  await shot(maya.page, 'door');
  acme.sit({ sub: 'x', email: 'somebody.else@example.com', name: 'Else' });
  await maya.page.getByRole('button', { name: 'Continue with your company' }).click();
  await expect(maya.page.getByText(/knows you by another email address/)).toBeVisible();
  acme.sit({ sub: 'm', email: maya.who.email, name: maya.who.name });
  await maya.page.getByRole('button', { name: 'Continue with your company' }).click();
  await expect(maya.composer).toBeVisible();

  // The record goes into a table.
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save the table' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^threadbuz-record-.*\.csv$/);
  acme.close();
});

test('a workspace that asks for two-step sign-in shows how to get in', async ({ browser }) => {
  const owner = await sit(browser, 'Burhan');
  const maya = await sit(browser, 'Maya');
  const place = await studio(owner, 'Careful');
  await admit(owner, place, maya);
  await owner.page.goto(place.at('/settings/access'));
  const rule = owner.page.getByRole('checkbox', { name: /Everybody needs two-step/ });
  await rule.click();
  await expect(owner.page.getByText('Switch on two-step sign-in for yourself first.')).toBeVisible();
  await expect(rule).not.toBeChecked();
  await query(`UPDATE auth."user" SET "twoFactorEnabled" = true WHERE id = $1`, [owner.who.id]);
  await rule.click();
  await expect(rule).toBeChecked();
  await maya.page.goto(place.at('/'));
  await expect(maya.page.getByRole('heading', { name: 'One more step to get in' })).toBeVisible();
  await maya.page.getByRole('button', { name: 'Turn on' }).click();
  await expect(maya.page.getByRole('dialog').getByLabel('Your password')).toBeVisible();
});

test('a device is told while ThreadBuz is closed', async ({ browser }) => {
  const rung: string[] = [];
  const service = createServer((request, reply) => {
    request.resume().on('end', () => {
      rung.push(request.url!);
      reply.writeHead(201).end();
    });
  });
  await new Promise<void>((done) => service.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  const leo = await sit(browser, 'Leo');
  const maya = await sit(browser, 'Maya');
  const place = await studio(leo, 'Bells');
  await admit(leo, place, maya);
  await leo.context.grantPermissions(['notifications']);
  // The service of the browser maker can't be reached from a test. Everything on both sides of it is real.
  await leo.page.addInitScript((endpoint) => {
    let made: object | null = null;
    PushManager.prototype.getSubscription = () => Promise.resolve(made as PushSubscription);
    PushManager.prototype.subscribe = async (options) => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      const keys: Record<string, ArrayBuffer> = { p256dh: await crypto.subtle.exportKey('raw', pair.publicKey), auth: crypto.getRandomValues(new Uint8Array(16)).buffer };
      made = { endpoint, options, getKey: (name: string) => keys[name], unsubscribe: () => { made = null; return Promise.resolve(true); } };
      return made as PushSubscription;
    };
  }, `${base}/leo`);
  await leo.page.goto(place.at('/'));
  await expect(leo.composer).toBeVisible();
  await leo.page.getByRole('button', { name: /Your menu|Account|Leo/ }).first().click();
  await leo.page.getByRole('menuitem', { name: 'Preferences' }).click();
  const device = leo.page.getByRole('checkbox', { name: /Notify this device/ });
  await device.click();
  await expect(device).toBeChecked();
  await expect.poll(async () => (await query('SELECT count(*)::int AS n FROM push_devices WHERE user_id = $1', [leo.who.id]))[0]).toEqual({ n: 1 });
  await leo.page.getByRole('checkbox', { name: /Say who wrote/ }).check();
  await expect.poll(async () => (await query('SELECT names FROM push_devices WHERE user_id = $1', [leo.who.id]))[0]).toEqual({ names: true });
  await shot(leo.page, 'notifications');

  await leo.page.close();
  await expect.poll(async () => (await query('SELECT count(*)::int AS n FROM presence WHERE user_id = $1 AND active AND expires_at > now()', [leo.who.id]))[0]).toEqual({ n: 0 });
  const { roomId } = await maya.must<{ roomId: string }>('POST', `/workspaces/${place.id}/dms`, { userId: leo.who.id });
  await maya.page.goto(place.at(`/c/${roomId}`));
  await maya.say('Are you there?');
  await expect.poll(() => rung).toEqual(['/leo']);
  service.close();
});
