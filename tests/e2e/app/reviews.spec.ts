/** Work on its way to a client and back. Everybody has a browser of their own, and the client has no account. */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import type { Deliverable, Message, RoomResult } from '@threadbuz/contracts';
import sharp from 'sharp';
import { admit, fits, Mailbox, ORIGIN, query, sit, studio, type Seat, type Studio } from './support.ts';

const png = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
/** The sample creative that came with the prototype. */
const creative = { file: new URL('../../../prototype/sola.png', import.meta.url), width: 1896 };

interface Team {
  maya: Seat;
  ayaan: Seat;
  place: Studio;
  /** A private channel with both of them. */
  roomId: string;
}
async function team(browser: Browser): Promise<Team> {
  const [maya, ayaan] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Ayaan')]);
  const place = await studio(maya, 'Northlight');
  await admit(maya, place, ayaan);
  const { roomId } = await maya.must<RoomResult>('POST', `/workspaces/${place.id}/rooms`, { name: 'sola-internal', kind: 'private', memberIds: [ayaan.who.id] });
  return { maya, ayaan, place, roomId };
}
async function enter(seat: Seat, { place, roomId }: Team): Promise<void> {
  await seat.page.goto(place.at(`/c/${roomId}`));
  await expect(seat.composer).toBeVisible();
}
const message = (seat: Seat, text: string) => seat.timeline.locator('article', { hasText: text });
const pill = (seat: Seat, text: string) => message(seat, text).getByRole('button', { name: /^Client review/ });
const dialog = (seat: Seat, name: string) => seat.page.getByRole('dialog', { name });
const waiting = (seat: Seat) => seat.page.getByRole('button', { name: /^All reviews/ });
async function menuOf(seat: Seat, text: string): Promise<void> {
  await message(seat, text).hover();
  await message(seat, text).getByRole('button', { name: 'More actions' }).click();
}

const WORK = { title: 'Sola citrus launch', caption: 'A little sunshine in every sip. Sola is almost here.', client: 'Sola Drinks' };
/** A request without the forms, for tests that are about what comes after. */
async function ask(seat: Seat, { place, roomId }: Team, nora: Mailbox, extra: object = {}): Promise<{ text: string; request: Deliverable; link: string }> {
  const text = `First look ${randomUUID().slice(0, 6)}`;
  const { message: source } = await seat.must<{ message: Message }>('POST', `/workspaces/${place.id}/rooms/${roomId}/messages`, { clientMessageId: randomUUID(), body: text });
  const draft = await seat.must<Deliverable>('POST', `/workspaces/${place.id}/deliverables`, { ...WORK, requestId: randomUUID(), messageId: source.id, image: null, reviewerEmail: nora.email, ...extra });
  const request = await sendNewest(seat, place, draft);
  return { text, request, link: await nora.link() };
}
const sendNewest = (seat: Seat, place: Studio, { versions: [version] }: Deliverable) =>
  seat.must<Deliverable>('POST', `/workspaces/${place.id}/versions/${version!.id}/send`, { key: randomUUID(), revision: version!.revision, reviewerEmail: version!.reviewerEmail });

/** Somebody outside with a link and a mailbox. Keeps all that ever reached their browser. */
class Guest {
  readonly page: Page;
  readonly heard: string[] = [];
  constructor(page: Page) {
    this.page = page;
    page.on('response', async (response) => {
      this.heard.push(response.url(), JSON.stringify(response.headers()));
      if (/json|html/.test(response.headers()['content-type'] ?? '')) this.heard.push(await response.text().catch(() => ''));
    });
  }
  static async arrive(browser: Browser, options: BrowserContextOptions = {}): Promise<Guest> {
    return new Guest(await (await browser.newContext({ baseURL: ORIGIN, locale: 'en-US', ...options })).newPage());
  }
  button(name: string | RegExp) {
    return this.page.getByRole('button', { name, exact: typeof name === 'string' });
  }
  get title() {
    return this.page.getByRole('heading', { level: 1 });
  }
  async enter(link: string, nora: Mailbox): Promise<void> {
    await this.page.goto(link);
    await this.button('Send me a code').click();
    await this.page.getByLabel('Code from the message').fill(await nora.code());
    await this.button('Open the review').click();
    await expect(this.title).toHaveText(WORK.title);
  }
  async approve(ordinal = 1): Promise<void> {
    await this.button('Approve').click();
    await this.confirm(`Approve version ${ordinal}`);
  }
  async change(note: string): Promise<void> {
    await this.button('Request changes').click();
    await this.page.getByLabel('Your note for the team').fill(note);
    await this.confirm('Send to the team');
  }
  /** Not before a double click could still be the reason. */
  async confirm(name: string): Promise<void> {
    await this.page.waitForTimeout(450);
    await this.button(name).click();
  }
}

test('work goes to a client, comes back with a change, and the next version is approved', async ({ browser }) => {
  test.setTimeout(90_000);
  const us = await team(browser);
  const { maya, ayaan, place } = us;
  const nora = new Mailbox('nora');
  const guest = await Guest.arrive(browser);
  await Promise.all([enter(maya, us), enter(ayaan, us)]);
  // Words that can't turn up by chance in a random ID.
  const secret = 'The budget is forty-two thousand, don’t tell Sola.';
  await maya.page.locator('.main input[type=file]').setInputFiles({ name: 'internal-hero-v7.png', mimeType: 'image/png', buffer: await readFile(creative.file) });
  await expect(maya.page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await maya.say(secret);

  await test.step('asking', async () => {
    await expect(message(maya, secret)).not.toContainText('Sending');
    await menuOf(maya, secret);
    await maya.page.getByRole('menuitem', { name: 'Request review' }).click();
    const form = dialog(maya, 'Request a review');
    await expect(form.getByRole('radio', { name: 'internal-hero-v7.png' })).toBeChecked();
    // What was written for the team never gets into the letter by itself.
    await expect(form.getByLabel('Caption')).toHaveValue('');
    await form.getByRole('button', { name: 'Preview' }).click();
    await expect(form.getByLabel('Title')).toBeFocused();
    await expect(form.getByText('Add a title.')).toBeVisible();
    await form.getByLabel('Title').fill(WORK.title);
    await expect(form.getByText('Add a title.')).toHaveCount(0);
    await form.getByLabel('Caption').fill(WORK.caption);
    await form.getByLabel('Client', { exact: true }).fill(WORK.client);
    await expect(form).toContainText('A new client, number 1 of the 20 active ones your plan allows.');
    await form.getByLabel('Their email').fill(nora.email);
    await form.getByRole('button', { name: 'Preview' }).click();

    const check = dialog(maya, 'Check it once more');
    await expect(check).toContainText(nora.email);
    const shown = check.getByRole('group', { name: 'What the client sees' });
    await expect(shown.getByRole('heading', { name: WORK.title })).toBeVisible();
    await expect(shown).toContainText(WORK.caption);
    await expect.poll(() => shown.getByRole('img').evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(creative.width);
    expect(await shown.textContent()).not.toMatch(/forty-two|internal/);
    // Nothing is out yet, and only its author knows about it.
    await expect(pill(maya, secret)).toHaveText('v1 · Draft');
    await check.getByRole('button', { name: 'Send for review' }).click();
    await expect(maya.page.getByText(`On its way to ${nora.email}.`)).toBeVisible();
    await expect(pill(ayaan, secret)).toHaveText('v1 · Waiting on client');
  });

  await test.step('the client asks for a change', async () => {
    await guest.page.goto(await nora.link());
    await expect(guest.title).toHaveText('Open your review');
    expect(await guest.page.locator('body').textContent()).not.toMatch(/Sola|Northlight/);
    await guest.button('Send me a code').click();
    await guest.page.getByLabel('Code from the message').fill(await nora.code());
    await guest.button('Open the review').click();
    await expect(guest.title).toHaveText(WORK.title);
    await expect(guest.page.getByText(WORK.caption)).toBeVisible();
    await expect.poll(() => guest.page.getByRole('img', { name: /Sola/ }).evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(creative.width);
    await guest.change('Please mention Friday in the caption.');
    await expect(guest.page.getByRole('heading', { name: 'Changes requested for version 1' })).toBeVisible();
  });

  await test.step('the team hears of it and answers with version 2', async () => {
    await expect(pill(maya, secret)).toHaveText('v1 · Changes requested');
    await expect(waiting(maya)).toContainText('1');
    await message(maya, secret).getByRole('button', { name: /1 reply/ }).click();
    const thread = maya.page.getByRole('complementary', { name: /^Thread/ });
    await expect(thread).toContainText(`The client asks for changes to version 1 of “${WORK.title}”`);
    await expect(thread.locator('blockquote')).toHaveText('Please mention Friday in the caption.');
    await thread.getByRole('button', { name: 'Open the review' }).click();
    const detail = dialog(maya, 'Client review');
    await detail.getByRole('button', { name: 'Prepare version 2' }).click();
    const form = dialog(maya, 'Prepare version 2');
    await expect(form.getByLabel('Title')).toHaveValue(WORK.title);
    await expect(form.getByRole('radio', { name: 'The picture this version has now' })).toBeChecked();
    await form.getByLabel('Caption').fill('A little sunshine in every sip. Sola arrives Friday.');
    await form.getByRole('button', { name: 'Preview' }).click();
    await dialog(maya, 'Check it once more').getByRole('button', { name: 'Send for review' }).click();
    await expect(detail.getByRole('region', { name: 'Version 2' })).toContainText('Waiting on client');
    await expect(detail).toContainText('The email has left.');
    await expect(pill(ayaan, secret)).toHaveText('v2 · Waiting on client');
    await expect(waiting(maya)).not.toContainText('1');
  });

  await test.step('the client approves version 2, and only that', async () => {
    const link = await nora.link();
    // What was decided stays readable through its own link, and says that there is something newer.
    await guest.page.reload();
    await expect(guest.page.getByRole('heading', { name: 'Changes requested for version 1' })).toBeVisible();
    await expect(guest.button('Approve')).toHaveCount(0);
    await guest.enter(link, nora);
    await expect(guest.page.getByText('Sola arrives Friday.')).toBeVisible();
    await guest.approve(2);
    await expect(guest.page.getByRole('heading', { name: 'Version 2 is approved' })).toBeVisible();
  });

  await test.step('the receipt says exactly what was approved', async () => {
    const detail = dialog(maya, 'Client review');
    await expect(detail.getByRole('region', { name: 'Version 2' })).toContainText(`Approved by ${nora.email}`);
    await detail.getByRole('button', { name: 'Receipt' }).first().click();
    const receipt = dialog(maya, 'Receipt');
    await expect(receipt).toContainText('Version 2 · Approved');
    await expect(receipt).toContainText('Sola arrives Friday.');
    const saving = maya.page.waitForEvent('download');
    await receipt.getByRole('button', { name: 'Save as a file' }).click();
    const file = await saving;
    expect(file.suggestedFilename()).toBe('Sola-citrus-launch-v2-receipt.json');
    const text = await readFile(await file.path(), 'utf8');
    expect(JSON.parse(text)).toMatchObject({ workspace: 'Northlight', title: WORK.title, ordinal: 2, outcome: 'approved', reviewer: nora.email });
    expect(text).not.toMatch(/forty-two|internal|Maya|Ayaan/);
    await receipt.getByRole('button', { name: 'Close' }).click();
    await detail.getByText('Version 1', { exact: true }).click();
    await expect(detail.locator('details')).toContainText('Please mention Friday in the caption.');
    await detail.getByRole('button', { name: 'Mark as done' }).click();
    await expect(detail).toContainText('Marked as done');
  });

  // The conversation it started in never left the team: not in a page, an answer, a header or a letter.
  expect(guest.heard.length).toBeGreaterThan(10);
  for (const text of [...guest.heard, ...nora.received]) expect(text).not.toMatch(/forty-two|internal|Maya|Ayaan/);
  await ayaan.page.goto(place.at('/reviews'));
  await expect(ayaan.page.getByRole('listitem').filter({ hasText: WORK.title })).toContainText('Approved');
  await maya.page.reload();
  await expect(pill(maya, secret)).toHaveText('v2 · Approved');
  const system = await query<{ sender_id: string | null }>(`SELECT sender_id FROM messages WHERE workspace_id = $1 AND kind = 'system'`, [place.id]);
  expect(system).toHaveLength(2);
});

test('a link opens for its mailbox alone and stops when the team says so', async ({ browser }) => {
  test.setTimeout(60_000);
  const us = await team(browser);
  const { maya, place } = us;
  const [first, second, third, fourth] = ['nora', 'sam', 'kim', 'lee'].map((name) => new Mailbox(name)) as [Mailbox, Mailbox, Mailbox, Mailbox];
  const requests = await Promise.all([first, second, third, fourth].map((nora) => ask(maya, us, nora)));
  const [forwarded, withdrawn, replaced, expired] = requests as [typeof requests[0], typeof requests[0], typeof requests[0], typeof requests[0]];
  await enter(maya, us);
  const detail = dialog(maya, 'Client review');

  await test.step('somebody it was forwarded to gets no further than the door', async () => {
    const stranger = await Guest.arrive(browser);
    await stranger.page.goto(forwarded.link);
    await stranger.button('Send me a code').click();
    await stranger.page.getByLabel('Code from the message').fill('000 000');
    await stranger.button('Open the review').click();
    await expect(stranger.page.getByText('That code isn’t right, or its time is over.')).toBeVisible();
    await stranger.page.goto(`/review/${'A'.repeat(43)}`);
    // A link that never existed looks the same.
    await stranger.button('Send me a code').click();
    await expect(stranger.title).toHaveText('Enter the code');
    expect(stranger.heard.join('\n')).not.toMatch(/Sola citrus|Northlight|sola\.example/);
    // The right mailbox still gets in with the code that went there.
    const guest = await Guest.arrive(browser);
    await guest.page.goto(forwarded.link);
    await guest.button('Send me a code').click();
    await guest.page.getByLabel('Code from the message').fill(await first.code());
    await guest.button('Open the review').click();
    // One code a minute goes out for a link. If a new minute has begun, the second request sent another one, and that counts.
    const refused = guest.page.getByText('That code isn’t right, or its time is over.');
    await expect(guest.page.getByRole('heading', { level: 1, name: WORK.title }).or(refused)).toBeVisible();
    if (await refused.isVisible()) {
      await guest.page.getByLabel('Code from the message').fill(await first.code());
      await guest.button('Open the review').click();
    }
    await expect(guest.title).toHaveText(WORK.title);
  });

  await test.step('withdrawn while it is open on their screen', async () => {
    const guest = await Guest.arrive(browser);
    await guest.enter(withdrawn.link, second);
    await pill(maya, withdrawn.text).click();
    await detail.getByRole('button', { name: 'Withdraw' }).click();
    await dialog(maya, 'Withdraw version 1?').getByRole('button', { name: 'Withdraw' }).click();
    await expect(detail).toContainText('Withdrawn');
    await detail.getByRole('button', { name: 'Close' }).click();
    await guest.approve();
    await expect(guest.title).toHaveText('This request was withdrawn');
    await expect(guest.page.getByText(WORK.caption)).toHaveCount(0);
    await expect(pill(maya, withdrawn.text)).toHaveText('v1 · Withdrawn');
  });

  await test.step('replaced while it is open on their screen', async () => {
    const guest = await Guest.arrive(browser);
    await guest.enter(replaced.link, third);
    await sendNewest(maya, place, await maya.must<Deliverable>('POST', `/workspaces/${place.id}/deliverables/${replaced.request.id}/versions`));
    await guest.approve();
    await expect(guest.title).toHaveText('There is a newer version');
    await expect(pill(maya, replaced.text)).toHaveText('v2 · Waiting on client');
    // The letter about the newer one leads to it.
    await guest.enter(await third.link(), third);
    await guest.approve(2);
    await expect(pill(maya, replaced.text)).toHaveText('v2 · Approved');
  });

  await test.step('sent again, and run out in the end', async () => {
    await pill(maya, expired.text).click();
    await query(`UPDATE rate_counters SET key = key || ':past' WHERE key LIKE '%' || $1 || '%'`, [expired.request.versions[0]!.id]);
    await detail.getByRole('button', { name: 'Send the link again' }).click();
    await expect(maya.page.getByText('The one before stops working.')).toBeVisible();
    await detail.getByRole('button', { name: 'Close' }).click();
    const link = await fourth.link();
    expect(link).not.toBe(expired.link);
    const guest = await Guest.arrive(browser);
    await guest.enter(link, fourth);
    await query(`DO $$ BEGIN
      ALTER TABLE review_versions DISABLE TRIGGER guard_review_version;
      UPDATE review_versions SET expires_at = now() - interval '1 second' WHERE id = '${expired.request.versions[0]!.id}';
      ALTER TABLE review_versions ENABLE TRIGGER guard_review_version;
    END $$`);
    await guest.approve();
    await expect(guest.title).toHaveText('The time to answer is over');
  });
  expect(await query('SELECT outcome FROM decisions WHERE workspace_id = $1', [place.id])).toEqual([{ outcome: 'approved' }]);
});

test('two answers to the same version at the same moment leave one decision', async ({ browser }) => {
  const us = await team(browser);
  const nora = new Mailbox('nora');
  const { text, link } = await ask(us.maya, us, nora);
  const [desk, phone] = await Promise.all([Guest.arrive(browser), Guest.arrive(browser)]);
  await desk.enter(link, nora);
  await query('DELETE FROM rate_counters');
  await phone.enter(link, nora);
  await enter(us.maya, us);
  await desk.button('Approve').click();
  await phone.button('Request changes').click();
  await phone.page.getByLabel('Your note for the team').fill('Wait, the date is wrong.');
  await Promise.all([desk.confirm('Approve version 1'), phone.confirm('Send to the team')]);
  const decisions = () => query<{ outcome: string }>('SELECT outcome FROM decisions WHERE workspace_id = $1', [us.place.id]);
  await expect.poll(async () => (await decisions()).length).toBe(1);
  const approved = (await decisions())[0]!.outcome === 'approved';
  // Both see the one answer that counts, and the slower one is told that theirs didn't.
  for (const guest of [desk, phone]) await expect(guest.page.getByRole('heading', { name: approved ? 'Version 1 is approved' : 'Changes requested for version 1' })).toBeVisible();
  await expect(pill(us.maya, text)).toHaveText(approved ? 'v1 · Approved' : 'v1 · Changes requested');
  expect(await decisions()).toHaveLength(1);
});

test('drafts wait for their team, and nobody overwrites a colleague unnoticed', async ({ browser }) => {
  const us = await team(browser);
  const { maya, ayaan, place } = us;
  await maya.must('PATCH', `/workspaces/${place.id}/members/${ayaan.who.id}`, { canShare: true });
  await Promise.all([enter(maya, us), enter(ayaan, us)]);
  await maya.say('Poster for the fair, *second try*');
  await expect(message(maya, 'second try')).not.toContainText('Sending');
  await menuOf(maya, 'second try');
  await maya.page.getByRole('menuitem', { name: 'Request review' }).click();
  const form = dialog(maya, 'Request a review');
  await form.getByLabel('Title').fill('Poster');
  await form.getByRole('button', { name: 'Use the message’s text' }).click();
  await expect(form.getByLabel('Caption')).toHaveValue('Poster for the fair, second try');

  // Typed text isn't thrown away by a stray key.
  await maya.page.keyboard.press('Escape');
  await expect(form.getByText('Discard what you wrote?')).toBeVisible();
  await form.getByRole('button', { name: 'Keep writing' }).click();
  await form.getByLabel('Client', { exact: true }).fill('Sola Drinks');
  await form.getByLabel('Their email').fill('nora@sola.example');
  await form.getByRole('button', { name: 'Preview' }).click();
  await dialog(maya, 'Check it once more').getByRole('button', { name: 'Keep as draft' }).click();
  await expect(maya.page.getByText('Kept as a draft.')).toBeVisible();
  await expect(waiting(maya)).toContainText('1');
  await expect(waiting(ayaan)).not.toContainText('1');

  await maya.page.goto(place.at('/reviews'));
  await maya.page.getByRole('button', { name: /^Needs you/ }).click();
  await expect(maya.page).toHaveURL(/view=action/);
  await maya.page.getByRole('button', { name: /Poster/ }).click();
  await expect(maya.page.getByRole('heading', { name: 'Client review' })).toBeVisible();
  await maya.page.getByRole('button', { name: 'Edit', exact: true }).click();
  await form.getByLabel('Caption').fill('Maya’s words');

  // Ayaan changes it in the meantime.
  await ayaan.page.goto(maya.page.url());
  await ayaan.page.getByRole('button', { name: 'Edit', exact: true }).click();
  await dialog(ayaan, 'Request a review').getByLabel('Caption').fill('Ayaan’s words');
  await dialog(ayaan, 'Request a review').getByRole('button', { name: 'Preview' }).click();
  await dialog(ayaan, 'Check it once more').getByRole('button', { name: 'Keep as draft' }).click();
  await expect(ayaan.page.getByRole('region', { name: 'Version 1' })).toContainText('Ayaan’s words');

  await form.getByRole('button', { name: 'Preview' }).click();
  await expect(form.getByRole('alert')).toContainText('Somebody else changed this draft in the meantime.');
  await expect(form.getByLabel('Caption')).toHaveValue('Maya’s words');
  await form.getByRole('button', { name: 'Preview' }).click();
  await dialog(maya, 'Check it once more').getByRole('button', { name: 'Keep as draft' }).click();
  await expect(ayaan.page.getByRole('region', { name: 'Version 1' })).toContainText('Maya’s words');

  await maya.page.getByRole('button', { name: 'Discard draft' }).click();
  await dialog(maya, 'Discard this draft?').getByRole('button', { name: 'Discard' }).click();
  await expect(maya.page).toHaveURL(place.at('/reviews'));
  await expect(maya.page.getByRole('heading', { name: 'No client reviews yet' })).toBeVisible();
  await expect(ayaan.page.getByRole('heading', { name: 'This review isn’t available' })).toBeVisible();
});

test('the workspace and the channel decide what may go out, and who may send it', async ({ browser }) => {
  const us = await team(browser);
  const { maya, ayaan, place } = us;
  const nora = new Mailbox('nora');
  const { text, link } = await ask(maya, us, nora);
  await Promise.all([enter(maya, us), enter(ayaan, us)]);

  await menuOf(ayaan, text);
  await expect(ayaan.page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible();
  await expect(ayaan.page.getByRole('menuitem', { name: 'Request review' })).toHaveCount(0);
  await ayaan.page.keyboard.press('Escape');
  await maya.page.goto(place.at('/settings/members'));
  await maya.page.getByRole('button', { name: /Ayaan/ }).last().click();
  await maya.page.getByRole('menuitemcheckbox', { name: 'May share work with clients' }).click();
  await expect(maya.page.getByText('Ayaan can share with clients.')).toBeVisible();
  await expect(async () => {
    await menuOf(ayaan, text);
    await expect(ayaan.page.getByRole('menuitem', { name: 'Request review' })).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 7000 });
  await ayaan.page.keyboard.press('Escape');

  await maya.page.goto(place.at('/settings/general'));
  await maya.page.getByRole('button', { name: 'Pause sharing' }).click();
  await dialog(maya, 'Pause sharing with clients?').getByRole('button', { name: 'Pause sharing' }).click();
  await expect(maya.page.getByRole('region', { name: 'Sharing with clients' })).toContainText('Paused');
  await expect(async () => {
    await menuOf(ayaan, text);
    await ayaan.page.getByRole('menuitem', { name: 'Request review' }).click();
    await expect(dialog(ayaan, 'Sharing with clients is paused')).toContainText('An owner or admin of this workspace can turn it on again.', { timeout: 500 });
  }).toPass({ timeout: 7000 });
  // Links that are out stop at once, without a word about why to somebody who hasn't shown who they are.
  const guest = await Guest.arrive(browser);
  await guest.page.goto(link);
  await guest.button('Send me a code').click();
  await expect(guest.title).toHaveText('Enter the code');
  await maya.page.getByRole('button', { name: 'Turn it on again' }).click();
  await expect(maya.page.getByRole('region', { name: 'Sharing with clients' })).toContainText('On');
  await query('DELETE FROM rate_counters');
  await guest.enter(link, nora);

  await enter(maya, us);
  await maya.page.getByRole('button', { name: /sola-internal/, expanded: false }).or(maya.page.locator('.room-title')).last().click();
  const details = maya.page.getByRole('dialog');
  await details.getByRole('checkbox', { name: /Work from this channel may go to clients/ }).uncheck();
  await details.getByRole('button', { name: 'Save' }).click();
  await expect(maya.page.getByText('Saved')).toBeVisible();
  await details.getByRole('button', { name: 'Close' }).click();
  await guest.approve();
  await expect(guest.title).toHaveText('This review isn’t available right now');
  await menuOf(maya, text);
  await maya.page.getByRole('menuitem', { name: 'Request review' }).click();
  await dialog(maya, 'Nothing from #sola-internal goes to clients').getByRole('button', { name: 'Turn it on for #sola-internal' }).click();
  await expect(dialog(maya, 'Request a review').getByLabel('Title')).toBeVisible();
  // Whoever had asked here last gets the client and the mailbox offered.
  await expect(dialog(maya, 'Request a review').getByLabel('Their email')).toHaveValue(nora.email);
});

test('clients are renamed, archived and restored, and count towards the plan', async ({ browser }) => {
  const us = await team(browser);
  const { maya, place } = us;
  const nora = new Mailbox('nora');
  const { text } = await ask(maya, us, nora);
  await maya.page.goto(place.at('/reviews'));
  await maya.page.getByRole('button', { name: 'Clients', exact: true }).click();
  await expect(maya.page).toHaveURL(place.at('/reviews/clients'));
  const panel = maya.page.getByRole('region', { name: 'Clients' });
  await expect(panel).toContainText('1 of 20 active');
  await panel.getByRole('button', { name: 'Actions for Sola Drinks' }).click();
  await maya.page.getByRole('menuitem', { name: 'Rename' }).click();
  await dialog(maya, 'Rename Sola Drinks').getByLabel('Name').fill('Sola');
  await dialog(maya, 'Rename Sola Drinks').getByRole('button', { name: 'Rename' }).click();
  await expect(panel.getByText('Sola', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Actions for Sola' }).click();
  await maya.page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(panel).toContainText('0 of 20 active');
  await fits(maya.page, 'the clients');

  await enter(maya, us);
  await menuOf(maya, text);
  await maya.page.getByRole('menuitem', { name: 'Request review' }).click();
  const form = dialog(maya, 'Request a review');
  await expect(form.getByLabel('Client', { exact: true })).toHaveValue('Sola');
  await expect(form).toContainText('This client is archived.');
  await form.getByLabel('Title').fill('Another one');
  await form.getByLabel('Caption').fill('Words');
  await form.getByRole('button', { name: 'Preview' }).click();
  await expect(form.getByRole('alert')).toContainText('This client is archived.');
  await maya.must('PATCH', `/workspaces/${place.id}/projects/${(await maya.must<{ projects: { id: string }[] }>('GET', `/workspaces/${place.id}/projects`)).projects[0]!.id}`, { archived: false });
  await form.getByRole('button', { name: 'Preview' }).click();
  await expect(dialog(maya, 'Check it once more')).toContainText(nora.email);
});

test('without a mail service the app says what is missing instead of offering reviews', async ({ browser }) => {
  const us = await team(browser);
  const { maya, place } = us;
  for (const path of ['bootstrap', 'rooms']) {
    await maya.page.route(`**/api/v1/workspaces/*/${path}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), reviews: { ready: false, action: 0 } } });
    });
  }
  await enter(maya, us);
  await maya.say('Ready for the client');
  await expect(message(maya, 'Ready for the client')).not.toContainText('Sending');
  await menuOf(maya, 'Ready for the client');
  await maya.page.getByRole('menuitem', { name: 'Request review' }).click();
  await expect(dialog(maya, 'Client reviews need email')).toContainText('RESEND_API_KEY');
  await fits(maya.page, 'why reviews are not ready');
  await maya.page.goto(place.at('/reviews'));
  await expect(maya.page.getByRole('heading', { name: 'No client reviews yet' })).toBeVisible();
  await expect(maya.page.getByText('this server can’t send email yet')).toBeVisible();
});

for (const [name, viewport] of [['a phone', { width: 360, height: 740 }], ['a tablet', { width: 768, height: 1024 }], ['a desk', { width: 1440, height: 900 }]] as const) {
  test(`every step fits on ${name} and is readable by assistive technology`, async ({ browser }) => {
    test.setTimeout(90_000);
    const us = await team(browser);
    const { maya, place, roomId } = us;
    const nora = new Mailbox('nora');
    const long = `${'A little sunshine in every sip. '.repeat(12)}https://sola.example/${'a'.repeat(120)}`;
    const { text, request, link } = await ask(maya, us, nora, { caption: long, dueOn: '2027-01-15' });
    await maya.page.setViewportSize(viewport);
    await maya.page.addInitScript((theme) => localStorage.setItem('threadbuz.appearance.v1', JSON.stringify({ theme })), viewport.width === 768 ? 'dark' : 'light');
    await enter(maya, us);
    await menuOf(maya, text);
    await maya.page.getByRole('menuitem', { name: 'Request review' }).click();
    const write = dialog(maya, 'Request a review');
    await expect(write.getByLabel('Their email')).toHaveValue(nora.email);
    await write.getByRole('button', { name: 'Preview' }).click();
    await fits(maya.page, 'the form with something missing');
    await write.locator('input[type=file]').setInputFiles({ name: 'tall.png', mimeType: 'image/png', buffer: await png(900, 2400, '#083') });
    await write.getByLabel('Title').fill('A title that is a good deal longer than most, so that it has to wrap somewhere');
    await write.getByLabel('Caption').fill(long);
    await write.getByRole('button', { name: 'Preview' }).click();
    const check = dialog(maya, 'Check it once more');
    await expect(check.getByRole('button', { name: 'Send for review' })).toBeInViewport();
    await fits(maya.page, 'the last look');
    await check.getByRole('button', { name: 'Keep as draft' }).click();
    await maya.page.goto(place.at(`/reviews/${request.id}`));
    await expect(maya.page.getByRole('region', { name: 'Version 1' })).toBeVisible();
    await fits(maya.page, 'a request');
    await maya.page.goto(place.at('/reviews'));
    await expect(maya.page.getByRole('listitem').filter({ hasText: 'A title that' })).toBeVisible();
    await fits(maya.page, 'the list');
    await maya.page.goto(place.at(`/c/${roomId}`));
    await maya.page.getByRole('tab', { name: 'Reviews' }).click();
    await expect(maya.page.getByRole('listitem').filter({ hasText: WORK.title })).toBeVisible();

    const guest = await Guest.arrive(browser, { viewport });
    await guest.page.goto(link);
    await fits(guest.page, 'the door');
    await guest.enter(link, nora);
    await fits(guest.page, 'the client’s page');
    await guest.button('Request changes').click();
    await fits(guest.page, 'the client’s note');
    await guest.page.getByLabel('Your note for the team').fill('Shorter, please.');
    await guest.confirm('Send to the team');
    await expect(guest.page.getByRole('heading', { name: 'Changes requested for version 1' })).toBeVisible();
    await fits(guest.page, 'the client’s record');
    await maya.page.getByRole('tab', { name: 'Messages' }).click();
    await pill(maya, text).filter({ hasText: 'Changes requested' }).click();
    const detail = dialog(maya, 'Client review');
    await detail.getByRole('button', { name: 'Receipt' }).click();
    await expect(dialog(maya, 'Receipt')).toContainText('Shorter, please.');
    await fits(maya.page, 'the receipt');
  });
}
