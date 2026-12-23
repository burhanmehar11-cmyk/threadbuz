import { createHash, createSign, generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Employee {
  sub: string;
  email: string;
  name: string;
  /** Claims a test wants to get wrong. */
  claims?: Record<string, unknown>;
}
/** A company's sign-in service in one small server: it answers like a real one and checks what a real one checks. */
export async function company({ clientId = 'threadbuz', secret = 'a-client-secret' } = {}) {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const wrong = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const codes = new Map<string, { who: Employee; nonce: string; challenge: string; redirect: string }>();
  const state = { forge: false, asked: 0 };
  /** Who is sitting at the browser. With null the page asks nobody and refuses. */
  let employee: Employee | null = null;
  const server = createServer((request, reply) => {
    const url = new URL(request.url!, issuer);
    const json = (value: object, status = 200) => reply.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (url.pathname === '/.well-known/openid-configuration') return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`, token_endpoint_auth_methods_supported: ['client_secret_basic'] });
    if (url.pathname === '/keys') return json({ keys: [{ ...pair.publicKey.export({ format: 'jwk' }), kid: 'one', use: 'sig', alg: 'RS256' }] });
    if (url.pathname === '/authorize') return reply.writeHead(302, { location: visit(url.href) }).end();
    if (url.pathname !== '/token') return json({}, 404);
    let text = '';
    request.on('data', (part) => (text += part));
    request.on('end', () => {
      state.asked++;
      const form = new URLSearchParams(text);
      const known = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      const right = known && request.headers.authorization === `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}` && form.get('redirect_uri') === known.redirect
        && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === known.challenge;
      if (!right) return json({ error: 'invalid_grant' }, 400);
      const now = Math.floor(Date.now() / 1000);
      const { sub, email, name, claims } = known.who;
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const body = `${part({ alg: 'RS256', kid: 'one' })}.${part({ iss: issuer, aud: clientId, sub, email, name, nonce: known.nonce, iat: now, exp: now + 300, ...claims })}`;
      return json({ token_type: 'Bearer', access_token: 'unused', id_token: `${body}.${createSign('sha256').update(body).sign((state.forge ? wrong : pair).privateKey).toString('base64url')}` });
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** What the page of the service does: where does it send this person next? */
  function visit(address: string, who = employee): string {
    const query = new URL(address).searchParams;
    const back = new URL(query.get('redirect_uri')!);
    back.searchParams.set('state', query.get('state')!);
    if (query.get('client_id') !== clientId || !who) back.searchParams.set('error', 'access_denied');
    else {
      const code = createHash('sha256').update(`${Math.random()}`).digest('hex');
      codes.set(code, { who, nonce: query.get('nonce')!, challenge: query.get('code_challenge')!, redirect: query.get('redirect_uri')! });
      back.searchParams.set('code', code);
    }
    return back.href;
  }
  return { issuer, clientId, secret, state, visit, sit: (who: Employee | null) => void (employee = who), close: () => server.close() };
}
