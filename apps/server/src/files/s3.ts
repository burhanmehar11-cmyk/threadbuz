import { createHash, createHmac } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import type { FileStore } from './store.ts';

export interface Bucket {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const hex = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const mac = (key: Buffer | string, value: string) => createHmac('sha256', key).update(value).digest();
const NOTHING = hex('');

/** Signs one request the way every S3-compatible service expects it (Signature Version 4). Addresses here need no escaping. */
export function sign({ region, accessKeyId, secretAccessKey }: Bucket, method: string, url: URL, payload: string, now = new Date()): Record<string, string> {
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const scope = `${time.slice(0, 8)}/${region}/s3/aws4_request`;
  const headers = { host: url.host, 'x-amz-content-sha256': payload, 'x-amz-date': time };
  const names = Object.keys(headers).join(';');
  const request = [method, url.pathname, '', ...Object.entries(headers).map(([name, value]) => `${name}:${value}`), '', names, payload].join('\n');
  const key = ['s3', 'aws4_request'].reduce((from, part) => mac(from, part), mac(mac(`AWS4${secretAccessKey}`, time.slice(0, 8)), region));
  const signature = mac(key, ['AWS4-HMAC-SHA256', time, scope, hex(request)].join('\n')).toString('hex');
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names}, Signature=${signature}` };
}

const TRIES = 3;
const PATIENCE_MS = 30_000;

/** A private bucket of any S3-compatible service. Passing trouble is tried again twice, then the caller hears of it. */
export function createBucketStore(bucket: Bucket): FileStore {
  const call = async (method: string, key: string, body?: Buffer): Promise<Response> => {
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Not a storage name');
    const url = new URL(`${bucket.endpoint.replace(/\/$/, '')}/${bucket.bucket}/${key}`);
    for (let attempt = 1; ; attempt++) {
      let failure: string;
      try {
        const { host: _, ...headers } = sign(bucket, method, url, body ? hex(body) : NOTHING);
        const response = await fetch(url, { method, headers, redirect: 'error', signal: AbortSignal.timeout(PATIENCE_MS), ...(body ? { body: new Uint8Array(body) } : {}) });
        if (response.ok || response.status === 404) return response;
        await response.body?.cancel();
        failure = String(response.status);
        // Refused for a reason that stays: a wrong key, a missing right.
        if (response.status < 500 && response.status !== 429) attempt = TRIES;
      } catch (error) {
        failure = (error as Error).name;
      }
      if (attempt >= TRIES) throw new Error(`File storage did not accept ${method} (${failure})`);
      await pause(200 * 4 ** (attempt - 1));
    }
  };
  return {
    async put(key, body) {
      const response = await call('PUT', key, body);
      await response.body?.cancel();
      if (!response.ok) throw new Error('File storage has no such bucket');
    },
    async read(key) {
      const response = await call('GET', key);
      if (response.status === 404 || !response.body) {
        await response.body?.cancel();
        return null;
      }
      return Readable.fromWeb(response.body as ReadableStream);
    },
    async remove(key) {
      await (await call('DELETE', key)).body?.cancel();
    },
  };
}

/** For a server that moves its pictures to a bucket: new ones go there, older ones are still found where they were. */
export const withOlder = (store: FileStore, older: FileStore): FileStore => ({
  put: store.put,
  read: async (key) => (await store.read(key)) ?? older.read(key),
  remove: async (key) => {
    await Promise.all([store.remove(key), older.remove(key)]);
  },
});
