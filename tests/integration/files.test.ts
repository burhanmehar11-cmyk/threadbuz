import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readdir, rm, stat } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UPLOAD_ID, UPLOAD_NAME, type Bootstrap, type EventPage, type FilePage, type FileRef, type Message, type MessagePage, type ThreadPage } from '@threadbuz/contracts';
import { createStore, newKey, purgeDiscarded } from '@threadbuz/server';
import { createWorkspace, ORIGIN, startServer, type Browser, type TestServer, type Workspace } from './support.ts';

const make = (width: number, height: number, background = '#ff7a1a') => sharp({ create: { width, height, channels: 3, background } });
const noisy = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 40 } } });
let small: Buffer;
let large: Buffer;
beforeAll(async () => {
  [small, large] = await Promise.all([make(400, 300).png().toBuffer(), noisy(1600, 1200).jpeg({ quality: 90 }).toBuffer()]);
});

/** Everything below holds for both places where pictures can be kept. */
describe.each(['local', 'database'] as const)('pictures kept in the %s store', (driver) => {
  let server: TestServer;
  let studio: Workspace;
  let maya: Browser;
  let leo: Browser;
  let room: string;
  const owner = () => server.db.pool('migrator', 1);
  const usage = async (workspace = studio) =>
    (await owner().query<{ stored: number; reserved: number }>('SELECT storage_bytes::float8 AS stored, reserved_bytes::float8 AS reserved FROM usage WHERE workspace_id = $1', [workspace.id])).rows[0]!;
  const rows = async () => (await owner().query<{ state: string; keys: string[] }>(`SELECT state, array_remove(ARRAY[object_key, preview_key], NULL) AS keys FROM files`)).rows;
  /** What really lies in the store, seen from outside. */
  const objects = async (): Promise<string[]> =>
    driver === 'local'
      ? (await readdir(server.config.FILE_ROOT, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name)
      : (await owner().query<{ key: string }>('SELECT key FROM stored_objects')).rows.map((row) => row.key);
  /** Nothing is stored that no file knows, and nothing is missing. */
  const tidy = async () => expect((await objects()).sort()).toEqual((await rows()).filter((row) => row.state === 'ready').flatMap((row) => row.keys).sort());
  const upload = (who: Browser, picture = small, options: Parameters<Browser['upload']>[2] = {}, roomId = room) => who.upload(`${studio.url}/rooms/${roomId}/files`, picture, options);
  const share = async (who: Browser, picture = small, options: Parameters<Browser['upload']>[2] = {}, roomId = room, rootId: string | null = null) => {
    const file = (await upload(who, picture, options, roomId)).body;
    const sent = await who.post<{ message: Message }>(`${studio.url}/rooms/${roomId}/messages`, { clientMessageId: randomUUID(), body: '', rootId, fileIds: [file.id] });
    expect(sent.status).toBe(200);
    return { file, message: sent.body.message };
  };
  const look = (who: Browser, id: string, query = '') => who.get(`${studio.url}/files/${id}${query}`);

  beforeAll(async () => {
    server = await startServer({ FILE_DRIVER: driver });
    studio = await createWorkspace(server);
    maya = await studio.add('Maya');
    leo = await studio.add('Leo');
  });
  afterAll(() => server.close());
  beforeEach(async () => {
    await owner().query('DELETE FROM files');
    await server.flush();
    room = await studio.createRoom(maya, `sola-${randomUUID().slice(0, 6)}`, 'private', [leo.userId]);
  });

  it('are cleaned, measured and shown to the people in the conversation once they are sent', async () => {
    const answer = await upload(maya, large, { name: 'Friday hero.jpeg', type: 'image/jpeg' });
    expect(answer.status).toBe(201);
    const file = answer.body;
    expect(file).toEqual({ id: file.id, name: 'Friday hero.jpeg', mime: 'image/jpeg', bytes: expect.any(Number), width: 1600, height: 1200 });
    // Before it is sent it is nobody else's business.
    expect([(await look(maya, file.id)).status, (await look(leo, file.id)).status]).toEqual([200, 404]);
    expect((await leo.get<FilePage>(`${studio.url}/files?room=${room}`)).body.files).toEqual([]);

    const sent = await maya.post<{ message: Message }>(`${studio.url}/rooms/${room}/messages`, { clientMessageId: randomUUID(), body: '', fileIds: [file.id] });
    expect(sent.body.message).toMatchObject({ body: '', files: [file] });
    const [seen] = (await leo.get<MessagePage>(`${studio.url}/rooms/${room}/messages`)).body.messages;
    expect(seen!.files).toEqual([file]);
    expect((await leo.get<EventPage>(`${studio.url}/rooms/${room}/events?after=0`)).body.messages.at(-1)!.files).toEqual([file]);

    const full = await look(leo, file.id);
    expect(full.bytes).toHaveLength(file.bytes);
    expect(await sharp(full.bytes).metadata()).toMatchObject({ format: 'jpeg', width: 1600, height: 1200 });
    expect(full.headers).toMatchObject({
      'content-type': 'image/jpeg',
      'content-length': String(file.bytes),
      'cache-control': 'private, no-cache',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      'content-disposition': `inline; filename="Friday hero.jpeg"; filename*=UTF-8''Friday%20hero.jpeg`,
    });
    const preview = await look(leo, file.id, '?size=preview');
    expect(preview.headers).toMatchObject({ 'content-type': 'image/webp', 'content-length': String(preview.bytes.length), 'content-disposition': expect.stringContaining('Friday hero.webp') });
    expect(await sharp(preview.bytes).metadata()).toMatchObject({ width: 960, height: 720 });
    expect((await look(leo, file.id, '?save=1')).headers['content-disposition']).toMatch(/^attachment;/);
    expect((await usage()).stored).toBe(full.bytes.length + preview.bytes.length);
    await tidy();
  });

  it('are asked for again before every use, and refused as soon as somebody may no longer see them', async () => {
    const { file } = await share(maya);
    const first = await look(leo, file.id);
    const etag = String(first.headers.etag);
    const again = (tag: string) => leo.request('GET', `${studio.url}/files/${file.id}`, undefined, { 'if-none-match': tag });
    expect(await again(etag)).toMatchObject({ status: 304, bytes: Buffer.alloc(0) });
    expect((await again(`"other", W/${etag}`)).status).toBe(304);
    expect((await again('"other"')).status).toBe(200);
    // A small picture is its own small copy. That of a large one is something else.
    expect((await look(leo, file.id, '?size=preview')).headers.etag).toBe(etag);
    const { file: big } = await share(maya, large, { type: 'image/jpeg' });
    expect((await look(leo, big.id, '?size=preview')).headers.etag).not.toBe((await look(leo, big.id)).headers.etag);
    await maya.del(`${studio.url}/rooms/${room}/members/${leo.userId}`);
    expect((await again(etag)).status).toBe(404);
    expect((await leo.get<FilePage>(`${studio.url}/files`)).body.files).toEqual([]);
  });

  it('stay inside their workspace and their conversation, even for its owner', async () => {
    const { file } = await share(maya);
    const other = await createWorkspace(server, 'Harbor');
    for (const [who, url] of [[studio.owner, studio.url], [other.owner, studio.url], [other.owner, other.url], [server.browser(), studio.url]] as const) {
      const answer = await who.get(`${url}/files/${file.id}`);
      expect([401, 404]).toContain(answer.status);
    }
    expect((await studio.owner.get(`${studio.url}/files?room=${room}`)).body).toEqual({ files: [], next: null });
    expect((await other.owner.upload(`${studio.url}/rooms/${room}/files`, small)).status).toBe(404);
    expect((await studio.owner.upload(`${studio.url}/rooms/${room}/files`, small)).code).toBe('not_found');
    expect((await server.browser().upload(`${studio.url}/rooms/${room}/files`, small)).status).toBe(401);
    expect((await maya.request('POST', `${studio.url}/rooms/${room}/files`, small, { 'content-type': 'image/png', [UPLOAD_ID]: randomUUID(), origin: 'https://evil.example' })).code).toBe('origin_rejected');
    // Reading a public channel is not taking part in it.
    expect((await upload(leo, small, {}, await studio.createRoom(maya, `open-${randomUUID().slice(0, 6)}`))).code).toBe('forbidden');
  });

  it('go into one message only, and only from the hands of who uploaded them', async () => {
    const mine = (await upload(maya)).body.id;
    const his = (await upload(leo)).body.id;
    const elsewhere = (await upload(maya, small, {}, await studio.createRoom(maya, `other-${randomUUID().slice(0, 6)}`))).body.id;
    const send = (who: Browser, ...fileIds: string[]) => who.post<{ message: Message }>(`${studio.url}/rooms/${room}/messages`, { clientMessageId: randomUUID(), body: 'Look', fileIds });
    for (const ids of [[his], [elsewhere], [randomUUID()], [mine, mine], [mine, his]]) expect((await send(maya, ...ids)).code).toBe('conflict');
    expect((await maya.get<MessagePage>(`${studio.url}/rooms/${room}/messages`)).body.messages).toEqual([]);
    const second = (await upload(maya, small, { name: 'second.png' })).body.id;
    expect((await send(maya, second, mine)).body.message.files.map((file) => file.id)).toEqual([second, mine]);
    expect((await send(maya, mine)).code).toBe('conflict');
    // A retry of the same message is still the same message.
    const clientMessageId = randomUUID();
    const third = (await upload(maya)).body.id;
    const post = () => maya.post<{ messageId: string; duplicate: boolean; message: Message }>(`${studio.url}/rooms/${room}/messages`, { clientMessageId, body: '', fileIds: [third] });
    const [one, two] = [await post(), await post()];
    expect(two.body).toMatchObject({ messageId: one.body.messageId, duplicate: true, message: { files: [{ id: third }] } });
  });

  it('go with their message, and free the space they took', async () => {
    const { file, message } = await share(maya, large, { type: 'image/jpeg' });
    const reply = await share(leo, small, {}, room, message.id);
    expect((await maya.get<ThreadPage>(`${studio.url}/messages/${message.id}/thread`)).body.replies[0]!.files).toHaveLength(1);
    expect(await objects()).toHaveLength(3);
    const gone = await maya.del<Message>(`${studio.url}/messages/${message.id}`);
    expect(gone.body).toMatchObject({ body: '', files: [], replyCount: 1 });
    expect((await look(maya, file.id)).status).toBe(404);
    expect((await look(maya, reply.file.id)).status).toBe(200);
    await server.flush();
    expect(await objects()).toHaveLength(1);
    expect(await usage()).toEqual({ stored: (await look(maya, reply.file.id)).bytes.length, reserved: 0 });
    await tidy();
  });

  it('can be uploaded again when the answer was lost, and count once', async () => {
    const id = randomUUID();
    const first = await upload(maya, small, { id, name: 'one.png' });
    const again = await upload(maya, small, { id, name: 'one.png' });
    expect(again.body).toEqual(first.body);
    expect(await upload(maya, await make(10, 10).png().toBuffer(), { id })).toMatchObject({ status: 409, code: 'idempotency_mismatch' });
    // Somebody else's upload of that name has nothing to do with it.
    expect((await upload(leo, small, { id })).body.id).not.toBe(first.body.id);
    expect(await rows()).toHaveLength(2);
    // An attempt that never finished makes way for the next one.
    await owner().query(`INSERT INTO files (id, workspace_id, room_id, owner_id, upload_id, name, bytes, object_key, expires_at) VALUES ($1, $2, $3, $4, $1, 'cut off', 5000, $5, now() + interval '1 hour')`, [randomUUID(), studio.id, room, maya.userId, newKey()]);
    const [stuck] = (await owner().query<{ id: string }>(`SELECT upload_id AS id FROM files WHERE state = 'reserved'`)).rows;
    expect((await upload(maya, small, { id: stuck!.id })).status).toBe(201);
    expect((await usage()).reserved).toBe(0);
    await tidy();
  });

  it('leave nothing behind when they are refused', async () => {
    const before = await usage();
    const refused = async (picture: Buffer, options: Parameters<Browser['upload']>[2] = {}) => (await upload(maya, picture, options)).code;
    expect(await refused(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), { type: 'image/svg+xml' })).toBe('unsupported_media');
    expect(await refused(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), { type: 'image/png' })).toBe('unsupported_media');
    expect(await refused(small, { type: 'application/json' })).toBe('unsupported_media');
    expect(await refused(small.subarray(0, 100))).toBe('unsupported_media');
    expect(await refused(await make(5000, 4001).png().toBuffer())).toBe('too_large');
    expect(await refused(Buffer.concat([small, Buffer.alloc(server.config.MAX_UPLOAD_BYTES)]))).toBe('too_large');
    expect((await maya.request('POST', `${studio.url}/rooms/${room}/files`, small, { 'content-type': 'image/png' })).code).toBe('bad_request');
    expect(await usage()).toEqual(before);
    expect(await rows()).toEqual([]);
    await server.flush();
    expect(await objects()).toEqual([]);
  });

  it('take no more space than the plan has, however many arrive at once', async () => {
    const one = (await upload(maya, large, { type: 'image/jpeg' })).body;
    const taken = (await usage()).stored;
    // Room for two more, but not for what six announce.
    await owner().query('UPDATE entitlements SET storage_limit = $2 WHERE workspace_id = $1', [studio.id, taken * 3 + 1000]);
    try {
      const answers = await Promise.all(Array.from({ length: 6 }, (_, index) => upload(index % 2 ? maya : leo, large, { type: 'image/jpeg' })));
      expect(answers.filter((answer) => answer.status === 201).length).toBeLessThanOrEqual(2);
      expect(new Set(answers.filter((answer) => answer.status !== 201).map((answer) => answer.code))).toEqual(new Set(['storage_limit']));
      const { stored, reserved } = await usage();
      expect(stored).toBeLessThanOrEqual(taken * 3 + 1000);
      expect(reserved).toBe(0);
      const { rows: sums } = await owner().query<{ sum: number }>('SELECT sum(bytes)::float8 AS sum FROM files WHERE workspace_id = $1', [studio.id]);
      expect(sums[0]!.sum).toBe(stored);
      // Taking one back makes room at once.
      expect((await maya.del(`${studio.url}/files/${one.id}`)).status).toBe(200);
      expect((await usage()).stored).toBe(stored - taken);
    } finally {
      await owner().query('UPDATE entitlements SET storage_limit = 50000000000 WHERE workspace_id = $1', [studio.id]);
    }
    await server.flush();
    await tidy();
  });

  /** Announces an upload and sends only its beginning. */
  const begin = async (headers: Record<string, string | number> = {}) => {
    const url = await server.listen();
    const started = httpRequest(`${url}${studio.url}/rooms/${room}/files`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: maya.cookie, 'content-type': 'image/png', 'content-length': 50_000, [UPLOAD_ID]: randomUUID(), [UPLOAD_NAME]: 'cut.png', ...headers },
    });
    started.on('error', () => undefined);
    started.write(small.subarray(0, 60));
    return started;
  };

  it('are refused before they travel, if they can be', async () => {
    const answer = async (headers: Record<string, string | number>) => {
      const started = await begin(headers);
      const [response] = (await once(started, 'response')) as [IncomingMessage];
      started.destroy();
      return response.statusCode;
    };
    expect(await answer({ cookie: '' })).toBe(401);
    expect(await answer({ origin: 'https://evil.example' })).toBe(403);
    expect(await answer({ 'content-type': 'image/gif' })).toBe(415);
    expect(await answer({ 'content-length': 11_000_000 })).toBe(413);
    await owner().query('UPDATE entitlements SET storage_limit = 40000 WHERE workspace_id = $1', [studio.id]);
    expect(await answer({}).finally(() => owner().query('UPDATE entitlements SET storage_limit = 50000000000 WHERE workspace_id = $1', [studio.id]))).toBe(409);
    expect(await rows()).toEqual([]);
  });

  it('are given up when the connection breaks', async () => {
    const cut = await begin();
    await expect.poll(async () => (await usage()).reserved).toBe(50_000);
    cut.destroy();
    await expect.poll(async () => (await usage()).reserved).toBe(0);
    expect(await rows()).toEqual([]);
    expect(await objects()).toEqual([]);
  });

  it('disappear by themselves when nobody sends them', async () => {
    const waiting = (await upload(maya)).body;
    const { file: sent } = await share(maya);
    await owner().query(`UPDATE files SET expires_at = now() - interval '1 minute' WHERE expires_at IS NOT NULL`);
    await owner().query(`DELETE FROM outbox_jobs`);
    await owner().query(`INSERT INTO outbox_jobs (id, queue, kind, dedupe_key) VALUES ($1::uuid, 'maintenance', 'maintenance.hourly', $1::text)`, [randomUUID()]);
    await server.flush();
    expect([(await look(maya, waiting.id)).status, (await look(maya, sent.id)).status]).toEqual([404, 200]);
    expect(await objects()).toHaveLength(1);
    await tidy();
  });

  it('are listed newest first, page by page, with where they were sent', async () => {
    const shared = [];
    for (let index = 0; index < 5; index++) shared.unshift((await share(maya, small, { name: `n${index}.png` })).file.id);
    const reply = await share(leo, small, { name: 'reply.png' }, room, (await maya.get<MessagePage>(`${studio.url}/rooms/${room}/messages`)).body.messages[0]!.id);
    await upload(maya);
    const page = async (query: string) => (await leo.get<FilePage>(`${studio.url}/files?${query}`)).body;
    const first = await page(`room=${room}&limit=4`);
    expect(first.files.map((file) => file.id)).toEqual([reply.file.id, ...shared.slice(0, 3)]);
    expect(first.files[0]).toMatchObject({ roomId: room, messageId: reply.message.id, rootId: reply.message.rootId, ownerId: leo.userId, name: 'reply.png' });
    const rest = await page(`room=${room}&limit=4&before=${first.next}`);
    expect(rest).toMatchObject({ files: [{ id: shared[3] }, { id: shared[4] }], next: null });
    expect((await page('limit=60')).files).toHaveLength(6);
  });

  it('keep the names people gave them', async () => {
    const { body } = await upload(maya, small, { name: 'نان اور پنیر.png' });
    expect(body.name).toBe('نان اور پنیر.png');
    const { headers } = await look(maya, body.id, '?save=1');
    expect(headers['content-disposition']).toBe(`attachment; filename="___ ___ ____.png"; filename*=UTF-8''${encodeURIComponent('نان اور پنیر.png')}`);
  });

  it('can’t be added where nobody can write', async () => {
    await maya.patch(`${studio.url}/rooms/${room}`, { archived: true });
    expect((await upload(maya)).code).toBe('room_archived');
    await maya.patch(`${studio.url}/rooms/${room}`, { archived: false });
    const file = (await upload(maya)).body.id;
    await owner().query(`UPDATE workspaces SET status = 'read_only' WHERE id = $1`, [studio.id]);
    try {
      expect((await upload(maya)).code).toBe('workspace_read_only');
      expect((await look(maya, file)).status).toBe(200);
    } finally {
      await owner().query(`UPDATE workspaces SET status = 'active' WHERE id = $1`, [studio.id]);
    }
  });

  it('are named by the server, where nobody can guess them', async () => {
    await share(maya, large, { type: 'image/jpeg' });
    const names = await objects();
    expect(names).toHaveLength(2);
    for (const name of names) expect(name).toMatch(/^[0-9a-f]{64}$/);
    const page = JSON.stringify((await maya.get(`${studio.url}/files`)).body) + JSON.stringify((await maya.get(`${studio.url}/rooms/${room}/messages`)).body);
    for (const name of names) expect(page).not.toContain(name);
    if (driver === 'local') {
      const [folder] = await readdir(server.config.FILE_ROOT);
      expect(((await stat(path.join(server.config.FILE_ROOT, folder!))).mode & 0o777).toString(8)).toBe('700');
      expect(((await stat(path.join(server.config.FILE_ROOT, names[0]!.slice(0, 2), names[0]!))).mode & 0o777).toString(8)).toBe('600');
    }
    // A picture that got lost is an answer, not a crash. The server that took it may remember it, so another one is asked.
    if (driver === 'local') await rm(server.config.FILE_ROOT, { recursive: true });
    else await owner().query('DELETE FROM stored_objects');
    const [lost] = (await maya.get<FilePage>(`${studio.url}/files`)).body.files;
    const other = await startServer({ FILE_DRIVER: driver, FILE_ROOT: server.config.FILE_ROOT }, server.db);
    try {
      expect((await look(maya.at(other.carry), lost!.id)).code).toBe('not_found');
    } finally {
      await other.close();
    }
  });

  it('tell the application how large they may be', async () => {
    expect((await maya.get<Bootstrap>(`${studio.url}/bootstrap`)).body.limits).toEqual({ uploadBytes: 10_485_760, callPeople: 0 });
  });

  it('are cleared away even if one of them can’t be', async () => {
    const shared = [(await share(maya)).file.id, (await share(maya)).file.id, (await share(maya)).file.id];
    const names = (await objects()).sort();
    await owner().query('DELETE FROM files WHERE id = ANY ($1)', [shared]);
    const stubborn = { ...server.worker.files, remove: (key: string) => (key === names[0] ? Promise.reject(new Error('stuck')) : server.worker.files.remove(key)) };
    await expect(purgeDiscarded(server.worker.pool, stubborn)).rejects.toThrow('1 stored objects could not be removed');
    expect(await objects()).toEqual([names[0]]);
    await server.flush();
    expect(await objects()).toEqual([]);
  });

  it('come back byte for byte on a server that didn’t take them, and are fetched there once', async () => {
    const { file } = await share(maya, large);
    const { bytes } = await look(leo, file.id);
    expect(bytes).toHaveLength(file.bytes);
    const { rows: [stored] } = await owner().query<{ key: string }>('SELECT object_key AS key FROM files WHERE id = $1', [file.id]);
    const pool = server.db.pool('app', 1);
    let asked = 0;
    const counted = new Proxy(pool, { get: (target, name) => (name === 'query' ? (text: string, values: unknown[]) => (asked++, pool.query(text, values)) : Reflect.get(target, name)) });
    const elsewhere = createStore(server.config, counted);
    for (let round = 0; round < 2; round++) expect(Buffer.concat(await (await elsewhere.read(stored!.key))!.toArray()).equals(bytes)).toBe(true);
    expect(asked).toBe(driver === 'database' ? 1 : 0);
  });

  it('take bytes only under names that a file has', async () => {
    const store = createStore(server.config, server.db.pool('app', 1));
    if (driver === 'local') {
      await expect(store.put('../../outside', small)).rejects.toThrow('Not a storage name');
      expect(await store.read('0'.repeat(64))).toBeNull();
      await store.remove('0'.repeat(64));
    } else {
      await expect(store.put('0'.repeat(64), small)).rejects.toMatchObject({ code: 'TB409' });
      expect(await store.read('0'.repeat(64))).toBeNull();
      for (const role of ['app', 'worker', 'review_portal'] as const) await expect(server.db.pool(role, 1).query('SELECT * FROM stored_objects')).rejects.toMatchObject({ code: '42501' });
      await expect(server.db.pool('review_portal', 1).query('SELECT authz.load_object($1)', ['x'])).rejects.toMatchObject({ code: '42501' });
    }
  });
});

describe('one store for a whole server', () => {
  it('can have a limit of its own', async () => {
    const server = await startServer({ FILE_DRIVER: 'database', STORAGE_LIMIT_BYTES: '6000', MAX_UPLOAD_BYTES: '20000' });
    try {
      const [first, second] = [await createWorkspace(server, 'One'), await createWorkspace(server, 'Two')];
      const picture = await noisy(40, 40).png().toBuffer();
      expect(picture.length).toBeGreaterThan(3000);
      expect((await first.owner.upload(`${first.url}/rooms/${first.generalId}/files`, picture)).status).toBe(201);
      expect(await second.owner.upload(`${second.url}/rooms/${second.generalId}/files`, picture)).toMatchObject({ status: 409, code: 'storage_full' });
      expect((await second.owner.get<Bootstrap>(`${second.url}/bootstrap`)).body.limits.uploadBytes).toBe(20_000);
    } finally {
      await server.close();
    }
  });
});

it('a slow start is not a lost upload', async () => {
  // Several people send large pictures at the same moment. All arrive, none is mixed up with another.
  const server = await startServer();
  try {
    const studio = await createWorkspace(server);
    const pictures = await Promise.all(Array.from({ length: 12 }, (_, index) => make(900 + index, 700, `rgb(${index * 20}, 40, 90)`).png().toBuffer()));
    const answers = await Promise.all(pictures.map((picture) => studio.owner.upload(`${studio.url}/rooms/${studio.generalId}/files`, picture)));
    expect(answers.map((answer) => answer.body.width)).toEqual(pictures.map((_, index) => 900 + index));
    const seen = await Promise.all(answers.map((answer) => studio.owner.get(`${studio.url}/files/${(answer.body as FileRef).id}`)));
    for (const [index, answer] of seen.entries()) expect((await sharp(answer.bytes).metadata()).width).toBe(900 + index);
  } finally {
    await server.close();
  }
}, 30_000);

