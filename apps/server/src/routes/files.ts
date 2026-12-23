import { FilePage, FileQuery, FileRef, Id, OK, Ok, PICTURE_TYPES, UPLOAD_ID, UPLOAD_NAME } from '@threadbuz/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.ts';
import { cleanPicture } from '../files/pictures.ts';
import type { FileStore } from '../files/store.ts';
import { createTurnstile } from '../files/turnstile.ts';
import { Bytes, SENT, type Router } from '../http/route.ts';
import { digest } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import type { Limiter } from '../lib/limits.ts';
import { discardFile, findFile, finishFile, listFiles, reserveFile } from '../services/files.ts';

/** Uploads are held in memory while they arrive and are checked. */
const MEMORY = 67_108_864;
/** A sender that goes quiet for this long is gone. */
const QUIET_MS = 30_000;

/** Reads the body of an upload, and never more than was announced. */
async function receive(request: FastifyRequest, limit: number): Promise<Buffer> {
  const body = request.raw;
  const chunks: Buffer[] = [];
  let size = 0;
  const quiet = setTimeout(() => body.destroy(), QUIET_MS);
  try {
    for await (const chunk of body.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      quiet.refresh();
      size += chunk.length;
      if (size > limit) {
        // The rest is thrown away as it comes, so the sender gets to read the answer.
        body.resume();
        throw new AppError('too_large');
      }
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('bad_request', { message: 'The upload was interrupted.' });
  } finally {
    clearTimeout(quiet);
  }
  const announced = request.headers['content-length'];
  if (!size || (announced !== undefined && size !== Number(announced))) throw new AppError('bad_request', { message: 'The upload was interrupted.' });
  return Buffer.concat(chunks, size);
}

const named = (header: string | string[] | undefined): string => {
  try {
    return decodeURIComponent(String(header ?? ''));
  } catch {
    return '';
  }
};
/** Names a file for the browser's save dialog, once in plain letters and once complete. */
const disposition = (kind: 'inline' | 'attachment', name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`)}`;

/** Expects a router whose requests arrive with their body unread. */
export function fileRoutes(route: Router, { config, limiter, files }: { config: Config; limiter: Limiter; files: FileStore }): void {
  const byId = z.object({ id: Id });
  const most = config.MAX_UPLOAD_BYTES;
  const serverLimit = config.STORAGE_LIMIT_BYTES ?? null;
  const intoMemory = createTurnstile(Math.max(MEMORY, 2 * most), 3);
  const atWork = createTurnstile(2, 2);

  route.transfer(
    'POST',
    '/rooms/:id/files',
    { params: byId, response: FileRef, status: 201, before: (me) => limiter.take(`uploads:${me.userId}`, 60, 60_000) },
    async ({ request, params, me, within }) => {
      const upload = Id.safeParse(request.headers[UPLOAD_ID]);
      if (!upload.success) throw new AppError('bad_request');
      const type = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
      if (!PICTURE_TYPES.some((known) => known === type)) throw new AppError('unsupported_media');
      const bytes = Number(request.headers['content-length'] ?? most);
      if (!(bytes > 0)) throw new AppError('bad_request');
      if (bytes > most) throw new AppError('too_large', { message: `Pictures can be up to ${Math.floor(most / 1_048_576)} MB.` });

      const name = named(request.headers[UPLOAD_NAME]);
      const claim = await within('write', (db, actor) => reserveFile(db, actor, params.id, { id: upload.data, name, bytes }, serverLimit));
      const source = () => receive(request, bytes);
      if ('file' in claim) {
        const again = await intoMemory(me.userId, bytes, source);
        if (!digest(again).equals(claim.source)) throw new AppError('idempotency_mismatch', { message: 'This upload already stored a different picture.' });
        return claim.file;
      }

      const { slot } = claim;
      const written: string[] = [];
      try {
        return await intoMemory(me.userId, bytes, async () => {
          const original = await source();
          const picture = await atWork(me.userId, 1, () => cleanPicture(original));
          for (const [key, body] of [[slot.objectKey, picture.body], [slot.previewKey, picture.preview]] as const) {
            if (!body) continue;
            written.push(key);
            await files.put(key, body);
          }
          return within('write', (db) => finishFile(db, slot, name, original, picture, serverLimit));
        });
      } catch (error) {
        // Give the space back right away. If even that fails, the reservation runs out by itself.
        await within('write', (db, actor) => discardFile(db, actor, slot.id)).catch(() => undefined);
        // A newer attempt may have cleared this one away before these were written.
        await Promise.allSettled(written.map((key) => files.remove(key)));
        throw error;
      }
    },
  );

  route.transfer(
    'GET',
    '/files/:id',
    { params: byId, query: z.object({ size: z.enum(['full', 'preview']).default('full'), save: z.literal('1').optional() }), response: Bytes },
    async ({ request, reply, params, query, within }) => {
      const file = await within('read', (db, actor) => findFile(db, actor, params.id));
      const preview = query.size === 'preview' && file.previewKey;
      const etag = `"${file.digest.toString('base64url').slice(0, 27)}${preview ? '-p' : ''}"`;
      reply.headers({
        etag,
        // The browser may keep a copy, and asks here before every use whether the person may still see it.
        'cache-control': 'private, no-cache',
        // Bytes from people. If a browser ever took them for a page, it could do nothing.
        'content-security-policy': "default-src 'none'; sandbox",
        'content-disposition': disposition(query.save ? 'attachment' : 'inline', preview ? file.name.replace(/\.\w+$/, '.webp') : file.name),
      });
      if (String(request.headers['if-none-match'] ?? '').split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag)) {
        reply.code(304).send();
        return SENT;
      }
      const body = await files.read(preview || file.objectKey);
      if (!body) {
        request.log.error({ file: params.id }, 'a stored picture is missing');
        throw new AppError('not_found');
      }
      reply.type(preview ? 'image/webp' : file.mime).header('content-length', preview ? file.previewSize : file.size).send(body);
      return SENT;
    },
  );
}

/** The parts that are ordinary requests. */
export function fileListRoutes(route: Router): void {
  route.workspace('GET', '/files', { query: FileQuery, response: FilePage }, ({ db, actor, query }) => listFiles(db, actor, query));
  route.workspace('DELETE', '/files/:id', { params: z.object({ id: Id }), response: Ok }, async ({ db, actor, params }) => {
    await discardFile(db, actor, params.id);
    return OK;
  });
}
