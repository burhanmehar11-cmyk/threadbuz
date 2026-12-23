import type { FileRef } from '@threadbuz/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type UploadOptions } from '../src/data/api.ts';
import { Attachments, forgetPictures, localPicture } from '../src/data/attachments.ts';

const MB = 1_048_576;
const picture = (name: string, bytes = 1000, type = 'image/png') => new File([new Uint8Array(bytes)], name, { type });
const until = (check: () => unknown) => vi.waitFor(() => expect(check()).toBeTruthy());

/** Uploads that end when the test says so. */
function setup(limit = 4 * MB) {
  const uploads: (UploadOptions & { file: File; finish: () => void; fail: (error: Error) => void })[] = [];
  const discarded: string[] = [];
  const attachments = new Attachments({
    upload: (file, options) =>
      new Promise<FileRef>((resolve, reject) => {
        const { id, signal } = options;
        signal.addEventListener('abort', () => reject(new Error('aborted')));
        uploads.push({ ...options, file, fail: reject, finish: () => resolve({ id: `stored-${id}`, name: file.name, mime: file.type, bytes: file.size, width: 1, height: 1 }) });
      }),
    discard: (id) => discarded.push(id),
    limit: () => limit,
  });
  return { attachments, uploads, discarded, states: () => attachments.state.items.map((item) => [item.file.name, item.state]) };
}
const revoked: string[] = [];
beforeEach(() => {
  forgetPictures();
  revoked.length = 0;
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
});

describe('pictures waiting to be sent', () => {
  it('are uploaded two at a time and handed over in order', async () => {
    const { attachments, uploads, states } = setup();
    expect(attachments.add([picture('a.png'), picture('b.png'), picture('c.png')])).toEqual([]);
    await until(() => uploads.length === 2);
    uploads[1]!.finish();
    await until(() => uploads.length === 3);
    expect(states()).toEqual([['a.png', 'uploading'], ['b.png', 'ready'], ['c.png', 'uploading']]);
    uploads[0]!.onProgress(0.5);
    expect(attachments.state.items[0]!.progress).toBe(0.5);
    uploads[0]!.finish();
    uploads[2]!.finish();
    await until(() => attachments.state.items.every((item) => item.state === 'ready'));
    const urls = attachments.state.items.map((item) => item.url);
    const sent = attachments.take();
    expect(sent.map((file) => file.name)).toEqual(['a.png', 'b.png', 'c.png']);
    expect(attachments.state.items).toEqual([]);
    // They are shown from this browser until it has sent many more.
    expect(sent.map((file) => localPicture(file.id))).toEqual(urls);
    expect(revoked).toEqual([]);
  });

  it('can be tried again without a second copy', async () => {
    const { attachments, uploads } = setup();
    attachments.add([picture('a.png')]);
    await until(() => uploads.length === 1);
    uploads[0]!.fail(new ApiError('offline', 'The upload was interrupted.'));
    await until(() => attachments.state.items[0]!.state === 'failed');
    expect(attachments.state.items[0]!.error).toBe('The upload was interrupted.');
    attachments.retry(attachments.state.items[0]!.key);
    await until(() => uploads.length === 2);
    expect(uploads[1]!.id).toBe(uploads[0]!.id);
  });

  it('leave nothing behind when they are removed, whenever that is', async () => {
    const { attachments, uploads, discarded } = setup();
    attachments.add([picture('a.png'), picture('b.png'), picture('c.png'), picture('d.png')]);
    const [a, b, c, d] = attachments.state.items.map((item) => item.key) as [string, string, string, string];
    await until(() => uploads.length === 2);
    // Still waiting for its turn, on its way, and already stored.
    attachments.remove(d);
    attachments.remove(a);
    expect(uploads[0]!.signal.aborted).toBe(true);
    uploads[1]!.finish();
    await until(() => attachments.state.items.find((item) => item.key === b)!.state === 'ready');
    attachments.remove(b);
    expect(discarded).toEqual([`stored-${b}`]);
    await until(() => uploads.length === 3);
    expect(uploads[2]!.id).toBe(c);
    attachments.clear();
    expect([attachments.state.items, uploads[2]!.signal.aborted, revoked.length]).toEqual([[], true, 4]);
  });

  it('are taken back from the server if they arrived there in the moment they were removed', async () => {
    const { attachments, uploads, discarded } = setup();
    attachments.add([picture('a.png')]);
    await until(() => uploads.length === 1);
    uploads[0]!.finish();
    attachments.remove(attachments.state.items[0]!.key);
    await until(() => discarded.length === 1);
    expect(attachments.state.items).toEqual([]);
  });

  it('are refused with a reason, and the rest goes on', () => {
    const { attachments, states } = setup();
    expect(attachments.add([picture('clip.gif', 10, 'image/gif'), picture('empty.png', 0), picture('huge.png', 5 * MB), picture('fine.png')])).toEqual([
      'clip.gif isn’t supported. Use PNG, JPEG or WebP.',
      'empty.png is empty.',
      'huge.png is larger than 4 MB.',
    ]);
    expect(states()).toEqual([['fine.png', 'uploading']]);
  });

  it('are never more than ten in a message', () => {
    const { attachments } = setup();
    expect(attachments.add(Array.from({ length: 12 }, (_, index) => picture(`${index}.png`)))).toEqual(['Attach up to 10 pictures to a message.']);
    expect(attachments.state.items).toHaveLength(10);
    expect(attachments.add([picture('one more.png')])).toHaveLength(1);
    expect(attachments.state.items).toHaveLength(10);
  });

  it('are made smaller if they are photos and too large, and only then', async () => {
    const sizes: [number, number][] = [];
    vi.stubGlobal('createImageBitmap', async () => ({ width: 8000, height: 6000, close: () => undefined }));
    vi.stubGlobal('OffscreenCanvas', class {
      readonly size: [number, number];
      constructor(...size: [number, number]) {
        this.size = size;
        sizes.push(size);
      }
      getContext = () => ({ drawImage: () => undefined });
      convertToBlob = async ({ type }: { type: string }) => new Blob([new Uint8Array(this.size[0] * this.size[1] / 2)], { type });
    });
    try {
      const { attachments, uploads } = setup();
      attachments.add([picture('IMG_1.jpg', 9 * MB, 'image/jpeg'), picture('small.jpg', 1 * MB, 'image/jpeg')]);
      await until(() => uploads.length === 2);
      const [small, photo] = uploads;
      expect([small!.file.name, small!.file.size]).toEqual(['small.jpg', MB]);
      expect(photo!.file.name).toBe('IMG_1.jpg');
      expect(photo!.file.size).toBeLessThanOrEqual(4 * MB);
      // 48 megapixels in the same proportions, but no more than needed.
      expect(sizes).toEqual([[4000, 3000], [2828, 2121]]);
      expect(attachments.state.items.map((item) => item.smaller)).toEqual([true, false]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
