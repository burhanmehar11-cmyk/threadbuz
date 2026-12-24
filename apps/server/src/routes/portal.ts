import { ClientAnswerInput, ClientMessageInput, CodeInput, DecisionInput, Id, Locator, OK, Ok, PICTURE_TYPES, PublicClientPage, PublicReview, UPLOAD_NAME, type LinkState } from '@threadbuz/contracts';
import { uuidv7 } from '@threadbuz/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import type { ReviewerAccess } from '../auth/reviewer.ts';
import type { Config } from '../config.ts';
import { cleanPicture, type PictureMime } from '../files/pictures.ts';
import { newKey, type FileStore } from '../files/store.ts';
import { createTurnstile } from '../files/turnstile.ts';
import { sendPicture } from '../http/picture.ts';
import { Bytes, type Router } from '../http/route.ts';
import { digest, fingerprint } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { takeShared, type Limiter } from '../lib/limits.ts';
import { reportOutcome } from '../lib/outcomes.ts';
import { tidyName } from '../services/files.ts';
import { pictureName, reviewsReady } from '../services/reviews.ts';
import { named, receive } from './files.ts';

export interface PortalDeps {
  config: Config;
  /** Logs in as `review_portal`. */
  pool: pg.Pool;
  access: ReviewerAccess;
  files: FileStore;
  limiter: Limiter;
  /** For work a response doesn't wait for. */
  background: (work: Promise<unknown>) => void;
}

interface View {
  state: LinkState;
  email: string;
  workspace: string | null;
  version_id: string;
  ordinal: number;
  title: string;
  caption: string;
  sent_at: Date;
  expires_at: Date;
  mime: PictureMime | null;
  bytes: string;
  width: number;
  height: number;
  feedback: string | null;
  decided_at: Date;
  digest: Buffer;
  newer: boolean;
}

const MINUTE = 60_000;
/**
 * The client's side: a link, a code from their mailbox, one picture and one decision. It runs under a database login
 * that can see nothing else of any workspace. Until a code was accepted, every link gets the same answers, whether it
 * exists or not. Links and codes are never logged. Opening a link, or a mail scanner doing so, changes nothing: only the
 * requests below that aren't GET do, and those are refused from other sites.
 */
/** `raw` hands over requests with their body unread. */
export function portalRoutes(route: Router, raw: Router, { config, pool, access, files, limiter, background }: PortalDeps): void {
  const params = z.object({ locator: Locator });
  const url = (rest: string) => `/api/review/:locator${rest}`;
  /** Whole offices share an address, so these are high. What protects a mailbox and a code are the limits per link. */
  const fromAddress = (request: FastifyRequest, what: string, max: number) => limiter.take(`portal-${what}:${request.ip}`, max, 10 * MINUTE);
  const perLink = (locator: string, what: string, max: number, seconds: number) => takeShared(pool, `review-${what}:${fingerprint(locator)}`, max, seconds, 'portal');

  const read = async (grant: string, link: Buffer): Promise<PublicReview> => {
    const { rows } = await pool.query<View>('SELECT * FROM portal.view($1, $2)', [grant, link]);
    const view = rows[0];
    if (!view) throw new AppError('unauthenticated');
    return {
      state: view.state,
      email: view.email,
      newer: view.newer,
      review:
        view.workspace === null
          ? null
          : {
              version: view.version_id,
              ordinal: view.ordinal,
              workspace: view.workspace,
              title: view.title,
              caption: view.caption,
              image: view.mime && { mime: view.mime, bytes: Number(view.bytes), width: view.width, height: view.height },
              sentAt: view.sent_at.toISOString(),
              expiresAt: view.expires_at.toISOString(),
              sha256: view.digest.toString('hex'),
              decision: view.feedback === null ? null : { feedback: view.feedback, decidedAt: view.decided_at.toISOString() },
            },
    };
  };
  /** The link this browser proved its mailbox for. Anyone else is told the same, whether the link exists or not. */
  const signedIn = async (request: FastifyRequest): Promise<string> => {
    fromAddress(request, 'read', 1200);
    const grant = await access.find(request.headers);
    if (!grant) throw new AppError('unauthenticated');
    return grant;
  };

  const sendCode = async (request: FastifyRequest, locator: string) => {
    if (!reviewsReady(config)) throw new AppError('unavailable');
    fromAddress(request, 'code', 60);
    await perLink(locator, 'code', 1, 60);
    await perLink(locator, 'codes', 5, 3600);
    await perLink(locator, 'codes-day', 20, 86_400);
    // Not waited for: how long it takes would tell whether the link exists.
    background(access.sendCode(locator));
    return OK;
  };
  const verify = async (request: FastifyRequest, locator: string, code: string, path?: string) => {
    fromAddress(request, 'verify', 120);
    // The library ends a code after five wrong tries. This also ends trying one code after the other.
    await perLink(locator, 'verify', 20, 3600);
    return access.verify(locator, code, path);
  };
  const showPicture = async (request: FastifyRequest, reply: FastifyReply, grant: string, link: Buffer) => {
    const { rows } = await pool.query<{ object_key: string; mime: PictureMime; bytes: string; title: string; ordinal: number; digest: Buffer }>('SELECT * FROM portal.picture($1, $2)', [grant, link]);
    const found = rows[0];
    if (!found) throw new AppError('not_found');
    const picture = { name: pictureName(found.title, found.ordinal, found.mime), mime: found.mime, size: Number(found.bytes), previewSize: 0, digest: found.digest, objectKey: found.object_key, previewKey: null };
    return sendPicture(request, reply, files, picture, { forget: true });
  };
  const decide = async (request: FastifyRequest, grant: string, link: Buffer, body: z.output<typeof DecisionInput>) => {
    limiter.take(`portal-decide:${grant}`, 30, 10 * MINUTE);
    const { rows } = await pool.query<{ first: boolean }>('SELECT portal.decide($1, $2, $3, $4, $5, $6, $7, $8) AS first', [grant, link, body.version, body.outcome, body.feedback, body.key, uuidv7(), uuidv7()]);
    if (rows[0]?.first) reportOutcome(request.log, { name: 'first_client_decision' });
    return read(grant, link);
  };

  route.open('POST', url('/code'), { params, response: Ok }, ({ request, params: { locator } }) => sendCode(request, locator));
  route.open('POST', url('/verify'), { params, body: CodeInput, response: PublicReview }, async ({ request, reply, params: { locator }, body }) => {
    const { grant, cookies } = await verify(request, locator, body.code);
    const review = await read(grant, digest(locator));
    reply.header('set-cookie', cookies);
    return review;
  });
  route.open('GET', url(''), { params, response: PublicReview }, async ({ request, params: { locator } }) => read(await signedIn(request), digest(locator)));
  route.open('GET', url('/asset'), { params, response: Bytes }, async ({ request, reply, params: { locator } }) => showPicture(request, reply, await signedIn(request), digest(locator)));
  route.open('POST', url('/decision'), { params, body: DecisionInput, response: PublicReview }, async ({ request, params: { locator }, body }) => decide(request, await signedIn(request), digest(locator), body));
  route.open('POST', url('/leave'), { params, response: Ok }, async ({ request, reply, params: { locator } }) => {
    reply.header('set-cookie', await access.leave(request.headers, `/api/review/${locator}`));
    return OK;
  });

  /* The page a team keeps for one client. It has a link for each mailbox, and the same door as a review. */
  const own = (rest: string) => `/api/client/:locator${rest}`;
  const home = (locator: string) => `/api/client/${locator}`;
  const readPage = async (person: string, locator: string): Promise<PublicClientPage> => {
    const { rows } = await pool.query<PublicClientPage>('SELECT * FROM portal.client_page($1, $2)', [person, digest(locator)]);
    if (!rows[0]) throw new AppError('unauthenticated');
    return { ...PublicClientPage.parse(rows[0]), uploadBytes: config.MAX_UPLOAD_BYTES };
  };
  /** A review that went to this mailbox. It has just been proved, so it opens without another code. */
  const review = async (request: FastifyRequest, locator: string, version: string): Promise<[grant: string, link: Buffer]> => {
    const { rows } = await pool.query<{ grant_id: string; locator_digest: Buffer }>('SELECT * FROM portal.client_review($1, $2, $3)', [await signedIn(request), digest(locator), version]);
    if (!rows[0]) throw new AppError('not_found');
    return [rows[0].grant_id, rows[0].locator_digest];
  };
  const write = async (request: FastifyRequest, locator: string, item: string, answers: boolean, text: string) => {
    const person = await signedIn(request);
    limiter.take(`portal-write:${person}`, 20, 10 * MINUTE);
    await perLink(locator, 'writes-day', 200, 86_400);
    await pool.query('SELECT portal.client_write($1, $2, $3, $4, $5, $6)', [person, digest(locator), item, answers, text, uuidv7()]);
    return readPage(person, locator);
  };
  route.open('POST', own('/code'), { params, response: Ok }, ({ request, params: { locator } }) => sendCode(request, locator));
  route.open('POST', own('/verify'), { params, body: CodeInput, response: PublicClientPage }, async ({ request, reply, params: { locator }, body }) => {
    const { grant, cookies } = await verify(request, locator, body.code, home(locator));
    const page = await readPage(grant, locator);
    reply.header('set-cookie', cookies);
    return page;
  });
  route.open('GET', own(''), { params, response: PublicClientPage }, async ({ request, params: { locator } }) => readPage(await signedIn(request), locator));
  route.open('POST', own('/messages'), { params, body: ClientMessageInput, response: PublicClientPage }, ({ request, params: { locator }, body }) => write(request, locator, body.id, false, body.text));
  const inside = params.extend({ id: Id });
  route.open('POST', own('/questions/:id'), { params: inside, body: ClientAnswerInput, response: PublicClientPage }, ({ request, params: { locator, id }, body }) => write(request, locator, id, true, body.text));
  route.open('GET', own('/reviews/:id'), { params: inside, response: PublicReview }, async ({ request, params: { locator, id } }) => read(...(await review(request, locator, id))));
  route.open('GET', own('/reviews/:id/asset'), { params: inside, response: Bytes }, async ({ request, reply, params: { locator, id } }) => showPicture(request, reply, ...(await review(request, locator, id))));
  route.open('POST', own('/reviews/:id/decision'), { params: inside, body: DecisionInput, response: PublicReview }, async ({ request, params: { locator, id }, body }) => decide(request, ...(await review(request, locator, id)), body));
  const pictureOf = async (request: FastifyRequest, reply: FastifyReply, locator: string, asset: string | null, preview: boolean) => {
    const { rows } = await pool.query<{ name: string; mime: PictureMime; size: string; bytes: string; digest: Buffer; object_key: string; preview_key: string | null }>('SELECT * FROM portal.client_picture($1, $2, $3)', [await signedIn(request), digest(locator), asset]);
    const found = rows[0];
    if (!found) throw new AppError('not_found');
    const picture = { name: found.name, mime: found.mime, size: Number(found.size), previewSize: Number(found.bytes) - Number(found.size), digest: found.digest, objectKey: found.object_key, previewKey: found.preview_key };
    return sendPicture(request, reply, files, picture, { forget: true, preview });
  };
  const small = z.object({ size: z.enum(['full', 'preview']).default('full') });
  route.open('GET', own('/logo'), { params, response: Bytes }, ({ request, reply, params: { locator } }) => pictureOf(request, reply, locator, null, true));
  route.open('GET', own('/pictures/:id'), { params: inside, query: small, response: Bytes }, ({ request, reply, params: { locator, id }, query }) => pictureOf(request, reply, locator, id, query.size === 'preview'));

  const most = config.MAX_UPLOAD_BYTES;
  const serverLimit = config.STORAGE_LIMIT_BYTES ?? null;
  // Fewer at once than for the team, so a client can't hold up its work.
  const intoMemory = createTurnstile(Math.max(16_777_216, most), 1);
  const atWork = createTurnstile(1, 1);
  raw.open('POST', own('/pictures/:id'), { params: inside, response: PublicClientPage, status: 201 }, async ({ request, params: { locator, id } }) => {
    const person = await signedIn(request);
    limiter.take(`portal-upload:${person}`, 20, 10 * MINUTE);
    const type = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    if (!PICTURE_TYPES.some((known) => known === type)) throw new AppError('unsupported_media');
    const bytes = Number(request.headers['content-length'] ?? most);
    if (!(bytes > 0)) throw new AppError('bad_request');
    if (bytes > most) throw new AppError('too_large', { message: `Pictures can be up to ${Math.floor(most / 1_048_576)} MB.` });
    await perLink(locator, 'uploads-day', 60, 86_400);
    const link = digest(locator);
    const name = named(request.headers[UPLOAD_NAME]);
    const [objectKey, previewKey] = [newKey(), newKey()];
    const { rows } = await pool.query<{ fresh: boolean }>('SELECT portal.client_upload($1, $2, $3, $4, $5, $6, $7, $8) AS fresh', [person, link, id, tidyName(name), bytes, objectKey, previewKey, serverLimit]);
    if (!rows[0]!.fresh) {
      request.raw.resume();
      return readPage(person, locator);
    }
    const written: string[] = [];
    try {
      await intoMemory(person, bytes, async () => {
        const original = await receive(request, bytes);
        const picture = await atWork(person, 1, () => cleanPicture(original));
        for (const [key, body] of [[objectKey, picture.body], [previewKey, picture.preview]] as const) {
          if (!body) continue;
          written.push(key);
          await files.put(key, body);
        }
        await pool.query('SELECT portal.client_uploaded($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)', [person, link, id, objectKey, tidyName(name, picture.mime), picture.mime, picture.body.length, picture.preview?.length ?? null, picture.width, picture.height, digest(picture.body), serverLimit, uuidv7()]);
      });
    } catch (error) {
      await pool.query('SELECT portal.client_upload_failed($1, $2, $3)', [person, id, objectKey]).catch(() => undefined);
      await Promise.allSettled(written.map((key) => files.remove(key)));
      throw error;
    }
    return readPage(person, locator);
  });
  route.open('POST', own('/leave'), { params, response: Ok }, async ({ request, reply, params: { locator } }) => {
    reply.header('set-cookie', await access.leave(request.headers, home(locator)));
    return OK;
  });
}
