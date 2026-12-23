/** What people show of themselves, what reaches them while they look elsewhere, and doing it all from the keyboard. */
import { expect, test } from '@playwright/test';
import { admit, fits, sit, studio, type Seat } from './support.ts';

const line = (seat: Seat, text: string) => seat.timeline.locator('.message').filter({ hasText: text });
const you = async (seat: Seat, item: RegExp | string) => {
  await seat.page.getByRole('button', { name: /Profile and status$/ }).click();
  await seat.page.getByRole('menuitem', { name: item }).click();
};

test('notifies somebody who looks elsewhere, once, and stays silent about muted conversations', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya);
  await admit(maya, place, zoe);
  await zoe.context.addInitScript(() => {
    const shown: { title: string; body: string; tag: string }[] = [];
    let permission = 'default';
    class Notice {
      static get permission() { return permission; }
      static requestPermission() { permission = 'granted'; return Promise.resolve(permission); }
      onclick: (() => void) | null = null;
      constructor(title: string, options: { body: string; tag: string }) {
        shown.push({ title, body: options.body, tag: options.tag });
        Object.assign(window, { lastNotice: this });
      }
      close() {}
    }
    Object.assign(window, { Notification: Notice, shown });
  });
  const shown = () => zoe.page.evaluate(() => (window as unknown as { shown: { title: string; body: string }[] }).shown);
  const { roomId } = await maya.must<{ roomId: string }>('POST', `/workspaces/${place.id}/dms`, { userId: zoe.who.id });
  const tell = (body: string, room = roomId) => maya.must('POST', `/workspaces/${place.id}/rooms/${room}/messages`, { clientMessageId: crypto.randomUUID(), body });
  await zoe.page.goto(place.at(`/c/${place.generalId}`));
  await you(zoe, 'Preferences');
  await zoe.page.getByLabel(/Tell me about new messages/).check();
  await zoe.page.getByLabel('Quiet hours').check();
  await fits(zoe.page, 'Preferences');
  await zoe.page.getByLabel('Quiet hours').uncheck();
  await zoe.page.keyboard.press('Escape');

  // While somebody looks at the page, the page itself is enough. What was there before that is no news either.
  await tell('While you are here');
  await expect(zoe.page.getByRole('navigation', { name: 'Channels and direct messages' }).getByRole('button', { name: /^Maya/ })).toContainText('1');
  expect(await shown()).toEqual([]);
  await zoe.page.evaluate(() => { document.hasFocus = () => false; });
  const asked = () => zoe.page.waitForResponse((response) => response.url().includes('/alerts'));
  let answer = asked();
  await tell('The first only marks where to begin');
  await answer;
  await tell('Can you look at the proof?');
  await expect.poll(shown).toEqual([{ title: 'Maya', body: 'Can you look at the proof?', tag: `${place.id}:${roomId}` }]);
  answer = asked();
  await tell('Not for you in particular', place.generalId);
  await answer;
  await zoe.must('PATCH', `/workspaces/${place.id}/rooms/${roomId}/preferences`, { muted: true });
  answer = asked();
  await tell('Into a muted conversation');
  await answer;
  expect(await shown()).toHaveLength(1);
  await zoe.page.evaluate(() => (window as unknown as { lastNotice: { onclick: () => void } }).lastNotice.onclick());
  await expect(zoe.page).toHaveURL(new RegExp(`/c/${roomId}`));
  await expect(line(zoe, 'Can you look at the proof?')).toBeVisible();
});

test('shows a status, a time zone and a picture to colleagues', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya);
  await admit(maya, place, zoe);
  await Promise.all([maya, zoe].map((seat) => seat.page.goto(place.at(`/c/${place.generalId}`))));
  await maya.say('Good morning.');
  await you(maya, 'Set a status');
  await maya.page.getByRole('button', { name: /On holiday/ }).click();
  await maya.page.getByLabel('Clear it').selectOption({ label: 'This week' });
  await fits(maya.page, 'Status');
  await maya.page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(line(zoe, 'Good morning.').getByTitle('On holiday')).toBeVisible();

  await you(maya, 'Your profile');
  await maya.page.getByLabel('Time zone').selectOption('Asia/Tokyo');
  await maya.page.getByRole('button', { name: 'Save', exact: true }).click();
  const picture = await maya.page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 900, height: 600 });
    const paper = canvas.getContext('2d')!;
    paper.fillStyle = '#ff7a59';
    paper.fillRect(0, 0, 900, 600);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await maya.page.getByLabel('Your picture').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') });
  await expect(maya.page.getByText('Your picture is changed.')).toBeVisible();
  await fits(maya.page, 'Profile');
  const portrait = line(zoe, 'Good morning.').locator('.avatar img');
  await expect(portrait).toHaveAttribute('src', /avatar\?v=/);
  await expect.poll(() => portrait.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(192);
  await line(zoe, 'Good morning.').getByRole('button', { name: 'Maya', exact: true }).click();
  await expect(zoe.page.getByRole('dialog')).toContainText('On holiday until');
  await expect(zoe.page.getByRole('dialog')).toContainText('local time');
  await you(maya, /On holiday/);
  await maya.page.getByRole('button', { name: 'Clear status' }).click();
  await expect(zoe.page.getByRole('dialog')).not.toContainText('On holiday');
});

test('puts messages aside as unread in one browser and never on another', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya);
  await admit(maya, place, zoe);
  const { roomId } = await maya.must<{ roomId: string }>('POST', `/workspaces/${place.id}/rooms`, { kind: 'public', name: 'aside', memberIds: [zoe.who.id] });
  const second = await sit(browser, zoe.who);
  await maya.page.goto(place.at(`/c/${roomId}`));
  await zoe.page.goto(place.at(`/c/${roomId}`));
  for (const text of ['First thing', 'Second thing']) await maya.say(text);
  await expect(line(zoe, 'Second thing')).toBeVisible();
  await line(zoe, 'Second thing').focus();
  await zoe.page.keyboard.press('u');
  await expect(zoe.timeline.getByRole('separator', { name: 'New messages' })).toBeVisible();
  await zoe.page.goto(place.at(`/c/${place.generalId}`));
  const channel = (seat: Seat) => seat.page.getByRole('navigation', { name: 'Channels and direct messages' }).locator(`[data-room="${roomId}"]`);
  await expect(channel(zoe)).toHaveClass(/unread/);
  await second.page.goto(place.at(`/c/${place.generalId}`));
  await expect(channel(second)).not.toHaveClass(/unread/);
  await zoe.page.reload();
  await channel(zoe).click();
  await expect(zoe.timeline.getByRole('separator', { name: 'New messages' })).toBeVisible();
  await zoe.page.goto(place.at(`/c/${place.generalId}`));
  await expect(channel(zoe)).not.toHaveClass(/unread/);
});

test('every command for a message works without a pointer', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya);
  await maya.page.goto(place.at(`/c/${place.generalId}`));
  const keys = maya.page.keyboard;
  await maya.say('One');
  await maya.say('Two');
  await expect(maya.timeline.locator('.message.pending')).toHaveCount(0);
  await maya.timeline.focus();
  await keys.press('ArrowUp');
  await expect(line(maya, 'Two')).toBeFocused();
  await keys.press('ArrowUp');
  await expect(line(maya, 'One')).toBeFocused();
  await keys.press('p');
  await expect(line(maya, 'One')).toContainText('Pinned');
  await keys.press('a');
  await expect(line(maya, 'One')).toContainText('Saved for later');
  await keys.press('r');
  await maya.page.getByRole('dialog', { name: 'Add a reaction' }).getByText('👍', { exact: true }).first().press('Enter');
  await expect(line(maya, 'One').getByRole('button', { name: /^👍 1/ })).toBeVisible();
  await line(maya, 'One').focus();
  await keys.press('e');
  await maya.page.getByRole('textbox', { name: /Edit/ }).fill('One, changed');
  await keys.press('Enter');
  await expect(line(maya, 'One, changed')).toContainText('(edited)');
  await line(maya, 'One, changed').focus();
  await keys.press('t');
  await expect(maya.page.getByRole('textbox', { name: /^Reply/ })).toBeFocused();
  await keys.press('Escape');
  await line(maya, 'Two').focus();
  await keys.press('Shift+F10');
  await expect(maya.page.getByRole('menuitem', { name: 'Delete message' })).toBeVisible();
  await keys.press('Escape');
  await line(maya, 'Two').focus();
  await keys.press('Delete');
  await maya.page.getByRole('dialog').getByRole('button', { name: 'Delete' }).press('Enter');
  await expect(maya.timeline).toContainText('This message was deleted.');
});
