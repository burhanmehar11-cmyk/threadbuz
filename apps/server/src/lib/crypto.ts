import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

/** 256 random bits for links that carry authority. Only `digest` of it is ever stored. */
export const newToken = (): string => randomBytes(32).toString('base64url');
export const digest = (value: string | Buffer): Buffer => createHash('sha256').update(value).digest();
/** Short, stable and not reversible to the input in a log or a counter key. */
export const fingerprint = (value: string): string => digest(value).toString('base64url').slice(0, 22);

/** Encrypts one-time values that must wait in the database, such as a sign-in link in the mail queue. */
export interface Sealer {
  /** `context` names the row the value belongs to, so a sealed value cannot be moved to another row. */
  seal: (plain: string, context: string) => Buffer;
  open: (sealed: Buffer, context: string) => string;
}

const VERSION = 1;
export function createSealer(secret: string): Sealer {
  const key = Buffer.from(hkdfSync('sha256', secret, '', 'threadbuz/outbox/v1', 32));
  return {
    seal(plain, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(context));
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
    },
    open(sealed, context) {
      if (sealed[0] !== VERSION) throw new Error('Unknown sealed value version');
      const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13)).setAAD(Buffer.from(context));
      decipher.setAuthTag(sealed.subarray(13, 29));
      return Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]).toString('utf8');
    },
  };
}
