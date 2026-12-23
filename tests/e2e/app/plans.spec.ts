/** What a workspace may use, who runs the server, and the first hour of somebody new. */
import { expect, test, type Page } from '@playwright/test';
import { totp } from '../../../packages/testkit/src/totp.ts';
import { fits, Mailbox, ORIGIN, PASSWORD, person, query, sit, studio } from './support.ts';

const hourly = async (expected: () => Promise<boolean>) => {
  const id = crypto.randomUUID();
  await query(`INSERT INTO outbox_jobs (id, queue, kind, dedupe_key) VALUES ($1::uuid, 'maintenance', 'maintenance.hourly', $1::text)`, [id]);
  await query(`SELECT pg_notify('tb_job', '')`);
  await expect.poll(expected, { timeout: 15_000 }).toBe(true);
};

test('a trial ends, the owner asks for a plan, and the operator grants it', async ({ browser }) => {
  test.setTimeout(60_000);
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya, `Trying ${crypto.randomUUID().slice(0, 6)}`);
  const { page } = maya;
  await page.goto(place.at(`/c/${place.generalId}`));

  await test.step('first steps', async () => {
    const steps = page.getByRole('region', { name: 'First steps' });
    await steps.getByRole('button', { name: 'Write the first message' }).click();
    await page.keyboard.type('Hello from day one');
    await page.keyboard.press('Enter');
    await expect(steps.getByText('Write the first message (done)')).toBeVisible();
    await fits(page, 'First steps');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/first-steps.png` });
    await steps.getByRole('button', { name: 'Hide' }).click();
    await page.reload();
    await expect(page.getByText('Hello from day one')).toBeVisible();
    await expect(steps).toHaveCount(0);
  });

  await query(`UPDATE entitlements SET tier = 'trial', state = 'trialing', seat_limit = 3, period_end = now() + interval '60 hours' WHERE workspace_id = $1`, [place.id]);
  await page.reload();
  await expect(page.getByText(/^The trial ends in 3 days/)).toBeVisible();
  await query(`UPDATE entitlements SET period_end = now() - interval '1 minute' WHERE workspace_id = $1`, [place.id]);
  await hourly(async () => (await query<{ status: string }>('SELECT status FROM workspaces WHERE id = $1', [place.id]))[0]!.status === 'read_only');
  // The open page learns of it by itself.
  await expect(page.getByText(/^This workspace is read-only, because its plan has ended/)).toBeVisible();
  await expect(maya.composer).toHaveCount(0);
  await expect(page.getByText('Hello from day one')).toBeVisible();
  await page.getByRole('button', { name: 'See your plan' }).click();
  await fits(page, 'Your plan');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/plan.png` });
  await page.getByRole('button', { name: 'Ask for Studio' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('region', { name: 'Your plan' }).getByText('Requested')).toBeVisible();
  await page.goto('/operator');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();

  const who = await person('Olga');
  await query(`UPDATE auth."user" SET email = 'taken-' || id || '@example.com' WHERE email = 'operator@threadbuz.example'`);
  await query(`UPDATE auth."user" SET email = 'operator@threadbuz.example' WHERE id = $1`, [who.id]);
  const olga = await sit(browser, { ...who, email: 'operator@threadbuz.example' });
  const { page: server } = olga;
  await server.goto('/operator');
  await server.getByRole('button', { name: 'Turn on' }).click();
  const dialog = server.getByRole('dialog');
  await dialog.getByLabel('Your password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByText('I can’t scan it').click();
  const secret = (await dialog.locator('.manual code').innerText()).replace(/\s/g, '');
  await dialog.getByLabel('Code from the app').fill(totp(secret));
  await dialog.getByRole('button', { name: 'Turn it on' }).click();
  await dialog.getByRole('button', { name: 'I’ve kept them' }).click();
  await server.getByLabel('Code from the app').fill('000000');
  await server.getByRole('button', { name: 'Open' }).click();
  await expect(server.getByRole('alert')).toBeVisible();
  await server.getByLabel('Code from the app').fill(totp(secret, Date.now() + 30_000));
  await server.getByRole('button', { name: 'Open' }).click();
  await expect(server.getByRole('heading', { name: 'Workspaces', exact: true })).toBeVisible();
  const name = (await query<{ name: string }>('SELECT name FROM workspaces WHERE id = $1', [place.id]))[0]!.name;
  await server.getByLabel('Find by name').fill(name);
  const row = server.locator('.cards li');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('The owner asks for Studio.');
  await fits(server, 'The operator’s page');
  if (process.env.SHOTS) await server.screenshot({ path: `${process.env.SHOTS}/operator.png` });
  await expect(server.locator('body')).not.toContainText('Hello from day one');
  await row.getByRole('button', { name: 'Set plan' }).click();
  await dialog.getByRole('button', { name: 'Set plan' }).click();
  await expect(dialog.getByText(/^Say why/)).toBeVisible();
  await dialog.getByLabel('Why').fill('Agreed by phone');
  await dialog.getByRole('button', { name: 'Set plan' }).click();
  await expect(server.getByRole('region', { name: 'What was done here' }).getByRole('listitem').first()).toContainText('Agreed by phone');

  await page.goto(place.at(`/c/${place.generalId}`));
  await maya.say('Back at work');
  await expect(page.locator('.timeline article', { hasText: 'Back at work' })).not.toContainText('Sending');
  await expect(page.locator('.banner')).toHaveCount(0);
});

/** Tab until something with this name has the focus, as somebody without a mouse does. */
async function reach(page: Page, name: RegExp, key = 'Tab', most = 70): Promise<void> {
  for (let i = 0; i < most; i++) {
    const at = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      const labels = (element as HTMLInputElement | null)?.labels;
      return (element?.getAttribute('aria-label') ?? (labels?.length ? labels[0]!.innerText : element?.innerText) ?? '').trim();
    });
    if (name.test(at)) return;
    await page.keyboard.press(key);
  }
  throw new Error(`The keyboard never reached ${name}`);
}

test('work goes out and is approved without a mouse, and the client uses a phone', async ({ browser }) => {
  test.setTimeout(60_000);
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya, 'Keys only');
  const nora = new Mailbox('nora');
  const { page } = maya;
  await page.goto(place.at(`/c/${place.generalId}`));
  await expect(maya.composer).toBeFocused();
  await page.keyboard.type('The launch post');
  await page.keyboard.press('Enter');
  const article = page.locator('.timeline article', { hasText: 'The launch post' });
  await expect(article).not.toContainText('Sending');
  // Backwards from the message box, the newest message comes first.
  await reach(page, /^More actions$/, 'Shift+Tab');
  await page.keyboard.press('Enter');
  await reach(page, /^Request review/, 'ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  for (const [label, text] of [[/^Title/, 'Launch post'], [/^Caption/, 'A little sunshine'], [/^Client$/, 'Sola Drinks'], [/^Their email/, nora.email]] as const) {
    await reach(page, label);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(text);
  }
  await reach(page, /^Preview$/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Check it once more' })).toBeVisible();
  await reach(page, /^Send for review$/);
  await page.keyboard.press('Enter');
  const link = await nora.link();

  const phone = await browser.newContext({ baseURL: ORIGIN, locale: 'en-US', viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  const client = await phone.newPage();
  await client.goto(link);
  await fits(client, 'The client’s first page');
  await reach(client, /^Send me a code$/);
  await client.keyboard.press('Enter');
  const code = client.getByLabel('Code from the message');
  await expect(code).toBeFocused();
  await client.keyboard.type(await nora.code());
  await client.keyboard.press('Enter');
  await expect(client.getByRole('heading', { level: 1 })).toHaveText('Launch post');
  // Both answers are large enough for a thumb and in sight without looking for them.
  for (const name of ['Approve', 'Request changes']) {
    const box = (await client.getByRole('button', { name, exact: true }).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
  }
  await reach(client, /^Approve$/);
  await client.keyboard.press('Enter');
  await client.waitForTimeout(450);
  await reach(client, /^Approve version 1$/);
  await client.keyboard.press('Enter');
  await expect(client.getByText(/approved/i).first()).toBeVisible();
  await expect(article).toContainText('Approved');
  await phone.close();
});
