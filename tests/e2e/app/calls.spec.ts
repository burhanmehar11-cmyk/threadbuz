/** Calls between real browsers, with a made-up camera and microphone. */
import { expect, test, type Page } from '@playwright/test';
import { admit, fits, sit, studio } from './support.ts';

test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen'] } });
const shot = process.env.SHOTS;
const dock = (page: Page) => page.getByRole('region', { name: /^Call in/ });
/** Pictures that move, not only a line that is there. */
const moving = (page: Page, label: string) =>
  expect.poll(() => page.getByLabel(label, { exact: true }).evaluate((video: HTMLVideoElement) => video.videoWidth > 0 && video.currentTime > 0.2).catch(() => false), { timeout: 15_000 }).toBe(true);

test('three people call each other, show a camera and a screen, and lose nobody', async ({ browser }) => {
  test.setTimeout(90_000);
  const [maya, leo, zoe] = [await sit(browser, 'Maya'), await sit(browser, 'Leo'), await sit(browser, 'Zoe')];
  const place = await studio(maya, 'Calls');
  await admit(maya, place, leo, zoe);
  const { page } = maya;
  await page.goto(place.at('/settings'));
  await page.getByRole('button', { name: 'Turn calls on' }).click();
  await expect(page.getByText('Calls are on.')).toBeVisible();
  await page.goto(place.at(''));
  await leo.page.goto(place.at(''));
  await page.getByRole('button', { name: 'Start a call' }).click();
  await fits(page, 'Start a call');
  await page.getByLabel('Camera on').check();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dock(page).getByText('Waiting for others')).toBeVisible();
  // Leo sees it without doing anything, and comes in with sound only.
  await leo.page.getByRole('button', { name: /^Join call/ }).click();
  await leo.page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(dock(leo.page).getByText('2 people')).toBeVisible();
  await moving(leo.page, 'Maya’s camera');
  await expect(dock(page).getByText('Connecting…')).toHaveCount(0);
  // Zoe follows a link to the call.
  await zoe.page.goto(`${page.url().split('?')[0]}?call=1`);
  await zoe.page.getByRole('button', { name: 'Join', exact: true }).click();
  await moving(zoe.page, 'Maya’s camera');
  await expect(dock(leo.page).getByText('3 people')).toBeVisible();
  await dock(leo.page).getByRole('button', { name: 'Turn the camera on' }).click();
  await moving(page, 'Leo’s camera');
  await moving(zoe.page, 'Leo’s camera');
  await dock(page).getByRole('button', { name: 'Share your screen' }).click();
  await moving(zoe.page, 'Maya’s screen');
  await fits(zoe.page, 'Call');
  if (shot) await zoe.page.screenshot({ path: `${shot}/call.png` });
  await dock(page).getByRole('button', { name: 'Stop sharing your screen' }).click();
  await expect(zoe.page.getByLabel('Maya’s screen')).toHaveCount(0);
  await dock(page).getByRole('button', { name: 'Mute' }).click();
  await expect(dock(leo.page).getByRole('listitem').filter({ hasText: 'Maya' }).getByText(', muted')).toBeAttached();
  // A moment without network, and then on.
  await leo.context.setOffline(true);
  await leo.page.waitForTimeout(1500);
  await leo.context.setOffline(false);
  await moving(leo.page, 'Maya’s camera');
  await expect(dock(leo.page).getByText('Connecting…')).toHaveCount(0, { timeout: 15_000 });
  // The call stays while somebody looks elsewhere. Leaving ends only one's own part.
  await zoe.page.getByRole('button', { name: 'Threads', exact: false }).first().click();
  await expect(dock(zoe.page)).toBeVisible();
  await dock(zoe.page).getByRole('button', { name: 'Leave' }).click();
  await expect(dock(zoe.page)).toHaveCount(0);
  await expect(dock(leo.page).getByText('2 people')).toBeVisible();
  await expect(zoe.page.getByText('Something went wrong')).toHaveCount(0);
});

test('somebody without a microphone still takes part, and records a voice message where there is one', async ({ browser }) => {
  const [maya, leo] = [await sit(browser, 'Maya'), await sit(browser, 'Leo')];
  const place = await studio(maya, 'Voices');
  await admit(maya, place, leo);
  await maya.api('PATCH', `/workspaces/${place.id}`, { callsEnabled: true });
  const { page } = maya;
  await leo.page.goto(place.at(''));
  await page.goto(place.at(''));
  await page.getByRole('button', { name: 'Record a voice message' }).click();
  await expect(page.getByRole('group', { name: 'Recording' }).getByRole('timer')).toHaveText('0:02', { timeout: 9000 });
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const heard = leo.page.getByRole('button', { name: /^Voice message 0:0\d/ });
  await heard.click();
  await expect.poll(() => leo.page.getByLabel('Voice message', { exact: true }).evaluate((audio: HTMLAudioElement) => audio.currentTime > 0.3).catch(() => false)).toBe(true);
  if (shot) await leo.page.screenshot({ path: `${shot}/voice.png` });

  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError'));
  });
  await page.getByRole('button', { name: 'Start a call' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dock(page).getByRole('alert')).toContainText('Your browser doesn’t let this site use the microphone.');
  await expect(dock(page).getByText('Waiting for others')).toBeVisible();
});
