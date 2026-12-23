import { randomBytes } from 'node:crypto';
import { mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type pg from 'pg';
import type { Config } from '../config.ts';
import { createBucketStore, withOlder } from './s3.ts';

/** Keeps bytes under names that say nothing. It knows neither people nor permissions: whoever asks has checked them. */
export interface FileStore {
  put: (key: string, body: Buffer) => Promise<void>;
  /** Null when nothing is stored under this name. */
  read: (key: string) => Promise<Readable | null>;
  remove: (key: string) => Promise<void>;
}

const NAME = /^[0-9a-f]{64}$/;
/** 256 random bits in small letters, so a file system that ignores capitals can't mix two names up. */
export const newKey = (): string => randomBytes(32).toString('hex');

const isMissing = (error: unknown) => (error as { code?: string }).code === 'ENOENT';

/** Files on this machine's disk, outside of everything a web server hands out. */
export function createLocalStore(root: string): FileStore {
  const place = (key: string) => {
    if (!NAME.test(key)) throw new Error('Not a storage name');
    return path.join(root, key.slice(0, 2), key);
  };
  return {
    async put(key, body) {
      const file = place(key);
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      const handle = await open(file, 'wx', 0o600);
      try {
        await handle.writeFile(body);
        await handle.sync();
      } finally {
        await handle.close();
      }
    },
    async read(key) {
      try {
        return (await open(place(key), 'r')).createReadStream();
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    remove: (key) => rm(place(key), { force: true }),
  };
}

const PIECE = 262_144;
function* pieces(body: Buffer) {
  for (let at = 0; at < body.length; at += PIECE) yield body.subarray(at, at + PIECE);
}

/** What was used last, up to `most` bytes in all. What a name stands for never changes, so nothing in here gets old. */
export function createMemory(most: number) {
  const kept = new Map<string, Buffer>();
  let size = 0;
  const drop = (key: string) => {
    size -= kept.get(key)?.length ?? 0;
    kept.delete(key);
  };
  return {
    drop,
    add(key: string, body: Buffer): void {
      drop(key);
      if (body.length > most) return;
      kept.set(key, body);
      size += body.length;
      for (const oldest of kept.keys()) {
        if (size <= most) return;
        drop(oldest);
      }
    },
    find(key: string): Buffer | undefined {
      const body = kept.get(key);
      if (body) {
        kept.delete(key);
        kept.set(key, body);
      }
      return body;
    },
  };
}
const REMEMBERED = 67_108_864;

/**
 * Rows in the database, for a server without a disk that lasts. Meant for modest amounts. Providers charge for what
 * leaves the database, and a new picture is looked at by many people within minutes, so it is read from there once.
 */
export function createDatabaseStore(pool: pg.Pool): FileStore {
  const memory = createMemory(REMEMBERED);
  return {
    async put(key, body) {
      await pool.query('SELECT authz.store_object($1, $2)', [key, body]);
      memory.add(key, body);
    },
    async read(key) {
      let body = memory.find(key);
      if (!body) {
        // The driver receives everything as text. The usual form of bytes would be twice as large, this one a third.
        const { rows } = await pool.query<{ body: string | null }>(`SELECT encode(authz.load_object($1), 'base64') AS body`, [key]);
        if (!rows[0]?.body) return null;
        body = Buffer.from(rows[0].body, 'base64');
        memory.add(key, body);
      }
      return Readable.from(pieces(body), { objectMode: false });
    },
    async remove(key) {
      memory.drop(key);
      await pool.query('SELECT authz.drop_object($1)', [key]);
    },
  };
}

/** `pool` logs in as the role that uses the store: the API adds and reads, the worker removes. */
export function createStore(config: Pick<Config, 'FILE_DRIVER' | 'FILE_ROOT'> & Partial<Config>, pool: pg.Pool): FileStore {
  if (config.FILE_DRIVER === 'local') return createLocalStore(config.FILE_ROOT);
  if (config.FILE_DRIVER === 'database') return createDatabaseStore(pool);
  const bucket = { endpoint: config.S3_ENDPOINT!, region: config.S3_REGION!, bucket: config.S3_BUCKET!, accessKeyId: config.S3_ACCESS_KEY_ID!, secretAccessKey: config.S3_SECRET_ACCESS_KEY! };
  return withOlder(createBucketStore(bucket), createDatabaseStore(pool));
}
