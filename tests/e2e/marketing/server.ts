/**
 * Builds the three releases and serves each with the server's own delivery code. The two questions a public page can
 * ask are answered by stand-ins, chosen by the cookie `stand-in`. The real answers are tested with real accounts in
 * tests/integration/accounts.test.ts and tests/e2e/app.
 */
import { spawnSync } from 'node:child_process';
import type { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import Fastify from 'fastify';
import { securityHeaders, site } from '../../../apps/server/src/http/site.ts';
import { filesOf, PORTS, type Release } from './releases.ts';

const { status } = spawnSync(process.execPath, ['site/variants.ts'], { cwd: fileURLToPath(new URL('../../../apps/web', import.meta.url)), stdio: 'inherit' });
if (status !== 0) process.exit(status ?? 1);

const PEOPLE = { member: { signedIn: true, workspace: true }, newcomer: { signedIn: true, workspace: false } };
for (const name of ['local', 'pilot', 'launch'] satisfies Release[]) {
  const app = Fastify({ forceCloseConnections: true });
  const hosted = name !== 'local';
  await securityHeaders(app, { APP_ORIGIN: `http://127.0.0.1:${PORTS[name]}`, hosted });
  const page = await site(app, { WEB_ROOT: filesOf(name), hosted, ALLOW_PUBLIC_SIGNUP: name === 'launch' });
  const standIn = (cookie = '') => /(?:^|; )stand-in=(\w+)/.exec(cookie)?.[1];
  app.get('/api/v1/session', async (request, reply) => {
    const who = standIn(request.headers.cookie);
    if (who === 'broken') return reply.code(503).send('unavailable');
    return PEOPLE[who as keyof typeof PEOPLE] ?? { signedIn: false, workspace: false };
  });
  app.get('/readyz', async (request, reply) => {
    const state = standIn(request.headers.cookie);
    if (state === 'broken') return reply.code(502).type('text/html').send('<h1>Bad gateway</h1>');
    return state === 'down' ? reply.code(503).send({ status: 'not_ready', reason: 'database' }) : { status: 'ready' };
  });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api')) return reply.code(404).send({ error: { code: 'not_found' } });
    return page(request, reply) ?? reply.code(404).send();
  });
  // Hosts compress text. Measurements here should see the same sizes.
  app.addHook('onSend', async (request, reply, payload) => {
    if (reply.statusCode !== 200 || !/text|javascript|json|xml/.test(String(reply.getHeader('content-type'))) || !/gzip/.test(String(request.headers['accept-encoding']))) return payload;
    void reply.header('content-encoding', 'gzip').removeHeader('content-length');
    return gzipSync(typeof payload === 'string' || Buffer.isBuffer(payload) ? payload : await buffer(payload as Readable));
  });
  await app.listen({ port: PORTS[name], host: '127.0.0.1' });
}
