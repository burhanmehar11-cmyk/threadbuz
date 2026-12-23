import { createCipheriv, createECDH, createHmac, createPrivateKey, createSign, hkdfSync, randomBytes } from 'node:crypto';

const CURVE = 'prime256v1';
const hkdf = (salt: Buffer, key: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync('sha256', key, salt, info, length));

/** The pair of keys that push services know this server by. Made from its own secret, so there is nothing to set up. */
export function pushKeys(secret: string): { publicKey: string; jwt: (audience: string, subject: string, now?: number) => string } {
  const pair = createECDH(CURVE);
  pair.setPrivateKey(createHmac('sha256', secret).update('threadbuz push').digest());
  const point = pair.getPublicKey();
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: pair.getPrivateKey().toString('base64url'), x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return {
    publicKey: point.toString('base64url'),
    jwt(audience, subject, now = Date.now()) {
      const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
      return `${text}.${createSign('sha256').update(text).sign({ key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
    },
  };
}

/** RFC 8291: only the browser that made the key can read it, not the push service in between. */
export function encryptPush(text: string, device: { key: Buffer; auth: Buffer }, given?: { privateKey: Buffer; salt: Buffer; pad: number }): Buffer {
  const own = createECDH(CURVE);
  if (given) own.setPrivateKey(given.privateKey);
  else own.generateKeys();
  const [from, salt] = [own.getPublicKey(), given?.salt ?? randomBytes(16)];
  const shared = hkdf(device.auth, own.computeSecret(device.key), Buffer.concat([Buffer.from('WebPush: info\0'), device.key, from]), 32);
  const cipher = createCipheriv('aes-128-gcm', hkdf(salt, shared, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, shared, 'Content-Encoding: nonce\0', 12));
  const plain = Buffer.from(text);
  // Always the same length, so its size says nothing.
  const sealed = Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.from([2]), Buffer.alloc(given?.pad ?? Math.max(0, 1024 - plain.length))])), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([salt, Buffer.from([0, 0, 16, 0, from.length]), from, sealed]);
}
