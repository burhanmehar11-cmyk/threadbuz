import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSealer, digest, fingerprint, newToken } from '../src/lib/crypto.ts';

const SECRET = 'a test secret that is long enough to be used';

describe('tokens in links', () => {
  it('are 256 random bits that fit into an address as they are', () => {
    const tokens = Array.from({ length: 1000 }, newToken);
    expect(new Set(tokens).size).toBe(1000);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(tokens[0]!, 'base64url')).toHaveLength(32);
  });
  it('leave only something in the database that leads nowhere', () => {
    const token = newToken();
    expect(digest(token)).toHaveLength(32);
    expect(digest(token).equals(digest(token))).toBe(true);
    expect(digest(token).toString('base64url')).not.toContain(token.slice(0, 8));
    expect(fingerprint('maya@example.com')).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(fingerprint('maya@example.com')).not.toBe(fingerprint('maya@example.org'));
  });
});

describe('a sealed value', () => {
  const sealer = createSealer(SECRET);
  const row = randomUUID();

  it('opens again for its own row', () => {
    for (const plain of ['', 'x', newToken(), 'Grüße an Zoë 👋🏽', 'long '.repeat(5000)]) expect(sealer.open(sealer.seal(plain, row), row)).toBe(plain);
    // Another process with the same secret can read it, which is how the worker gets it.
    expect(createSealer(SECRET).open(sealer.seal('link', row), row)).toBe('link');
  });
  it('looks different every time and shows nothing of what is inside', () => {
    const [one, two] = [sealer.seal('the same link', row), sealer.seal('the same link', row)];
    expect(one.equals(two)).toBe(false);
    expect(one.includes('link')).toBe(false);
  });
  it('is worthless in another row, with another secret and after any change', () => {
    const sealed = sealer.seal('a link', row);
    expect(() => sealer.open(sealed, randomUUID())).toThrow();
    expect(() => createSealer(`${SECRET}!`).open(sealed, row)).toThrow();
    for (let at = 0; at < sealed.length; at++) {
      const changed = Buffer.from(sealed);
      changed[at]! ^= 1;
      expect(() => sealer.open(changed, row), `byte ${at}`).toThrow();
    }
    expect(() => sealer.open(sealed.subarray(0, -1), row)).toThrow();
    expect(() => sealer.open(Buffer.alloc(0), row)).toThrow();
  });
});
