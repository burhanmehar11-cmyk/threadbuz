import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Runs one program and connects it. What it complains about is part of the error, which never holds a password: those go through the environment. */
export async function run(command: string, args: string[], { input, output, env, secret }: { input?: Readable; output?: Writable; env?: Record<string, string>; secret?: string } = {}): Promise<string> {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  let said = '';
  let answer = '';
  child.stderr!.setEncoding('utf8').on('data', (text: string) => (said = (said + text).slice(-4000)));
  const ended = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} failed (${code}). ${said.trim()}`))));
  });
  const third = child.stdio[3] as Writable;
  third.on('error', () => undefined);
  third.end(secret ? `${secret}\n` : undefined);
  child.stdin!.on('error', () => undefined);
  if (!output) child.stdout!.setEncoding('utf8').on('data', (text: string) => (answer += text));
  const flows = [output ? pipeline(child.stdout!, output) : null, input ? pipeline(input, child.stdin!) : void child.stdin!.end()];
  // The program's own words explain more than a broken pipe does.
  const results = await Promise.allSettled([ended, ...flows]);
  for (const result of results) if (result.status === 'rejected') throw result.reason as Error;
  return answer;
}

/** GnuPG with a passphrase, so a copy can be opened without this program too. */
const GPG = ['--batch', '--yes', '--quiet', '--no-symkey-cache', '--pinentry-mode', 'loopback', '--passphrase-fd', '3'];
export const seal = (key: string, input: Readable, output: Writable) => run('gpg', [...GPG, '--symmetric', '--cipher-algo', 'AES256', '--compress-algo', 'none', '--output', '-'], { input, output, secret: key });
export const unseal = (key: string, file: string, output: Writable) => run('gpg', [...GPG, '--decrypt', '--output', '-', file], { output, secret: key });

export async function fingerprint(file: string): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const piece of createReadStream(file) as AsyncIterable<Buffer>) {
    hash.update(piece);
    bytes += piece.length;
  }
  return { bytes, sha256: hash.digest('hex') };
}

/** A PostgreSQL program that is new enough for the server: the one on this machine, or the one of the same image. */
export async function postgresTool(name: 'pg_dump' | 'pg_restore', major: number): Promise<(args: string[], url: string, streams?: { input?: Readable; output?: Writable }) => Promise<string>> {
  const version = await run(name, ['--version']).catch(() => '');
  const here = Number(/(\d+)\./.exec(version)?.[1] ?? 0) >= major;
  const image = process.env.POSTGRES_IMAGE || `public.ecr.aws/docker/library/postgres:${major === 18 ? '18.7' : major}`;
  return (args, address, streams = {}) => {
    const url = new URL(address);
    const env = {
      PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      ...(url.searchParams.get('sslmode') ? { PGSSLMODE: url.searchParams.get('sslmode')!, PGSSLROOTCERT: 'system' } : {}),
    };
    return here ? run(name, args, { ...streams, env }) : run('docker', ['run', '--rm', '-i', '--network', 'host', ...Object.keys(env).flatMap((key) => ['-e', key]), image, name, ...args], { ...streams, env });
  };
}

/** The entries of a ZIP file whose content was stored as it is, one after the other. */
export async function* stored(file: string): AsyncGenerator<{ name: string; content: Buffer }> {
  const handle = await open(file, 'r');
  try {
    const read = async (at: number, length: number) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, at);
      if (bytesRead < length) throw new Error('An archive ends too early');
      return buffer;
    };
    const { size } = await handle.stat();
    const end = await read(size - 22, 22);
    if (end.readUInt32LE(0) !== 0x06054b50) throw new Error('This is not one of our archives');
    const directory = await read(end.readUInt32LE(16), end.readUInt32LE(12));
    for (let at = 0; at < directory.length; ) {
      const name = directory.toString('utf8', at + 46, at + 46 + directory.readUInt16LE(at + 28));
      const start = directory.readUInt32LE(at + 42);
      yield { name, content: await read(start + 30 + Buffer.byteLength(name), directory.readUInt32LE(at + 24)) };
      at += 46 + directory.readUInt16LE(at + 28);
    }
  } finally {
    await handle.close();
  }
}
/** Collects what flows into it. For the small parts of a copy. */
export function collect(): { output: Writable; text: () => string } {
  const pieces: Buffer[] = [];
  return { output: new Writable({ write: (piece: Buffer, _encoding, done) => (pieces.push(piece), done()) }), text: () => Buffer.concat(pieces).toString('utf8') };
}
