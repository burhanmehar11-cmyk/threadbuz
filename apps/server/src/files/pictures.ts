import { LIMITS } from '@threadbuz/contracts';
import type Sharp from 'sharp';
import { AppError } from '../lib/errors.ts';
import type { SoundMime } from './sounds.ts';

export type PictureMime = 'image/jpeg' | 'image/png' | 'image/webp';
export interface CleanPicture {
  mime: PictureMime;
  body: Buffer;
  width: number;
  height: number;
  /** A smaller copy for conversations and lists. Null when the picture itself is small. */
  preview: Buffer | null;
}

export const EXTENSION: Record<PictureMime | SoundMime, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/webm': 'webm', 'audio/mp4': 'm4a' };
const FORMAT: Record<PictureMime, string> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_PIXELS = LIMITS.picturePixels;
/** The most a WebP file can describe, and more than any screen shows. */
const MAX_SIDE = 16_383;
/** Twice as wide as a conversation shows it, for screens with fine dots. */
const PREVIEW_SIDE = 960;
const SMALL_BYTES = 200_000;
const WORK_SECONDS = 20;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const text = (bytes: Buffer, from: number, to: number) => bytes.toString('latin1', from, to);
/** What the bytes are, whatever the sender or the file name says. */
export function pictureType(bytes: Buffer): PictureMime | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(PNG)) return 'image/png';
  if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** The names of the blocks a PNG or WebP file consists of, without reading what is in them. */
function* blocks(bytes: Buffer, mime: PictureMime): Generator<string> {
  if (mime === 'image/png') for (let at = 8; at + 8 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) yield text(bytes, at + 4, at + 8);
  if (mime === 'image/webp') {
    for (let at = 12; at + 8 <= bytes.length; ) {
      const size = bytes.readUInt32LE(at + 4);
      yield text(bytes, at, at + 4);
      at += 8 + size + (size % 2);
    }
  }
}
/** The decoder shows only the first frame of a moving PNG and says nothing about the others, so the file itself is asked. */
export function isMoving(bytes: Buffer, mime: PictureMime): boolean {
  for (const name of blocks(bytes, mime)) {
    if (name === 'acTL' || name === 'ANIM' || name === 'ANMF') return true;
    if (name === 'IDAT') return false;
  }
  return false;
}
const isLossless = (bytes: Buffer) => [...blocks(bytes, 'image/webp')].includes('VP8L');

let library: Promise<typeof Sharp> | undefined;
/** Loaded with the first picture, so a server that only passes on messages starts without it. */
const load = () =>
  (library ??= import('sharp').then(({ default: sharp }) => {
    // Three decoders, and only for bytes in memory. The library could also open documents, drawings, films and addresses.
    sharp.block({ operation: ['VipsForeignLoad'] });
    sharp.unblock({ operation: ['VipsForeignLoadJpegBuffer', 'VipsForeignLoadPngBuffer', 'VipsForeignLoadWebpBuffer'] });
    sharp.cache(false);
    sharp.concurrency(1);
    return sharp;
  }));

const refuse = (message?: string) => new AppError('unsupported_media', message ? { message } : {});

/** Twice as large as the largest place that shows it. */
const FACE_SIDE = 192;
/** The small square picture of a person. */
export async function facePicture(source: Buffer): Promise<Buffer> {
  const mime = pictureType(source);
  if (!mime || isMoving(source, mime)) throw refuse();
  const sharp = await load();
  try {
    return await sharp(source, { limitInputPixels: 4_000_000, failOn: 'error' }).timeout({ seconds: 5 }).autoOrient().resize({ width: FACE_SIDE, height: FACE_SIDE, fit: 'cover' }).webp({ quality: 84 }).toBuffer();
  } catch {
    throw refuse('This picture can’t be read. It may be damaged.');
  }
}

/**
 * Decodes a picture and writes it anew. What is stored contains the pixels and nothing else: no location, no camera, no
 * comments and nothing hidden behind the last pixel. It is turned the way people saw it and uses the colours of the web.
 */
export async function cleanPicture(source: Buffer): Promise<CleanPicture> {
  const mime = pictureType(source);
  if (!mime) throw refuse();
  if (isMoving(source, mime)) throw refuse('Moving pictures aren’t supported. Use a still PNG, JPEG or WebP image.');
  const sharp = await load();
  try {
    // Only the head is read here, so a small file that unfolds to a huge picture is found out before it does.
    const head = await sharp(source, { limitInputPixels: false }).metadata();
    if (head.format !== FORMAT[mime] || (head.pages ?? 1) > 1) throw refuse();
    if (head.width * head.height > MAX_PIXELS) throw new AppError('too_large', { message: `Pictures can have up to ${MAX_PIXELS / 1e6} megapixels.` });
    if (Math.max(head.width, head.height) > MAX_SIDE) throw new AppError('too_large', { message: `Pictures can be up to ${MAX_SIDE} pixels wide or high.` });

    const picture = () => sharp(source, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).timeout({ seconds: WORK_SECONDS }).autoOrient();
    const { data: body, info } = await {
      'image/jpeg': () => picture().jpeg({ quality: 90, chromaSubsampling: head.chromaSubsampling === '4:2:0' ? '4:2:0' : '4:4:4' }),
      'image/png': () => picture().png(head.isPalette ? { palette: true, dither: 0 } : { adaptiveFiltering: true }),
      'image/webp': () => picture().webp(isLossless(source) ? { lossless: true, effort: 2 } : { quality: 90 }),
    }[mime]().toBuffer({ resolveWithObject: true });
    const small = Math.max(info.width, info.height) <= PREVIEW_SIDE && body.length <= SMALL_BYTES;
    const preview = small ? null : await picture().resize({ width: PREVIEW_SIDE, height: PREVIEW_SIDE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    return { mime, body, width: info.width, height: info.height, preview: preview && preview.length < body.length ? preview : null };
  } catch (error) {
    if (error instanceof AppError) throw error;
    // The library says why in words that can quote the file. Nobody needs them.
    throw refuse('This picture can’t be read. It may be damaged.');
  }
}
