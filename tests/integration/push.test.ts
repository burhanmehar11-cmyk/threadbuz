import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PushState } from '@threadbuz/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { encryptPush } from '../../apps/server/src/lib/push.ts';
import { createWorkspace, PASSWORD, startServer, type Browser, type TestServer } from './support.ts';

let server: TestServer;
/** Plays the service of a browser maker. It sees addresses and sealed bytes, nothing else. */
let service: Server;
let base: string;
let got: { path: string; headers: IncomingHttpHeaders; body: Buffer }[] = [];
let status = 201;
beforeAll(async () => {
  server = await startServer({ HOOKS_ALLOW_LOCAL: 'true', ENABLE_WEB_PUSH: 'true' });
  service = createServer((request, reply) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => {
      got.push({ path: request.url!, headers: request.headers, body: Buffer.concat(parts) });
      reply.writeHead(status).end();
    });
  });
  await new Promise<void>((done) => service.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
});
beforeEach(() => {
  got = [];
  status = 201;
});
afterAll(async () => {
  service.close();
  await server.close();
});
const sql = async (text: string, values: unknown[] = []) => (await server.db.pool('migrator').query(text, values)).rows;
const hkdf = (salt: Buffer, key: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync('sha256', key, salt, info, length));

/** The browser's half: it alone can open what is sent. */
function device() {
  const [pair, auth] = [createECDH('prime256v1'), randomBytes(16)];
  const key = pair.generateKeys();
  return {
    key,
    auth,
    open(body: Buffer): { title: string; body: string; tag: string; path: string } {
      const [salt, from, sealed] = [body.subarray(0, 16), body.subarray(21, 86), body.subarray(86)];
      const shared = hkdf(auth, pair.computeSecret(from), Buffer.concat([Buffer.from('WebPush: info\0'), key, from]), 32);
      const cipher = createDecipheriv('aes-128-gcm', hkdf(salt, shared, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, shared, 'Content-Encoding: nonce\0', 12));
      cipher.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
      return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString()) as ReturnType<ReturnType<typeof device>['open']>;
    },
  };
}
async function listen(who: Browser, path: string, input: object = {}) {
  const phone = device();
  expect((await who.put('/api/v1/push', { endpoint: base + path, p256dh: phone.key.toString('base64url'), auth: phone.auth.toString('base64url'), ...input })).status).toBe(200);
  return phone;
}
async function pair(name: string) {
  const place = await createWorkspace(server, name);
  const [maya, leo] = [await place.add('Maya'), await place.add('Leo')];
  const { body } = await maya.post<{ roomId: string }>(`${place.url}/dms`, { userId: leo.userId });
  return { place, maya, leo, dm: body.roomId };
}

describe('a notification', () => {
  it('is sealed as the standard describes', () => {
    // The example of RFC 8291, appendix A.
    const at = (text: string) => Buffer.from(text, 'base64url');
    const sealed = encryptPush('When I grow up, I want to be a watermelon', { key: at('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'), auth: at('BTBZMqHH6r4Tts7J_aSIgg') }, { privateKey: at('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: at('DGv6ra1nlYgDCS1FRnbzlw'), pad: 0 });
    expect(sealed.toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });

  it('says that there is something new, and who only where that is wanted, but never what', async () => {
    const { place, maya, leo, dm } = await pair('Lock screens');
    const quiet = await listen(leo, '/one');
    await place.send(maya, dm, 'The secret budget is 40');
    await server.flush();
    expect(got).toHaveLength(1);
    expect(quiet.open(got[0]!.body)).toEqual({ title: 'Lock screens', body: 'Something new for you', tag: `${place.id}:${dm}`, path: expect.stringMatching(new RegExp(`^/w/${place.id}/c/${dm}\\?m=[0-9a-f-]{36}$`)) as string });
    const named = await listen(leo, '/one', { names: true });
    await place.send(maya, dm, 'More secrets');
    await place.send(maya, place.generalId, 'Hello @Leo', { mentionIds: [leo.userId] });
    await place.send(maya, place.generalId, 'Nothing for anybody');
    await server.flush();
    expect(got.slice(1).map(({ body }) => named.open(body).body).sort()).toEqual(['Maya mentioned you in #general', 'Maya wrote to you']);
    // The service in between can check who sends, and learns nothing from size or topic.
    const { headers } = got[1]!;
    const [, token, key] = /^vapid t=(\S+), k=(\S+)$/.exec(headers.authorization!)!;
    const [head, claims, signature] = token!.split('.');
    const point = Buffer.from(key!, 'base64url');
    const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toMatchObject({ aud: base, sub: server.config.APP_ORIGIN });
    expect((await leo.get<PushState>('/api/v1/push')).body).toEqual({ key, on: true });
    expect(new Set(got.map(({ body }) => body.length)).size).toBe(1);
    expect(JSON.stringify(got.map((item) => item.headers))).not.toContain(dm);
  });

  it('ends with the session: signing out, ending it from elsewhere and leaving the workspace', async () => {
    const { place, maya, leo, dm } = await pair('Endings');
    const laptop = await server.browser().signIn(leo.email, PASSWORD);
    await listen(leo, '/phone');
    await listen(laptop, '/laptop');
    const ring = async (text: string) => {
      got = [];
      await place.send(maya, dm, text);
      await server.flush();
      return got.map(({ path }) => path).sort();
    };
    expect(await ring('Both')).toEqual(['/laptop', '/phone']);
    await laptop.post('/api/v1/auth/sessions/end-others');
    expect(await ring('One')).toEqual(['/laptop']);
    // Somebody else signs in on the same laptop. The address goes with them.
    await listen(maya, '/laptop');
    expect(await ring('None of Leo’s')).toEqual([]);
    await listen(laptop, '/laptop-2');
    await laptop.post('/api/v1/auth/sign-out');
    expect(await ring('Signed out')).toEqual([]);
    const again = await server.browser().signIn(leo.email, PASSWORD);
    await listen(again, '/again');
    await place.send(maya, dm, 'Too late');
    await place.owner.del(`${place.url}/members/${leo.userId}`);
    got = [];
    await server.flush();
    expect(got).toEqual([]);
  });

  it('stays away in quiet hours, from muted conversations, and when it was read or taken back', async () => {
    const { place, maya, leo, dm } = await pair('Quiet');
    const ring = async (work: () => Promise<unknown>) => {
      got = [];
      await work();
      await server.flush();
      return got.length;
    };
    const write = () => place.send(maya, dm, 'Hello');
    const hour = new Date().getUTCHours();
    const clock = (offset: number) => `${String((hour + offset + 24) % 24).padStart(2, '0')}:00`;
    await listen(leo, '/a', { quiet: { from: clock(-1), to: clock(2) } });
    expect(await ring(write)).toBe(0);
    await listen(leo, '/a', { quietDays: [0, 1, 2, 3, 4, 5, 6] });
    expect(await ring(write)).toBe(0);
    await listen(leo, '/a', { quiet: { from: clock(2), to: clock(-1) } });
    expect(await ring(write)).toBe(1);
    await leo.patch(`${place.url}/rooms/${dm}/preferences`, { muted: true });
    expect(await ring(write)).toBe(0);
    await leo.patch(`${place.url}/rooms/${dm}/preferences`, { muted: false });
    expect(await ring(async () => {
      const { messageId } = (await write()).body as { messageId: string };
      await maya.del(`${place.url}/messages/${messageId}`);
    })).toBe(0);
    expect(await ring(async () => {
      const { seq } = (await write()).body as { seq: string };
      await leo.put(`${place.url}/rooms/${dm}/read`, { seq });
    })).toBe(0);
    // A colleague who looks at ThreadBuz right now needs no phone that rings.
    await sql(`SELECT authz.set_presence($1, $2, gen_random_uuid(), true)`, [place.id, leo.userId]);
    expect(await ring(write)).toBe(0);
  });

  it('forgets a device that took its permission back, and tries again when the service is busy', async () => {
    const { place, maya, leo, dm } = await pair('Gone');
    await listen(leo, '/busy');
    status = 503;
    await place.send(maya, dm, 'One');
    await server.flush();
    status = 410;
    await sql(`UPDATE outbox_jobs SET run_at = now() WHERE state = 'queued' AND kind = 'push.send'`);
    await server.flush();
    expect(got).toHaveLength(2);
    expect((await leo.get<PushState>('/api/v1/push')).body.on).toBe(false);
    await place.send(maya, dm, 'Two');
    await server.flush();
    expect(got).toHaveLength(2);
  });
});
