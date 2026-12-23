import { createHash } from 'node:crypto';
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet, type JWTPayload } from 'jose';
import { badAddress, send } from '../lib/outgoing.ts';

export interface Service {
  issuer: string;
  authorize: string;
  token: string;
  keys: string;
  /** How the service wants to be shown the client secret. */
  basic: boolean;
}
const get = async (url: string, local: boolean): Promise<Record<string, unknown>> => {
  const value: unknown = JSON.parse((await send(url, { method: 'GET', local })).text);
  if (typeof value !== 'object' || !value) throw new Error('not_an_object');
  return value as Record<string, unknown>;
};

/** What a sign-in service says about itself. Everything it names has to be a public https address too. */
export async function discover(issuer: string, local: boolean): Promise<Service> {
  const about = await get(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, local);
  const address = (name: string) => {
    const value = about[name];
    if (typeof value !== 'string' || badAddress(value, local)) throw new Error(`no_${name}`);
    return value;
  };
  // Otherwise one service could answer in the name of another.
  if (about.issuer !== issuer) throw new Error('other_issuer');
  const methods = about.token_endpoint_auth_methods_supported;
  return { issuer, authorize: address('authorization_endpoint'), token: address('token_endpoint'), keys: address('jwks_uri'), basic: !Array.isArray(methods) || !methods.includes('client_secret_post') };
}

export function authorizeUrl(service: Service, { clientId, redirect, state, nonce, verifier, email }: { clientId: string; redirect: string; state: string; nonce: string; verifier: string; email: string }): string {
  const url = new URL(service.authorize);
  const values = { response_type: 'code', client_id: clientId, redirect_uri: redirect, scope: 'openid email profile', state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', login_hint: email };
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  return url.href;
}

export interface Vouched {
  subject: string;
  email: string;
  name: string;
}
/** Exchanges the code and checks every claim. Throws unless all of it is right. */
export async function redeem(service: Service, { code, clientId, secret, redirect, nonce, verifier }: { code: string; clientId: string; secret: string; redirect: string; nonce: string; verifier: string }, local: boolean): Promise<Vouched> {
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, client_id: clientId });
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  if (service.basic) headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`).toString('base64')}`;
  else form.set('client_secret', secret);
  const answer = JSON.parse((await send(service.token, { body: form.toString(), headers, local })).text) as { id_token?: unknown };
  if (typeof answer.id_token !== 'string') throw new Error('no_id_token');
  const keys = createLocalJWKSet((await get(service.keys, local)) as unknown as JSONWebKeySet);
  const { payload } = await jwtVerify(answer.id_token, keys, { issuer: service.issuer, audience: clientId, algorithms: ['RS256', 'PS256', 'ES256', 'EdDSA'], clockTolerance: 60, maxTokenAge: '15m', requiredClaims: ['sub', 'exp', 'iat'] });
  return check(payload, nonce, clientId);
}
function check(claims: JWTPayload, nonce: string, clientId: string): Vouched {
  if (claims.nonce !== nonce) throw new Error('other_nonce');
  if (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== clientId) throw new Error('other_audience');
  if (claims.email_verified === false || claims.email_verified === 'false') throw new Error('unconfirmed_email');
  // Some services put the address only into the name people sign in with.
  const email = [claims.email, claims.preferred_username].find((value): value is string => typeof value === 'string' && value.includes('@'));
  if (!email) throw new Error('no_email');
  return { subject: claims.sub!, email: email.trim().toLowerCase(), name: typeof claims.name === 'string' ? claims.name : '' };
}
