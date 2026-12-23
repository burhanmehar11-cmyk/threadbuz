/** Reactions, pins, saved messages, mentions and followed threads, each seen from more than one browser. */
import { expect, test, type Page } from '@playwright/test';
import { admit, fits, sit, studio, type Seat, type Studio } from './support.ts';

async function enter(seat: Seat, place: Studio, path = `/c/${place.generalId}`): Promise<void> {
  await seat.page.goto(place.at(path));
  await expect(seat.composer.first()).toBeVisible();
}
const line = (seat: Seat, text: string) => seat.timeline.locator('.message').filter({ hasText: text });
async function choose(seat: Seat, text: string, item: string): Promise<void> {
  await line(seat, text).hover();
  await line(seat, text).getByRole('button', { name: 'More actions' }).click();
  await seat.page.getByRole('menuitem', { name: item }).click();
}
const post = (seat: Seat, place: Studio, body: string, more: object = {}) =>
  seat.must<{ messageId: string }>('POST', `/workspaces/${place.id}/rooms/${place.generalId}/messages`, { clientMessageId: crypto.randomUUID(), body, ...more });
const section = (page: Page, name: string) => page.getByRole('navigation', { name: 'Workspace', exact: true }).getByRole('button', { name: new RegExp(`^${name}`) });
const title = (seat: Seat, name: string) => expect(seat.page.getByRole('heading', { level: 1 })).toHaveText(name);

test('a reaction reaches everyone once, however often two browsers send it', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya);
  await admit(maya, place, zoe);
  const second = await sit(browser, maya.who);
  await Promise.all([maya, second, zoe].map((seat) => enter(seat, place)));
  await zoe.say('The crop is ready.');
  await line(maya, 'The crop is ready.').hover();
  await line(maya, 'The crop is ready.').getByRole('button', { name: 'Add reaction' }).click();
  await maya.page.getByRole('dialog', { name: 'Add a reaction' }).getByText('👍', { exact: true }).first().click();
  const pill = (seat: Seat) => line(seat, 'The crop is ready.').getByRole('button', { name: /^👍/ });
  await expect(pill(zoe)).toHaveAccessibleName('👍 1: Maya. React with this');
  await expect(pill(second)).toHaveAccessibleName('👍 1: You. Remove your reaction');
  // The same person twice, from two browsers at the same moment, is still one person.
  const id = await line(maya, 'The crop is ready.').getAttribute('data-message');
  await Promise.all([maya, second].map((seat) => seat.must('PUT', `/workspaces/${place.id}/messages/${id}/reactions/${encodeURIComponent('👍')}`)));
  await pill(zoe).click();
  await expect(pill(maya)).toHaveAccessibleName('👍 2: You and Zoe. Remove your reaction');
  await pill(maya).click();
  await expect(pill(second)).toHaveAccessibleName('👍 1: Zoe. React with this');
  await zoe.page.reload();
  await expect(pill(zoe)).toHaveAccessibleName('👍 1: You. Remove your reaction');
});

test('keeps pins for everyone and saved messages for one person', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya);
  await admit(maya, place, zoe);
  await Promise.all([maya, zoe].map((seat) => enter(seat, place)));
  await maya.say('Print deadline is Thursday noon.');
  await choose(zoe, 'Print deadline', 'Pin to conversation');
  await maya.page.getByRole('tab', { name: 'Pins' }).click();
  await expect(maya.page.getByRole('listitem').filter({ hasText: 'Print deadline' })).toContainText('Pinned by Zoe');
  await maya.page.getByRole('button', { name: 'Unpin from conversation' }).click();
  await expect(maya.page.getByText('Nothing pinned')).toBeVisible();
  await maya.page.getByRole('tab', { name: 'Messages' }).click();

  await choose(zoe, 'Print deadline', 'Save for later');
  await expect(line(zoe, 'Print deadline')).toContainText('Saved for later');
  await expect(line(maya, 'Print deadline')).not.toContainText('Saved for later');
  await section(zoe.page, 'Later').click();
  await title(zoe, 'Later');
  const entry = zoe.page.getByRole('listitem').filter({ hasText: 'Print deadline' });
  await fits(zoe.page, 'Later');
  await entry.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(zoe.page.getByText('Nothing saved')).toBeVisible();
  await zoe.page.getByRole('button', { name: 'Undo' }).click();
  await expect(entry).toBeVisible();
  await entry.getByRole('button', { name: 'Done', exact: true }).click();
  await zoe.page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Done' }).click();
  await expect(entry).toContainText('Done');
  await entry.getByRole('button', { name: /Print deadline/ }).click();
  await expect(line(zoe, 'Print deadline')).toBeVisible();
  // Maya deletes it. It must not live on in anybody's list.
  await choose(maya, 'Print deadline', 'Delete message');
  await maya.page.getByRole('dialog').getByRole('button', { name: /^Delete/ }).click();
  await expect(maya.timeline).not.toContainText('Print deadline');
  await zoe.page.goto(place.at('/later?show=done'));
  await expect(zoe.page.getByText('Nothing done yet')).toBeVisible();
});

test('tells people what concerns them, and nothing twice', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya);
  await admit(maya, place, zoe);
  await enter(maya, place);
  await zoe.page.goto(place.at('/later'));
  await title(zoe, 'Later');
  await maya.composer.fill('@Zo');
  await maya.composer.press('Enter');
  await maya.composer.pressSequentially('can you check the label?');
  await maya.composer.press('Enter');
  await expect(section(zoe.page, 'Activity')).toHaveAccessibleName(/1 unread/);
  await section(zoe.page, 'Activity').click();
  const mention = zoe.page.getByRole('listitem').filter({ hasText: 'Maya mentioned you' });
  await expect(mention).toContainText('can you check the label?');
  await fits(zoe.page, 'Activity');
  await mention.getByRole('button', { name: /can you check/ }).click();
  await expect(line(zoe, 'can you check the label?')).toBeVisible();
  await expect(section(zoe.page, 'Activity')).toHaveAccessibleName('Activity');

  // An answer in the thread she wrote in, although she looks elsewhere.
  const root = (await line(zoe, 'can you check the label?').getAttribute('data-message'))!;
  await post(zoe, place, 'On it.', { rootId: root });
  await zoe.page.goto(place.at('/activity'));
  await post(maya, place, 'Thank you!', { rootId: root });
  const reply = zoe.page.getByRole('listitem').filter({ hasText: 'Maya replied' });
  await expect(reply).toContainText('Thank you!');
  await zoe.page.getByRole('button', { name: /^Threads/ }).first().click();
  await title(zoe, 'Threads');
  await expect(zoe.page.getByText('1 new')).toBeVisible();
  await fits(zoe.page, 'Threads');
  await zoe.page.getByRole('button', { name: /Thank you!/ }).click();
  await expect(zoe.page.getByRole('complementary').getByText('Thank you!')).toBeVisible();
  await expect(zoe.page).toHaveTitle(/^(?!\()/);
  // She turns the thread off. The next answer is not for her.
  await zoe.page.getByRole('button', { name: /You hear about new replies/ }).click();
  await expect(zoe.page.getByText('You won’t hear about new replies here.')).toBeVisible();
  await zoe.page.goto(place.at('/activity'));
  await post(maya, place, 'One more thing.', { rootId: root });
  await post(maya, place, 'Lunch?');
  await expect(zoe.page.getByRole('navigation', { name: 'Channels and direct messages' }).getByRole('button', { name: /^general/ })).toContainText('1');
  await expect(section(zoe.page, 'Activity')).toHaveAccessibleName('Activity');

  // Clearing, taking it back, reading everything.
  await expect(reply).toBeVisible();
  await reply.getByRole('button', { name: 'Remove from activity' }).click();
  await expect(reply).toBeHidden();
  await zoe.page.getByRole('button', { name: 'Undo' }).click();
  await expect(reply).toBeVisible();
  await reply.getByRole('button', { name: 'Mark as unread' }).click();
  await expect(section(zoe.page, 'Activity')).toHaveAccessibleName(/1 unread/);
  await zoe.page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(zoe.page.getByText('You’re all caught up.')).toBeVisible();
  await expect(section(zoe.page, 'Activity')).toHaveAccessibleName('Activity');
});

test('says when somebody who is named is not in the channel, and adds them', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya);
  await admit(maya, place, zoe);
  const { roomId } = await maya.must<{ roomId: string }>('POST', `/workspaces/${place.id}/rooms`, { kind: 'private', name: 'labels', memberIds: [] });
  await zoe.page.goto(place.at('/activity'));
  await enter(maya, place, `/c/${roomId}`);
  await maya.composer.fill('@Zo');
  await maya.composer.press('Enter');
  await maya.composer.pressSequentially('has the files');
  await maya.composer.press('Enter');
  await expect(maya.page.getByText(/Zoe isn’t in .*labels and won’t be notified/)).toBeVisible();
  await expect(section(zoe.page, 'Activity')).toHaveAccessibleName('Activity');
  await maya.page.getByRole('button', { name: 'Add to channel' }).click();
  await expect(maya.page.getByText(/Zoe was added to/)).toBeVisible();
  await expect(zoe.page.getByRole('listitem').filter({ hasText: 'has the files' })).toContainText('Maya mentioned you');
});

test('lists direct messages and drafts, and a draft can come back', async ({ browser }) => {
  const [maya, zoe] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Zoe')]);
  const place = await studio(maya);
  await admit(maya, place, zoe);
  const { roomId } = await zoe.must<{ roomId: string }>('POST', `/workspaces/${place.id}/dms`, { userId: maya.who.id });
  await maya.page.goto(place.at('/dms'));
  await title(maya, 'Direct messages');
  await zoe.must('POST', `/workspaces/${place.id}/rooms/${roomId}/messages`, { clientMessageId: crypto.randomUUID(), body: 'Are you around?' });
  await expect(section(maya.page, 'DMs')).toHaveAccessibleName(/1 unread/);
  await fits(maya.page, 'Direct messages');
  await maya.page.getByRole('listitem').getByRole('button', { name: /Are you around/ }).click();
  await expect(maya.timeline).toContainText('Are you around?');
  await expect(section(maya.page, 'DMs')).toHaveAccessibleName('DMs');
  await maya.composer.fill('Give me ten');
  await maya.page.getByRole('button', { name: /^Drafts/ }).click();
  await title(maya, 'Drafts');
  const draft = maya.page.getByRole('listitem').filter({ hasText: 'Give me ten' });
  await fits(maya.page, 'Drafts');
  await draft.getByRole('button', { name: 'Delete draft' }).click();
  await expect(maya.page.getByText('No drafts')).toBeVisible();
  await maya.page.getByRole('button', { name: 'Undo' }).click();
  await draft.getByRole('button', { name: /Give me ten/ }).click();
  await expect(maya.composer).toHaveValue('Give me ten');
});
