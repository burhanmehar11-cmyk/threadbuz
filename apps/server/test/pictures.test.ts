import { crc32, deflateSync, inflateSync } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { cleanPicture, isMoving, pictureType } from '../src/files/pictures.ts';
import { createMemory } from '../src/files/store.ts';
import { createTurnstile } from '../src/files/turnstile.ts';
import { AppError } from '../src/lib/errors.ts';
import { tidyName } from '../src/services/files.ts';

/* Builds PNG files by hand, because no ordinary program writes the kind that matters here. */
const chunk = (type: string, data = Buffer.alloc(0)) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
};
const png = (width: number, height: number, extra: Buffer[] = [], pixels = Buffer.alloc((width * 3 + 1) * height)) => {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), ...extra, chunk('IDAT', deflateSync(pixels)), chunk('IEND')]);
};
const moving = () => {
  const count = Buffer.alloc(8);
  count.writeUInt32BE(2);
  return chunk('acTL', count);
};
const plain = (width = 320, height = 200, background = '#3e1c58') => sharp({ create: { width, height, channels: 3, background } });
/** Noise can't be compressed, so the file is large. */
const noisy = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 40 } } });
const pixels = (picture: Buffer) => sharp(picture).ensureAlpha().raw().toBuffer();
const refusal = async (picture: Buffer) => {
  try {
    await cleanPicture(picture);
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return 'accepted';
};

describe('the picture check', () => {
  it('goes by what the bytes are', async () => {
    const [jpeg, webp] = await Promise.all([plain().jpeg().toBuffer(), plain().webp().toBuffer()]);
    expect([pictureType(jpeg), pictureType(png(2, 2)), pictureType(webp), pictureType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), pictureType(Buffer.alloc(0))]).toEqual(['image/jpeg', 'image/png', 'image/webp', null, null]);
  });

  it.each([
    ['a GIF', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1')],
    ['an SVG drawing', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['a web page', Buffer.from('<!doctype html><script>alert(1)</script>')],
    ['a PDF', Buffer.from('%PDF-1.7\n')],
    ['an archive', Buffer.from('PK\x03\x04', 'latin1')],
    ['the first bytes of a JPEG and then a page', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('<script>alert(1)</script>')])],
    ['a PNG without its end', png(64, 64).subarray(0, 60)],
    ['a moving PNG', png(64, 48, [moving()])],
    ['nothing', Buffer.alloc(0)],
  ])('refuses %s', async (_name, bytes) => expect(await refusal(bytes)).toBe('unsupported_media'));

  it('refuses a JPEG that stops halfway, and a moving WebP', async () => {
    const jpeg = await noisy(200, 200).jpeg().toBuffer();
    expect(await refusal(jpeg.subarray(0, jpeg.length / 2))).toBe('unsupported_media');
    const film = await sharp(Buffer.concat([Buffer.alloc(9216, 20), Buffer.alloc(9216, 220)]), { raw: { width: 64, height: 96, channels: 3, pageHeight: 48 } }).webp({ loop: 0, delay: [100, 100] }).toBuffer();
    expect(isMoving(film, 'image/webp')).toBe(true);
    expect(await refusal(film)).toBe('unsupported_media');
  });

  it('refuses a picture that would unfold to more than 20 megapixels, before unfolding it', async () => {
    const bomb = png(60_000, 60_000, [], Buffer.alloc(100_000));
    expect(bomb.length).toBeLessThan(1000);
    const start = performance.now();
    expect(await refusal(bomb)).toBe('too_large');
    expect(performance.now() - start).toBeLessThan(500);
    expect(await refusal(png(5000, 4001))).toBe('too_large');
    expect(await refusal(png(16_384, 4))).toBe('too_large');
    expect(await refusal(png(5000, 4000))).toBe('accepted');
  });

  it('keeps the pixels and drops everything else', async () => {
    const jpeg = await plain()
      .withExif({ IFD0: { Copyright: 'secret phrase' }, IFD3: { GPSLatitude: '52/1 30/1 0/1' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect(jpeg.includes('secret phrase')).toBe(true);
    const turned = await cleanPicture(jpeg);
    // It was taken sideways. Now it is stored the way it is looked at.
    expect(turned).toMatchObject({ mime: 'image/jpeg', width: 200, height: 320, preview: null });
    const { exif, icc, xmp, orientation } = await sharp(turned.body).metadata();
    expect([exif, icc, xmp, orientation, turned.body.includes('secret phrase')]).toEqual([undefined, undefined, undefined, undefined, false]);

    const talkative = Buffer.concat([png(64, 48, [chunk('tEXt', Buffer.from('Comment\0secret phrase'))]), Buffer.from('<script>secret phrase</script>')]);
    const quiet = await cleanPicture(talkative);
    expect(quiet.body.includes('secret phrase') || quiet.body.includes('script')).toBe(false);
    expect((await pixels(quiet.body)).equals(await pixels(talkative))).toBe(true);
  });

  it('shows colours as the picture means them', async () => {
    // In the wide colours of a phone camera, 184 is as red as 200 is on an ordinary screen.
    const wide = await plain(8, 8, 'rgb(200, 30, 30)').withIccProfile('p3', { attach: true }).png({ compressionLevel: 0, adaptiveFiltering: false }).toBuffer();
    const data = wide.indexOf('IDAT') + 4;
    expect(inflateSync(wide.subarray(data, data + wide.readUInt32BE(data - 8)))[1]).toBe(184);
    expect((await pixels((await cleanPicture(wide)).body))[0]).toBe(200);
    const print = await cleanPicture(await plain().toColourspace('cmyk').jpeg().toBuffer());
    expect((await sharp(print.body).metadata()).space).toBe('srgb');
  });

  it('changes no pixel of a picture that was stored without loss', async () => {
    const drawing = await plain(300, 300, '#ff7a1a').composite([{ input: { create: { width: 90, height: 40, channels: 4, background: { r: 20, g: 90, b: 200, alpha: 0.5 } } }, left: 20, top: 30 }]).png().toBuffer();
    const few = await noisy(300, 300).png({ palette: true, colours: 64 }).toBuffer();
    const webp = await noisy(300, 300).webp({ lossless: true }).toBuffer();
    for (const source of [drawing, few, webp]) {
      const { body } = await cleanPicture(source);
      expect((await pixels(body)).equals(await pixels(source))).toBe(true);
    }
    expect((await sharp((await cleanPicture(few)).body).metadata()).isPalette).toBe(true);
  });

  it('adds a small copy of a large picture', async () => {
    const large = await cleanPicture(await noisy(2400, 1600).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer());
    expect(large).toMatchObject({ width: 2400, height: 1600 });
    expect(await sharp(large.body).metadata()).toMatchObject({ format: 'jpeg', chromaSubsampling: '4:4:4' });
    expect(await sharp(large.preview!).metadata()).toMatchObject({ format: 'webp', width: 960, height: 640 });
    expect(large.preview!.length).toBeLessThan(large.body.length / 2);
  });
});

describe('the memory in front of a store', () => {
  it('holds what was used last, and never more than it may', () => {
    const memory = createMemory(100);
    const body = (size: number) => Buffer.alloc(size, size);
    for (const [key, size] of [['a', 40], ['b', 40]] as const) memory.add(key, body(size));
    expect(memory.find('a')).toEqual(body(40));
    // Somebody just asked for a, so b goes.
    memory.add('c', body(30));
    expect(['a', 'b', 'c'].map((key) => memory.find(key)?.length)).toEqual([40, undefined, 30]);
    memory.add('too large', body(101));
    memory.add('c', body(60));
    expect(['a', 'c', 'too large'].map((key) => memory.find(key)?.length)).toEqual([40, 60, undefined]);
    memory.drop('a');
    memory.drop('a');
    memory.add('d', body(40));
    expect(['a', 'c', 'd'].map((key) => memory.find(key)?.length)).toEqual([undefined, 60, 40]);
  });
});

describe('file names', () => {
  it.each([
    ['hero.png', 'image/png', 'hero.png'],
    ['Hero Final (2).JPEG', 'image/jpeg', 'Hero Final (2).JPEG'],
    ['shot.png', 'image/jpeg', 'shot.jpg'],
    ['IMG_0042.HEIC', 'image/jpeg', 'IMG_0042.jpg'],
    ['design.v2', 'image/webp', 'design.v2.webp'],
    ['invoice.pdf.exe', 'image/png', 'invoice.pdf.exe.png'],
    ['C:\\Users\\me\\ad.png', 'image/png', 'ad.png'],
    ['../../etc/passwd', 'image/png', 'passwd.png'],
    ['photo\u202Egpj.exe', 'image/png', 'photogpj.exe.png'],
    ['line\nbreak\u0000.png', 'image/png', 'linebreak.png'],
    ['.png', 'image/png', 'image.png'],
    ['   ', 'image/webp', 'image.webp'],
    ['نان اور پنیر.png', 'image/png', 'نان اور پنیر.png'],
  ] as const)('turn %j into something safe and recognisable', (given, mime, expected) => expect(tidyName(given, mime)).toBe(expected));
  it('are not endless', () => expect(tidyName(`${'🥖'.repeat(300)}.png`, 'image/png')).toBe(`${'🥖'.repeat(100)}.png`));
});

describe('the turnstile', () => {
  it('lets in what fits, in order, and gives nobody all the places', async () => {
    const pass = createTurnstile(10, 2);
    const log: string[] = [];
    const leave = new Map<string, () => void>();
    const start = (name: string, who: string, size: number) =>
      pass(who, size, () => {
        log.push(name);
        return new Promise<string>((resolve) => leave.set(name, () => resolve(name)));
      });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const all = [start('a1', 'a', 3), start('a2', 'a', 3), start('a3', 'a', 1), start('b1', 'b', 4), start('c1', 'c', 5), start('d1', 'd', 1)];
    await settle();
    // a has two places, so b goes before a's third. c doesn't fit yet, and d doesn't push past c.
    expect(log).toEqual(['a1', 'a2', 'b1']);
    leave.get('a1')!();
    await settle();
    expect(log).toEqual(['a1', 'a2', 'b1', 'a3']);
    leave.get('b1')!();
    await settle();
    expect(log).toEqual(['a1', 'a2', 'b1', 'a3', 'c1', 'd1']);
    for (const name of ['a2', 'a3', 'c1', 'd1']) leave.get(name)!();
    expect(await Promise.all(all)).toEqual(['a1', 'a2', 'a3', 'b1', 'c1', 'd1']);
    await expect(pass('a', 50, () => Promise.reject(new Error('broken')))).rejects.toThrow('broken');
    expect(await pass('b', 50, async () => 'larger than all there is, but alone')).toMatch(/alone/);
  });
});
