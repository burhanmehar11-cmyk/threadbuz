import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PictureMime } from '../files/pictures.ts';
import type { SoundMime } from '../files/sounds.ts';
import type { FileStore } from '../files/store.ts';
import { AppError } from '../lib/errors.ts';
import { SENT } from './route.ts';

export interface StoredPicture {
  name: string;
  mime: PictureMime | SoundMime;
  size: number;
  previewSize: number;
  digest: Buffer;
  objectKey: string;
  previewKey: string | null;
}

/** Names a file for the browser's save dialog, once in plain letters and once complete. */
const disposition = (kind: 'inline' | 'attachment', name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`)}`;

export interface Delivery {
  /** The small copy, if there is one. */
  preview?: boolean;
  save?: boolean;
  /** Leaves no copy in the browser. Otherwise it may keep one, and asks here before every use whether the person may still see it. */
  forget?: boolean;
}

/** Answers with the bytes of a picture. Whoever calls this has checked who is asking. */
export async function sendPicture(request: FastifyRequest, reply: FastifyReply, files: FileStore, picture: StoredPicture, { preview = false, save = false, forget = false }: Delivery): Promise<typeof SENT> {
  const small = preview ? picture.previewKey : null;
  const etag = `"${picture.digest.toString('base64url').slice(0, 27)}${small ? '-p' : ''}"`;
  reply.headers({
    ...(forget ? { 'cache-control': 'no-store' } : { etag, 'cache-control': 'private, no-cache' }),
    // Bytes from people. If a browser ever took them for a page, it could do nothing.
    'content-security-policy': "default-src 'none'; sandbox",
    'content-disposition': disposition(save ? 'attachment' : 'inline', small ? picture.name.replace(/\.\w+$/, '.webp') : picture.name),
  });
  if (!forget && String(request.headers['if-none-match'] ?? '').split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag)) {
    reply.code(304).send();
    return SENT;
  }
  const body = await files.read(small ?? picture.objectKey);
  if (!body) {
    request.log.error({ route: request.routeOptions.url, picture: picture.digest.toString('hex').slice(0, 16) }, 'a stored picture is missing');
    throw new AppError('not_found');
  }
  reply.type(small ? 'image/webp' : picture.mime).header('content-length', small ? picture.previewSize : picture.size).send(body);
  return SENT;
}
