/** Several real people in separate browsers, against the built server, worker and database. */
import { expect, test } from '@playwright/test';
import { admit, query, sit, studio, type Seat, type Studio } from './support.ts';
import { Wire } from './wire.ts';

/** What one person has on the screen, in order. */
const texts = (seat: Seat) => seat.timeline.locator('article .copy').allTextContents();
const banner = (seat: Seat) => seat.page.locator('.banner');
const row = (seat: Seat, name: string) => seat.page.getByRole('navigation', { name: 'Channels and direct messages' }).getByRole('button', { name: new RegExp(`^${name}`) });
async function enter(seat: Seat, place: Studio, roomId = place.generalId): Promise<void> {
  await seat.page.goto(place.at(`/c/${roomId}`));
  await expect(seat.composer).toBeVisible();
}
const stored = (place: Studio, roomId = place.generalId) => query<{ body: string }>('SELECT body FROM messages WHERE workspace_id = $1 AND room_id = $2 ORDER BY created_seq', [place.id, roomId]);

test('two people talk, one loses the network, and nobody loses a message', async ({ browser }) => {
  const [maya, ayaan] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Ayaan')]);
  const place = await studio(maya);
  await admit(maya, place, ayaan);
  const wire = await Wire.on(ayaan.page);
  await Promise.all([enter(maya, place), enter(ayaan, place)]);

  await maya.say('Here’s the first draft.');
  await expect(ayaan.timeline).toContainText('Here’s the first draft.');
  await ayaan.say('Friday works for me.');
  await expect(maya.timeline).toContainText('Friday works for me.');

  await wire.cut();
  await expect(banner(ayaan)).toContainText('You’re offline');
  for (const text of ['Second draft.', 'Third draft.']) await maya.say(text);
  await expect(maya.timeline).toContainText('Third draft.');
  // Her own messages may still be moving the list. The buttons belong to the message under the pointer.
  await expect(async () => {
    await maya.timeline.getByText('Here’s the first draft.').hover();
    await maya.timeline.locator('article', { hasText: 'Here’s the first draft.' }).getByRole('button', { name: 'More actions' }).click({ timeout: 1000 });
  }).toPass();
  await maya.page.getByRole('menuitem', { name: 'Edit message' }).click();
  await maya.page.getByRole('textbox', { name: 'Edit message' }).fill('Here’s the corrected first draft.');
  await maya.page.keyboard.press('Enter');
  await expect(maya.timeline).toContainText('Here’s the corrected first draft.');

  await ayaan.say('Written on the train.');
  await expect(ayaan.timeline.locator('article', { hasText: 'Written on the train.' })).toContainText('Sending…');
  await expect(ayaan.timeline).not.toContainText('Second draft.');
  expect((await stored(place)).map((message) => message.body)).not.toContain('Written on the train.');

  await wire.mend();
  await expect(banner(ayaan)).toHaveCount(0);
  await expect(maya.timeline).toContainText('Written on the train.');
  await expect(ayaan.timeline).toContainText('Third draft.');
  await expect(ayaan.timeline).toContainText('Here’s the corrected first draft.');
  await expect(ayaan.timeline).not.toContainText('Sending…');
  await expect.poll(() => texts(ayaan)).toEqual(await texts(maya));
  // One copy of everything, in the order the server gave it, also after loading the page again.
  expect((await texts(maya)).map((text) => text.replace(' (edited)', ''))).toEqual((await stored(place)).map((message) => message.body));
  await ayaan.page.reload();
  await expect.poll(() => texts(ayaan)).toEqual(await texts(maya));
});

/** The server answers, but its database is away. The integration tests check against a real outage that it says this. */
async function trouble(seat: Seat): Promise<() => Promise<void>> {
  const body = JSON.stringify({ error: { code: 'unavailable', message: 'The service is temporarily unavailable. Try again shortly.' } });
  await seat.page.route('**/api/v1/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body }));
  return () => seat.page.unroute('**/api/v1/**');
}

test('when the server is in trouble, the page says so, keeps what was written and goes on by itself', async ({ browser }) => {
  const [maya, ayaan] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Ayaan')]);
  const place = await studio(maya);
  await admit(maya, place, ayaan);
  const design = await maya.must<{ roomId: string }>('POST', `/workspaces/${place.id}/rooms`, { kind: 'public', name: 'design', memberIds: [ayaan.who.id] });
  await maya.must('POST', `/workspaces/${place.id}/rooms/${design.roomId}/messages`, { clientMessageId: crypto.randomUUID(), body: 'The logo is final.' });
  await ayaan.page.clock.install();
  await Promise.all([enter(maya, place), enter(ayaan, place)]);

  const over = await trouble(ayaan);
  await ayaan.say('Written during the outage.');
  await expect(banner(ayaan)).toContainText('ThreadBuz is having trouble. Your messages will send as soon as it’s back.');
  await expect(ayaan.timeline.locator('article', { hasText: 'Written during the outage.' })).toContainText('Sending…');
  await row(ayaan, 'design').click();
  await expect(ayaan.page.getByRole('alert')).toContainText('ThreadBuz is having trouble. It opens as soon as that’s over. Nothing you wrote was lost.');

  await over();
  await ayaan.page.clock.runFor(12_000);
  await expect(banner(ayaan)).toHaveCount(0);
  await expect(ayaan.timeline).toContainText('The logo is final.');
  await expect(maya.timeline).toContainText('Written during the outage.');
  expect((await stored(place)).map((message) => message.body)).toEqual(['Written during the outage.']);
});

test('a page that was opened during an outage opens by itself afterwards', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya);
  const over = await trouble(maya);
  await maya.page.clock.install();
  await maya.page.goto(place.at(`/c/${place.generalId}`));
  await expect(maya.page.getByRole('heading', { name: 'Can’t connect' })).toBeVisible();
  await over();
  await maya.page.clock.runFor(7000);
  await expect(maya.composer).toBeVisible();
});

test('without a live connection, messages still arrive', async ({ browser }) => {
  // The page first tries for twelve seconds to get the live connection back.
  test.slow();
  const [maya, ayaan] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Ayaan')]);
  const place = await studio(maya);
  await admit(maya, place, ayaan);
  const wire = await Wire.on(ayaan.page);
  await Promise.all([enter(maya, place), enter(ayaan, place)]);
  await wire.dropSocket();
  await maya.say('Sent while the socket is blocked.');
  await expect(ayaan.timeline).toContainText('Sent while the socket is blocked.', { timeout: 25_000 });
  await expect(banner(ayaan)).toContainText('New messages still arrive every few seconds.', { timeout: 20_000 });
  await ayaan.say('And I can answer.');
  await expect(maya.timeline).toContainText('And I can answer.');
  wire.allowSocket();
  await ayaan.page.getByRole('button', { name: 'Try now' }).click();
  await expect(banner(ayaan)).toHaveCount(0);
  await maya.say('Live again.');
  await expect(ayaan.timeline).toContainText('Live again.', { timeout: 2000 });
});

test('a message whose confirmation got lost is not sent twice', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya);
  const wire = await Wire.on(maya.page);
  await enter(maya, place);
  // The server gets each request, but its answer never reaches the page.
  let toLose = 1;
  let sent = 0;
  await maya.page.route('**/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent++;
    if (toLose-- <= 0) return route.fallback();
    await route.fetch();
    await route.abort('connectionreset');
  });
  const once = async (text: string) => {
    await expect(maya.timeline.locator('article', { hasText: text })).toHaveCount(1);
    await expect(maya.timeline).not.toContainText('Sending…');
    expect((await stored(place)).filter((message) => message.body === text)).toHaveLength(1);
  };
  // The live connection already proves that it arrived.
  await maya.say('Lost answer, live connection.');
  await expect.poll(() => sent).toBe(1);
  await once('Lost answer, live connection.');
  expect(sent).toBe(1);

  // Without it, and with every other answer lost too, the page has to send again. The server recognises the repeat.
  await wire.dropSocket();
  await maya.page.route('**/events?*', (route) => (sent < 3 ? route.abort('connectionreset') : route.fallback()));
  [toLose, sent] = [2, 0];
  await maya.say('Lost answer, twice.');
  await expect.poll(() => sent).toBe(3);
  await once('Lost answer, twice.');
  wire.allowSocket();
  await maya.page.reload();
  await expect(maya.composer).toBeVisible();
  for (const text of ['Lost answer, live connection.', 'Lost answer, twice.']) await once(text);
});

test('reading on one device counts on the other', async ({ browser }) => {
  const [maya, laptop] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Ayaan')]);
  const place = await studio(maya);
  await admit(maya, place, laptop);
  const phone = await sit(browser, laptop.who);
  const { roomId } = await maya.must<{ roomId: string }>('POST', `/workspaces/${place.id}/rooms`, { kind: 'private', name: 'budget', memberIds: [laptop.who.id] });
  await Promise.all([enter(maya, place, roomId), enter(laptop, place), enter(phone, place)]);
  await maya.say('The number is final.');
  await Promise.all([laptop, phone].map((seat) => expect(row(seat, 'budget')).toContainText('1 unread')));
  await row(laptop, 'budget').click();
  await expect(laptop.timeline).toContainText('The number is final.');
  await expect(row(phone, 'budget')).not.toContainText('unread');
});

test('a removed member and a stranger get nothing', async ({ browser }) => {
  const [owner, leo, eve] = await Promise.all([sit(browser, 'Owner'), sit(browser, 'Leo'), sit(browser, 'Eve')]);
  const place = await studio(owner, 'Quiet Studio');
  await admit(owner, place, leo);
  const elsewhere = await studio(eve, 'Another Studio');
  const { roomId } = await owner.must<{ roomId: string }>('POST', `/workspaces/${place.id}/rooms`, { kind: 'private', name: 'sola-budget', memberIds: [leo.who.id] });
  await Promise.all([enter(owner, place, roomId), enter(leo, place, roomId), enter(eve, elsewhere)]);
  await owner.say('Secret phrase: marmalade.');
  await expect(leo.timeline).toContainText('marmalade');
  const [message] = await query<{ id: string }>('SELECT id FROM messages WHERE room_id = $1 AND body LIKE $2', [roomId, '%marmalade%']);

  // Every address a person could know or guess, asked by someone from another team.
  const addresses = ['/bootstrap', '/rooms', '/members', `/rooms/${roomId}`, `/rooms/${roomId}/messages`, `/rooms/${roomId}/events?after=0`, `/messages/${message!.id}`, `/messages/${message!.id}/thread`];
  const ask = async (seat: Seat) => Promise.all(addresses.map(async (path) => {
    const { status, body } = await seat.api('GET', `/workspaces/${place.id}${path}`);
    return `${path.split('?')[0]!.replace(/[0-9a-f-]{36}/g, ':id')} ${status}${/marmalade|Quiet|sola-budget|Owner/.test(JSON.stringify(body)) ? ' LEAK' : ''}`;
  }));
  const nothing = addresses.map((path) => `${path.split('?')[0]!.replace(/[0-9a-f-]{36}/g, ':id')} 404`);
  expect(await ask(eve)).toEqual(nothing);
  await eve.page.goto(place.at(`/c/${roomId}`));
  await expect(eve.page.getByRole('heading', { name: 'This workspace isn’t available' })).toBeVisible();
  await expect(eve.page.locator('body')).not.toContainText(/marmalade|Quiet Studio/);

  // Leo has the room open. The moment he is removed it closes, without a reload.
  await owner.must('DELETE', `/workspaces/${place.id}/members/${leo.who.id}`);
  await expect(leo.page.getByRole('heading', { name: 'This workspace isn’t available' })).toBeVisible();
  await expect(leo.page.locator('body')).not.toContainText(/marmalade|sola-budget/);
  await owner.say('He can’t see this either.');
  await expect(owner.timeline).toContainText('He can’t see this either.');
  expect(await ask(leo)).toEqual(nothing);
  expect((await leo.api('POST', `/workspaces/${place.id}/rooms/${roomId}/messages`, { clientMessageId: crypto.randomUUID(), body: 'Let me in' })).status).toBe(404);
  await leo.page.reload();
  await expect(leo.page.getByRole('heading', { name: 'This workspace isn’t available' })).toBeVisible();
  // Nothing he saw stays in the browser.
  expect(await leo.page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).not.toMatch(/marmalade/);
});

test('a suspended member is locked out at once, and back in without reloading', async ({ browser }) => {
  const [owner, leo] = await Promise.all([sit(browser, 'Owner'), sit(browser, 'Leo')]);
  const place = await studio(owner);
  await admit(owner, place, leo);
  const wire = await Wire.on(leo.page);
  await Promise.all([enter(owner, place), enter(leo, place)]);
  await owner.say('Before the break.');
  await expect(leo.timeline).toContainText('Before the break.');
  await owner.must('PATCH', `/workspaces/${place.id}/members/${leo.who.id}`, { status: 'suspended' });
  await expect(leo.page.getByRole('heading', { name: 'This workspace isn’t available' })).toBeVisible();
  await expect.poll(() => wire.connections).toBe(0);

  await owner.must('PATCH', `/workspaces/${place.id}/members/${leo.who.id}`, { status: 'active' });
  await expect(async () => {
    // Coming back to the tab is what makes the page ask again.
    await leo.page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(leo.timeline).toContainText('Before the break.', { timeout: 500 });
  }).toPass();
  await expect.poll(() => wire.connections).toBe(1);
  await owner.say('Welcome back.');
  await expect(leo.timeline).toContainText('Welcome back.', { timeout: 2000 });
});

test('where connections cost money, an empty workspace hangs up and wakes with the first movement', async ({ browser }) => {
  const [maya, ayaan] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Ayaan')]);
  const place = await studio(maya);
  await admit(maya, place, ayaan);
  const write = (body: string) => maya.must('POST', `/workspaces/${place.id}/rooms/${place.generalId}/messages`, { clientMessageId: crypto.randomUUID(), body });
  // This server never asks for it; one on a host that suspends does. Hours pass in seconds here, so the page must
  // not take the missing heartbeat for a broken connection.
  const wire = await Wire.on(ayaan.page, (text) => text.replace('"restMs":null', '"restMs":300000').replace(/"pingTimeout":\d+/, '"pingTimeout":2000000000'));
  await ayaan.page.clock.install();
  await enter(ayaan, place);
  await wire.told('"restMs":null');

  // He leaves the tab open. For the first five minutes he counts as here, and the connection stays for five more.
  await ayaan.page.clock.runFor('05:05');
  await wire.told(/"presence".*"online":\[\]/);
  expect(await query('SELECT active FROM presence WHERE workspace_id = $1', [place.id])).toEqual([{ active: false }]);
  await ayaan.page.clock.runFor('04:00');
  expect(wire.connections).toBe(1);
  await expect(banner(ayaan)).toHaveCount(0);
  await ayaan.page.clock.runFor('01:30');
  await expect(banner(ayaan)).toContainText('Updates are paused');
  await expect.poll(() => wire.connections).toBe(0);

  await write('Written while he was out.');
  await ayaan.page.clock.runFor('02:00');
  await expect(ayaan.timeline).not.toContainText('Written while he was out.');
  // A quarter of an hour later the page looks once, without connecting.
  await ayaan.page.clock.runFor('14:00');
  await expect(ayaan.timeline).toContainText('Written while he was out.');
  await expect(banner(ayaan)).toContainText('Updates are paused');
  expect(wire.attempts).toBe(1);

  await write('Written just before he returned.');
  await ayaan.page.mouse.move(300, 300);
  await ayaan.page.mouse.move(340, 330);
  await expect(banner(ayaan)).toHaveCount(0);
  await expect(ayaan.timeline).toContainText('Written just before he returned.');
  await expect.poll(() => wire.connections).toBe(1);
});
