import { randomFillSync } from 'node:crypto';

/**
 * RFC 9562 version 7 UUID: time ordered, so primary-key inserts stay at the end of the index.
 * Creation time is visible in the value. Anything a stranger could hold (review locators,
 * invite tokens) uses independent random bytes instead.
 */
export function uuidv7(now: number = Date.now()): string {
  const b = Buffer.alloc(16);
  randomFillSync(b, 6);
  b.writeUIntBE(now, 0, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
