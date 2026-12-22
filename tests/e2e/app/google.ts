/**
 * Loaded into the tested server only, by scripts/e2e.ts. Answers the one question the server asks Google directly: whose
 * code is this? The page on which people choose their account is played by the test, see `google` in support.ts. The
 * application has no switch for either.
 */
import type { GoogleAccount } from './support.ts';

const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (String(input instanceof Request ? input.url : input) !== 'https://oauth2.googleapis.com/token') return real(input, init);
  const code = new URLSearchParams(String(init?.body)).get('code') ?? '';
  const who = JSON.parse(Buffer.from(code, 'base64url').toString()) as GoogleAccount;
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_ID, sub: `google-${who.email}`, email: who.email, email_verified: who.confirmed ?? true, name: who.name, iat: now, exp: now + 3600 };
  return Response.json({ access_token: 'stand-in', id_token: `${part({ alg: 'RS256', kid: 'stand-in' })}.${part(claims)}.c2ln`, token_type: 'Bearer', expires_in: 3600, scope: 'openid email profile' });
};
