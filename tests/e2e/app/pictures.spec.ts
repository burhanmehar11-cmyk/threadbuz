/** Pictures on their way from one person's computer to another's, against the built server and its file store. */
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator } from '@playwright/test';
import sharp from 'sharp';
import { admit, fits, query, sit, studio, type Seat, type Studio } from './support.ts';

const drawing = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } });
const png = async (name: string, width = 640, height = 400, background = '#f60') => ({ name, mimeType: 'image/png', buffer: await drawing(width, height, background).png().toBuffer() });
/** Grain takes more space than anything else, so few pixels are enough for a large file. */
const photo = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 50 } } }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();

async function enter(seat: Seat, place: Studio): Promise<void> {
  await seat.page.goto(place.at(`/c/${place.generalId}`));
  await expect(seat.composer).toBeVisible();
}
const attach = (seat: Seat, ...files: { name: string; mimeType: string; buffer: Buffer }[]) => seat.page.locator('.main input[type=file]').setInputFiles(files);
const attached = (seat: Seat) => seat.page.getByRole('list', { name: 'Attached pictures' }).getByRole('listitem');
const send = (seat: Seat) => seat.page.getByRole('button', { name: 'Send', exact: true });
const picture = (seat: Seat, name: string) => seat.timeline.getByRole('button', { name: `Open ${name}` });
const viewer = (seat: Seat) => seat.page.getByRole('dialog');
/** Whether the browser really has the picture, and not only a place for it. */
const width = (image: Locator) => image.evaluate((node: HTMLImageElement) => node.naturalWidth);
async function team(browser: Parameters<typeof sit>[0]): Promise<{ maya: Seat; ayaan: Seat; place: Studio }> {
  const [maya, ayaan] = await Promise.all([sit(browser, 'Maya'), sit(browser, 'Ayaan')]);
  const place = await studio(maya);
  await admit(maya, place, ayaan);
  await Promise.all([enter(maya, place), enter(ayaan, place)]);
  return { maya, ayaan, place };
}

test('pictures arrive with their message, open in full and are found again', async ({ browser }) => {
  const { maya, ayaan, place } = await team(browser);
  await attach(maya, await png('hero.png', 2400, 1350), await png('portrait.png', 800, 1200, '#083'));
  await expect(attached(maya)).toHaveCount(2);
  await expect(send(maya)).toBeEnabled();
  await fits(maya.page, 'pictures waiting to be sent');
  await maya.say('Two options for Friday.');
  await expect(attached(maya)).toHaveCount(0);

  const message = ayaan.timeline.locator('article', { hasText: 'Two options for Friday.' });
  await expect(message.getByRole('button', { name: /^Open / })).toHaveCount(2);
  // The conversation loads the small copy.
  await expect.poll(() => width(picture(ayaan, 'hero.png').getByRole('img'))).toBe(960);
  await fits(ayaan.page, 'a message with pictures');

  await picture(ayaan, 'hero.png').click();
  const full = viewer(ayaan).getByRole('img', { name: 'hero.png' });
  await expect.poll(() => width(full)).toBe(2400);
  await expect(full).toBeInViewport({ ratio: 1 });
  await expect(viewer(ayaan)).toContainText('2400 × 1350');
  await fits(ayaan.page, 'the viewer');
  await viewer(ayaan).getByRole('button', { name: 'Real size' }).click();
  await expect.poll(async () => (await full.boundingBox())!.width).toBe(2400);
  await viewer(ayaan).getByRole('button', { name: 'Fit to window' }).click();
  await ayaan.page.keyboard.press('ArrowRight');
  await expect(viewer(ayaan).getByRole('img', { name: 'portrait.png' })).toBeVisible();
  await expect(viewer(ayaan)).toContainText('2 of 2');
  const saving = ayaan.page.waitForEvent('download');
  await viewer(ayaan).getByRole('link', { name: 'Download' }).click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe('portrait.png');
  expect(await sharp(await readFile(await saved.path())).metadata()).toMatchObject({ format: 'png', width: 800, height: 1200 });
  await ayaan.page.keyboard.press('Escape');
  await expect(viewer(ayaan)).toHaveCount(0);
  await expect(picture(ayaan, 'hero.png')).toBeFocused();

  await ayaan.page.getByRole('tab', { name: 'Files' }).click();
  const files = ayaan.page.locator('.files li');
  await expect(files).toHaveCount(2);
  await fits(ayaan.page, 'the files of a conversation');
  await maya.say('And a last word.');
  await ayaan.page.getByRole('button', { name: 'Show hero.png in conversation' }).click();
  await expect(message).toBeInViewport();

  // Whoever takes a message back takes its pictures back, wherever they are shown.
  await ayaan.page.goto(place.at('/files'));
  await expect(files).toHaveCount(2);
  await expect(files.first()).toContainText('general');
  await maya.timeline.locator('article', { hasText: 'Two options for Friday.' }).hover();
  await maya.timeline.locator('article', { hasText: 'Two options for Friday.' }).getByRole('button', { name: 'More actions' }).click();
  await maya.page.getByRole('menuitem', { name: 'Delete message' }).click();
  await viewer(maya).getByRole('button', { name: 'Delete' }).click();
  await expect(ayaan.page.getByRole('heading', { name: 'No files yet' })).toBeVisible();
  await expect.poll(() => query('SELECT storage_bytes::int AS stored, reserved_bytes::int AS reserved FROM usage WHERE workspace_id = $1', [place.id])).toEqual([{ stored: 0, reserved: 0 }]);
});

test('pictures can be dropped on a conversation, pasted, and sent in a thread without a word', async ({ browser }) => {
  const { maya, ayaan } = await team(browser);
  await ayaan.say('Could you send the label?');
  const asked = maya.timeline.locator('article', { hasText: 'Could you send the label?' });
  await asked.hover();
  await asked.getByRole('button', { name: 'Reply in thread' }).click();
  const thread = maya.page.getByRole('complementary', { name: /^Thread/ });
  const { buffer } = await png('label.png', 900, 500);
  const carry = (name: string, type: string) => maya.page.evaluateHandle(([bytes, file, mime]) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(bytes!), (char) => char.charCodeAt(0))], file!, { type: mime! }));
    return transfer;
  }, [buffer.toString('base64'), name, type]);

  const dropped = await carry('label.png', 'image/png');
  await thread.locator('.timeline').dispatchEvent('dragover', { dataTransfer: dropped });
  await expect(thread.getByText('Drop pictures to add them to this thread')).toBeVisible();
  await thread.locator('.timeline').dispatchEvent('drop', { dataTransfer: dropped });
  await expect(thread.getByText('Drop pictures to add them to this thread')).toHaveCount(0);
  await expect(thread.getByRole('list', { name: 'Attached pictures' })).toContainText('label.png');
  await expect(thread.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await thread.getByRole('textbox').press('Enter');
  await expect(thread.getByRole('button', { name: 'Open label.png' })).toBeVisible();
  await expect(asked.getByRole('button', { name: /1 reply/ })).toBeVisible();

  const pasted = await carry('image.png', 'image/png');
  await maya.composer.evaluate((box, clipboardData) => box.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })), pasted);
  await expect(attached(maya).first()).toContainText('image.png');
  // A file dropped beside the conversation does nothing. Without care the browser would leave the app to show it.
  expect(await maya.page.locator('.sidebar').evaluate((node, dataTransfer) => node.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })), pasted)).toBe(false);
  await attached(maya).getByRole('button', { name: 'Remove image.png' }).click();
  await expect(attached(maya)).toHaveCount(0);
  await expect(maya.composer).toBeFocused();
});

test('says what can’t be sent, makes large photos smaller and continues after an interruption', async ({ browser }) => {
  const maya = await sit(browser, 'Maya');
  const place = await studio(maya);
  await enter(maya, place);
  await attach(maya, { name: 'clip.gif', mimeType: 'image/gif', buffer: await drawing(8, 8, '#000').gif().toBuffer() }, { name: 'poster.png', mimeType: 'image/png', buffer: Buffer.alloc(10_485_761) });
  const problems = maya.page.locator('.composer').getByRole('alert');
  await expect(problems.getByRole('listitem')).toHaveText(['clip.gif isn’t supported. Use PNG, JPEG or WebP.', 'poster.png is larger than 10 MB.']);
  await expect(attached(maya)).toHaveCount(0);
  await maya.page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(problems).toHaveCount(0);

  // It says that it is a picture, but it isn't. The server looks at the bytes.
  await attach(maya, { name: 'report.png', mimeType: 'image/png', buffer: Buffer.from('%PDF-1.7 and so on') });
  await expect(attached(maya).getByRole('alert')).toContainText('PNG, JPEG or WebP');
  await expect(send(maya)).toBeDisabled();
  await attached(maya).getByRole('button', { name: 'Remove report.png' }).click();

  // The connection breaks once.
  let broken = 1;
  await maya.page.route('**/files', (route) => (broken-- > 0 ? route.abort('connectionreset') : route.fallback()));
  await attach(maya, await png('hero.png'));
  await expect(attached(maya).getByRole('alert')).toBeVisible();
  await attached(maya).getByRole('button', { name: 'Try hero.png again' }).click();
  await expect(send(maya)).toBeEnabled();

  const camera = await photo(2600, 1950);
  expect(camera.length).toBeGreaterThan(10_485_760);
  await attach(maya, { name: 'IMG_2041.jpg', mimeType: 'image/jpeg', buffer: camera });
  await expect(attached(maya).last()).toContainText('Made smaller to fit', { timeout: 20_000 });
  await maya.composer.press('Enter');
  await expect(picture(maya, 'IMG_2041.jpg')).toBeVisible();
  // One of each, although the first needed two attempts.
  const sent = () => query<{ name: string; shape: number }>('SELECT name, (width::float8 / height) AS shape FROM files WHERE workspace_id = $1 AND message_id IS NOT NULL ORDER BY position', [place.id]);
  await expect.poll(sent).toEqual([{ name: 'hero.png', shape: 1.6 }, { name: 'IMG_2041.jpg', shape: expect.closeTo(4 / 3, 2) }]);
  expect(await query('SELECT count(*)::int AS files FROM files WHERE workspace_id = $1', [place.id])).toEqual([{ files: 2 }]);
});
