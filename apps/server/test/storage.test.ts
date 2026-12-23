import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { stored } from '../src/backup/tools.ts';
import { createBucketStore, sign, type Bucket } from '../src/files/s3.ts';
import { zip } from '../src/lib/zip.ts';

const KEY = 'a'.repeat(64);
const objects = new Map<string, Buffer>();
let answers: number[] = [];
let seen: { method: string; url: string }[] = [];
let bucket: Bucket;
/** Stands in for a bucket. It checks each signature with the same rules, and fails when told to. */
const server = createServer((request: IncomingMessage, response) => {
  const pieces: Buffer[] = [];
  request.on('data', (piece: Buffer) => pieces.push(piece)).on('end', () => {
    const body = Buffer.concat(pieces);
    seen.push({ method: request.method!, url: request.url! });
    const wanted = answers.shift();
    if (wanted) return response.writeHead(wanted).end('<Error/>');
    const time = String(request.headers['x-amz-date']).replace(/(....)(..)(..)T(..)(..)(..)Z/, '$1-$2-$3T$4:$5:$6Z');
    const expected = sign(bucket, request.method!, new URL(request.url!, bucket.endpoint), createHash('sha256').update(body).digest('hex'), new Date(time));
    if (request.headers.authorization !== expected.authorization) return response.writeHead(403).end();
    if (request.method === 'PUT') objects.set(request.url!, body);
    if (request.method === 'DELETE') objects.delete(request.url!);
    const found = objects.get(request.url!);
    if (request.method === 'GET') return found ? response.writeHead(200).end(found) : response.writeHead(404).end();
    return response.writeHead(204).end();
  });
});
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  bucket = { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, region: 'auto', bucket: 'pictures', accessKeyId: 'someone', secretAccessKey: 'whatever' };
});
afterAll(() => void server.close());
beforeEach(() => {
  answers = [];
  seen = [];
});
const read = async (key: string) => {
  const stream = await createBucketStore(bucket).read(key);
  if (!stream) return null;
  const pieces: Buffer[] = [];
  for await (const piece of stream) pieces.push(piece as Buffer);
  return Buffer.concat(pieces).toString();
};

it('signs exactly as the library of the service’s inventor does', () => {
  // The expected signature was made with botocore, from the example keys of the AWS documentation.
  const headers = sign({ endpoint: '', region: 'us-east-1', bucket: '', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }, 'GET', new URL('https://examplebucket.s3.amazonaws.com/test.txt'), createHash('sha256').update('').digest('hex'), new Date('2013-05-24T00:00:00Z'));
  expect(headers['x-amz-date']).toBe('20130524T000000Z');
  expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20130524\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=df548e2ce037944d03f3e68682813b093763996d597cf890ca3d9037fd231eb4$/);
});

it('keeps, reads and removes, and takes only storage names', async () => {
  const store = createBucketStore(bucket);
  expect(await read(KEY)).toBeNull();
  await store.put(KEY, Buffer.from('a picture'));
  expect(seen.at(-1)).toEqual({ method: 'PUT', url: `/pictures/${KEY}` });
  expect(await read(KEY)).toBe('a picture');
  await store.remove(KEY);
  await store.remove(KEY);
  expect(await read(KEY)).toBeNull();
  await expect(store.read('../secret')).rejects.toThrow('Not a storage name');
});

it('tries again when the service stumbles, gives up after three times, and at once when it is refused', async () => {
  const store = createBucketStore(bucket);
  answers = [503, 500];
  await store.put(KEY, Buffer.from('late'));
  expect(seen).toHaveLength(3);
  expect(await read(KEY)).toBe('late');
  seen = [];
  answers = [503, 503, 503, 503];
  await expect(store.put(KEY, Buffer.from('never'))).rejects.toThrow('did not accept PUT (503)');
  expect(seen).toHaveLength(3);
  seen = [];
  answers = [403];
  await expect(store.read(KEY)).rejects.toThrow('did not accept GET (403)');
  expect(seen).toHaveLength(1);
});

it('writes ZIP files whose stored parts can be read back', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'tb-zip-'));
  try {
    const entries = async function* () {
      yield { name: 'ä.txt', content: Buffer.from('eins') };
      yield { name: 'zwei', content: Buffer.alloc(100_000, 7) };
      yield { name: 'leer', content: Buffer.alloc(0) };
    };
    const pieces: Buffer[] = [];
    for await (const piece of zip(entries())) pieces.push(piece);
    const file = path.join(directory, 'a.zip');
    await writeFile(file, Buffer.concat(pieces));
    const found = [];
    for await (const { name, content } of stored(file)) found.push([name, content.length]);
    expect(found).toEqual([['ä.txt', 4], ['zwei', 100_000], ['leer', 0]]);
  } finally {
    await rm(directory, { recursive: true });
  }
});
