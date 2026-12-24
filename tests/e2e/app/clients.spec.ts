/** The page a team keeps for one client, from both sides. */
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser } from '@playwright/test';
import sharp from 'sharp';
import type { ClientPage, Deliverable, Message, RoomResult } from '@threadbuz/contracts';
import { fits, Mailbox, ORIGIN, query, sit, studio } from './support.ts';

const SHOTS = process.env.SHOTS;
async function team(browser: Browser) {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya, 'Northlight');
  const { roomId } = await maya.must<RoomResult>('POST', `/workspaces/${place.id}/rooms`, { name: 'sola-internal', kind: 'private', memberIds: [] });
  return { maya, place, roomId };
}

test('a team sets up a page, and the client answers, writes and decides on it', async ({ browser }) => {
  test.setTimeout(90_000);
  const { maya, place, roomId } = await team(browser);
  const { page } = maya;
  const nora = new Mailbox('nora');
  const dialog = page.getByRole('dialog');
  const add = async (button: string, fill: Record<string, string>) => {
    await page.getByRole('button', { name: button }).click();
    for (const [label, text] of Object.entries(fill)) await dialog.getByLabel(label).fill(text);
    await dialog.getByRole('button', { name: 'Put it on the page' }).click();
    await expect(dialog).toHaveCount(0);
  };

  await page.goto(place.at('/reviews/clients'));
  await page.getByRole('button', { name: 'New client page' }).click();
  await dialog.getByRole('button', { name: 'Set up the page' }).click();
  await expect(dialog.getByText('Name the client.')).toBeVisible();
  await dialog.getByLabel('Client', { exact: true }).fill('Sola Drinks');
  await dialog.getByLabel('Channel').selectOption({ value: roomId });
  await dialog.getByLabel('Start with').selectOption('An empty page');
  await dialog.getByRole('button', { name: 'Set up the page' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sola Drinks' })).toBeVisible();

  await page.getByRole('button', { name: 'Settings', exact: true }).last().click();
  await dialog.getByLabel('Welcome (optional)').fill('Good to have you here. Everything for the citrus launch is on this page.');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await add('Ask a question', { Question: 'Which colours are off limits?', 'By when (optional)': '2027-01-15' });
  await add('Add a step', { Title: 'Shoot in the studio', 'By when (optional)': '2027-01-20' });
  await add('Add a step', { Title: 'Agree on the idea' });
  await page.getByRole('checkbox', { name: 'Done: Agree on the idea' }).click();
  await expect(page.getByRole('checkbox', { name: 'Done: Agree on the idea' })).toBeChecked();
  await add('Write news', { Title: 'The studio is booked', 'More about it (optional)': 'Tuesday at nine, second floor.' });
  await page.getByRole('button', { name: 'Add a link' }).click();
  await dialog.getByLabel('Title').fill('Brand folder');
  await dialog.getByLabel('Address').fill('http://files.example/sola');
  await dialog.getByRole('button', { name: 'Put it on the page' }).click();
  await expect(dialog.getByText('Use an address that begins with https://.')).toBeVisible();
  await dialog.getByLabel('Address').fill('https://files.example/sola');
  await dialog.getByRole('button', { name: 'Put it on the page' }).click();
  await add('Write a message', { Message: 'Hello Nora, nice to have you with us!' });

  await page.getByRole('button', { name: 'Add an address' }).click();
  await dialog.getByLabel('Their email').fill(nora.email);
  await dialog.getByRole('button', { name: 'Send the link' }).click();
  await expect(page.getByRole('region', { name: 'Who can open it' })).toContainText('Hasn’t opened it yet');
  const { message } = await maya.must<{ message: Message }>('POST', `/workspaces/${place.id}/rooms/${roomId}/messages`, { clientMessageId: randomUUID(), body: 'Internal: the budget is 40k.' });
  const draft = await maya.must<Deliverable>('POST', `/workspaces/${place.id}/deliverables`, { client: 'Sola Drinks', title: 'Sola citrus launch', caption: 'A little sunshine in every sip.', requestId: randomUUID(), messageId: message.id, image: null, dueOn: null, reviewerEmail: nora.email });
  await maya.must('POST', `/workspaces/${place.id}/versions/${draft.versions[0]!.id}/send`, { key: randomUUID(), revision: 1, reviewerEmail: nora.email });

  const link = /\/client\/[A-Za-z0-9_-]{43}/.exec(await nora.next(/opened a page for you/))![0];
  const guest = await (await browser.newContext({ baseURL: ORIGIN, locale: 'en-US' })).newPage();
  const problems: string[] = [];
  guest.on('console', (line) => line.type() === 'error' && !line.text().includes('401') && problems.push(line.text()));
  await guest.goto(link);
  await expect(guest.getByRole('heading', { level: 1 })).toHaveText('Open your page');
  await expect(guest.locator('body')).not.toContainText('Sola');
  const enter = async () => {
    await guest.getByRole('button', { name: 'Send me a code' }).click();
    await guest.getByLabel('Code from the message').fill(await nora.code());
    await guest.getByRole('button', { name: 'Open the page' }).click();
  };
  await enter();
  await expect(guest.getByRole('heading', { level: 1 })).toHaveText('Sola Drinks');
  await expect(guest.locator('body')).not.toContainText('Internal');
  await expect(guest.getByRole('link', { name: /Brand folder/ })).toHaveAttribute('rel', 'noopener noreferrer');
  await fits(guest, 'the client’s page');
  if (SHOTS) await guest.screenshot({ path: `${SHOTS}/client-page.png`, fullPage: true });

  const waiting = guest.getByRole('region', { name: /Waiting for you/ });
  await waiting.getByRole('button', { name: 'Send the answer' }).click();
  await expect(waiting.getByText('Write something first.')).toBeVisible();
  await waiting.getByLabel('Your answer').fill('Neon green.');
  await waiting.getByRole('button', { name: 'Send the answer' }).click();
  await expect(guest.getByRole('region', { name: 'What you decided' })).toContainText('Neon green.');
  const messages = guest.getByRole('region', { name: 'Messages' });
  await messages.getByLabel('Your message').fill('Can we move the shoot to ten?');
  await messages.getByRole('button', { name: 'Send' }).click();
  await expect(messages.getByRole('listitem').filter({ hasText: 'You' }).last()).toContainText('Can we move the shoot to ten?');
  await expect(messages.getByLabel('Your message')).toHaveValue('');

  await waiting.getByRole('button', { name: 'Look and decide' }).click();
  await expect(guest.getByRole('heading', { level: 1 })).toHaveText('Sola citrus launch');
  await guest.getByRole('button', { name: 'Approve' }).click();
  await guest.waitForTimeout(450);
  await guest.getByRole('button', { name: 'Approve version 1' }).click();
  await expect(guest.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await guest.getByRole('button', { name: 'Back to your page' }).click();
  await expect(waiting).toContainText('You’re all caught up.');

  // The team has it all without reloading, and the channel says so.
  await expect(page.getByRole('region', { name: 'Questions' })).toContainText('Neon green.');
  await expect(page.getByRole('region', { name: 'Messages', exact: true })).toContainText('Can we move the shoot to ten?');
  await fits(page, 'the team’s side');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/client-page-team.png` });
  await page.goto(place.at(`/c/${roomId}`));
  await expect(maya.timeline).toContainText('Sola Drinks wrote on their page: Can we move the shoot to ten?');

  // On a phone, and closed at once when the address is taken off.
  await guest.setViewportSize({ width: 390, height: 844 });
  await fits(guest, 'the client’s page on a phone');
  if (SHOTS) await guest.screenshot({ path: `${SHOTS}/client-page-phone.png`, fullPage: true });
  await page.goto(place.at('/reviews/clients'));
  await page.getByRole('button', { name: 'Sola Drinks: Client page' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await fits(page, 'the team’s side on a phone');
  await page.getByRole('button', { name: `Manage ${nora.email}` }).click();
  await dialog.getByRole('button', { name: 'Take off the page' }).click();
  await expect(page.getByRole('region', { name: 'Who can open it' })).toContainText('Nobody yet.');
  await guest.reload();
  await expect(guest.getByRole('heading', { level: 1 })).toHaveText('This page is closed');
  await guest.getByRole('button', { name: 'Leave' }).click();
  await expect(guest.getByRole('heading', { level: 1 })).toHaveText('You’re done here');
  expect(problems).toEqual([]);
  expect(nora.received.join('\n')).not.toMatch(/Internal|Neon|colours/);
});

test('what somebody at the client wrote is still there after the half hour is over', async ({ browser }) => {
  const { maya, place, roomId } = await team(browser);
  const nora = new Mailbox('nora');
  const made = await maya.must<ClientPage>('POST', `/workspaces/${place.id}/clients`, { client: 'Sola Drinks', roomId });
  await maya.must('POST', `/workspaces/${place.id}/clients/${made.id}/people`, { email: nora.email });
  const link = /\/client\/[A-Za-z0-9_-]{43}/.exec(await nora.next(/opened a page for you/))![0];
  const context = await browser.newContext({ baseURL: ORIGIN, locale: 'en-US' });
  const guest = await context.newPage();
  await guest.goto(link);
  await guest.getByRole('button', { name: 'Send me a code' }).click();
  await guest.getByLabel('Code from the message').fill(await nora.code());
  await guest.getByRole('button', { name: 'Open the page' }).click();
  await guest.getByLabel('Your message').fill('A long thought');
  await context.clearCookies();
  await guest.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(guest.getByRole('heading', { level: 1 })).toHaveText('One more code, please');
  await query("DELETE FROM rate_counters WHERE key LIKE 'review-code:%'");
  await guest.getByRole('button', { name: 'Send me a code' }).click();
  await guest.getByLabel('Code from the message').fill(await nora.code());
  await guest.getByRole('button', { name: 'Open the page' }).click();
  await expect(guest.getByLabel('Your message')).toHaveValue('A long thought');
  await guest.goto(`${link.slice(0, 20)}`);
  await expect(guest.getByRole('heading', { level: 1 })).toHaveText('This link isn’t complete');
});

test('a page holds documents, pictures from both sides, answers to pick from and the look of the team', async ({ browser }) => {
  test.setTimeout(90_000);
  const { maya, place, roomId } = await team(browser);
  const { page } = maya;
  const nora = new Mailbox('nora');
  const dialog = page.getByRole('dialog');
  const paint = async (background: string, width = 900, height = 600) => ({ name: 'shop window.png', mimeType: 'image/png', buffer: await sharp({ create: { width, height, channels: 3, background } }).png().toBuffer() });
  await maya.must('POST', `/workspaces/${place.id}/rooms/${roomId}/notes`, { title: 'Offer', body: 'You get *three videos*.\n- One long\n- Two short' });

  await page.goto(place.at('/reviews/clients'));
  await page.getByRole('button', { name: 'New client page' }).click();
  await dialog.getByLabel('Client', { exact: true }).fill('Sola Drinks');
  await dialog.getByLabel('Channel').selectOption({ value: roomId });
  await dialog.getByLabel('Start with').selectOption('A campaign');
  await dialog.getByRole('button', { name: 'Set up the page' }).click();
  await expect(page.getByRole('region', { name: 'Questions' })).toContainText('Do you have a brand guide?');
  await page.goto(place.at('/reviews/clients'));
  await page.getByRole('button', { name: 'Logo and colour' }).click();
  await dialog.getByLabel('Logo').setInputFiles({ ...(await paint('#0a5c4a', 360, 90)), name: 'logo.png' });
  await dialog.getByLabel('Use our own colour').check();
  await dialog.getByLabel('Colour', { exact: true }).fill('#ffee00');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Choose a darker colour')).toBeVisible();
  await dialog.getByLabel('Colour', { exact: true }).fill('#0a5c4a');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Sola Drinks: Client page' }).click();
  await page.getByRole('button', { name: 'Add a document' }).click();
  await dialog.getByLabel('Take it from a note (optional)').selectOption('Offer');
  await expect(dialog.getByLabel('Title')).toHaveValue('Offer');
  await dialog.getByRole('button', { name: 'Put it on the page' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a picture' }).click();
  await dialog.getByLabel('Title').fill('Moodboard');
  await dialog.getByRole('button', { name: 'Put it on the page' }).click();
  await expect(dialog.getByText('Choose a picture first.')).toBeVisible();
  await dialog.getByLabel('Picture', { exact: true }).setInputFiles(await paint('#ff7a1a'));
  await dialog.getByRole('button', { name: 'Put it on the page' }).click();
  await expect(page.getByRole('img', { name: 'Moodboard' })).toBeVisible();
  await page.getByRole('button', { name: 'Add an address' }).click();
  await dialog.getByLabel('Their email').fill(nora.email);
  await dialog.getByRole('button', { name: 'Send the link' }).click();

  const link = /\/client\/[A-Za-z0-9_-]{43}/.exec(await nora.next(/opened a page for you/))![0];
  const guest = await (await browser.newContext({ baseURL: ORIGIN, locale: 'en-US' })).newPage();
  const problems: string[] = [];
  guest.on('console', (line) => line.type() === 'error' && !line.text().includes('401') && problems.push(line.text()));
  await guest.goto(link);
  await guest.getByRole('button', { name: 'Send me a code' }).click();
  await guest.getByLabel('Code from the message').fill(await nora.code());
  await guest.getByRole('button', { name: 'Open the page' }).click();
  await expect(guest.getByRole('img', { name: 'Northlight' })).toBeVisible();
  await expect.poll(() => guest.getByRole('button', { name: 'Send pictures' }).evaluate((node) => getComputedStyle(node.closest('.review')!).getPropertyValue('--accent').trim())).toBe('#0a5c4a');
  await guest.getByRole('button', { name: /^Offer/ }).click();
  await expect(guest.getByRole('heading', { level: 1 })).toHaveText('Offer');
  await expect(guest.locator('article b')).toHaveText('three videos');
  await fits(guest, 'a document');
  if (SHOTS) await guest.screenshot({ path: `${SHOTS}/client-document.png` });
  await guest.getByRole('button', { name: 'Back to your page' }).click();

  const waiting = guest.getByRole('region', { name: /Waiting for you/ });
  await waiting.getByRole('radio', { name: 'Only a logo' }).check();
  await waiting.getByRole('group', { name: 'Your answer' }).locator('..').getByRole('button', { name: 'Send the answer' }).click();
  await expect(guest.getByRole('region', { name: 'What you decided' })).toContainText('Only a logo');
  const pictures = guest.getByRole('region', { name: 'Pictures' });
  await pictures.locator('input[type=file]').setInputFiles({ name: 'brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') });
  await expect(pictures.getByRole('alert')).toContainText('isn’t a picture');
  await pictures.locator('input[type=file]').setInputFiles(await paint('#2244aa'));
  await expect(pictures.getByRole('listitem')).toHaveCount(2);
  await expect(pictures.getByRole('listitem').last()).toContainText('shop window.png');
  await expect.poll(() => pictures.locator('img').evaluateAll((all) => all.every((one) => (one as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await fits(guest, 'the page with everything on it');
  if (SHOTS) await guest.screenshot({ path: `${SHOTS}/client-brand.png`, fullPage: true });
  await guest.setViewportSize({ width: 390, height: 844 });
  await fits(guest, 'the page with everything on it, on a phone');
  if (SHOTS) await guest.screenshot({ path: `${SHOTS}/client-brand-phone.png`, fullPage: true });

  await expect(page.getByRole('region', { name: 'Pictures' })).toContainText('shop window.png');
  await fits(page, 'the team’s side with everything on it');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/client-brand-team.png`, fullPage: true });
  await page.goto(place.at(`/c/${roomId}`));
  await expect(maya.timeline).toContainText('Sola Drinks added a picture to their page: “shop window.png”');
  expect(problems).toEqual([]);
});
