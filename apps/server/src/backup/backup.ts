import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { createPool, schemaVersion } from '@threadbuz/db';
import type pg from 'pg';
import type { FileStore } from '../files/store.ts';
import { zip, type Entry } from '../lib/zip.ts';
import { fingerprint, postgresTool, seal } from './tools.ts';

export const FORMAT = 1;
export const SET = /^\d{8}T\d{6}Z$/;
export const DELETIONS = 'deletions.json';
const PART_BYTES = 1_000_000_000;

export interface Manifest {
  format: number;
  startedAt: string;
  finishedAt: string;
  schemaVersion: number | null;
  postgres: number;
  /** Pictures are in archives of their own unless the database itself holds them. */
  filesInDatabase: boolean;
  parts: { name: string; bytes: number; sha256: string }[];
}
/** What a restored copy is compared with. Sealed, because it says something about the content. */
export interface Checks {
  counts: Record<string, number>;
  messages: { id: string; digest: string }[];
  approved: { version: string; key: string; digest: string }[];
  files: { key: string; digest: string }[];
}

export const messageDigest = ({ id, body, sender }: { id: string; body: string; sender: string | null }) => createHash('sha256').update(JSON.stringify([id, sender, body])).digest('hex');

type Query = Pick<pg.PoolClient, 'query'>;
export async function count(db: Query): Promise<Record<string, number>> {
  const { rows } = await db.query<{ schema: string; name: string }>(`SELECT schemaname AS schema, tablename AS name FROM pg_tables WHERE schemaname IN ('public', 'auth', 'review_auth') ORDER BY 1, 2`);
  const counts: Record<string, number> = {};
  for (const { schema, name } of rows) counts[`${schema}.${name}`] = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM "${schema}"."${name}"`)).rows[0]!.n);
  return counts;
}

export interface Ledger {
  workspaceId: string;
  requestedAt: string;
  purgeAfter: string;
}
/** Everything that was ever to be forgotten, also what an older copy still remembers. */
export async function readLedger(root: string): Promise<Ledger[]> {
  const file = path.join(root, DELETIONS);
  return existsSync(file) ? (JSON.parse(await readFile(file, 'utf8')) as Ledger[]) : [];
}

export interface BackupOptions {
  /** The owner of every object, who sees every row. */
  url: string;
  root: string;
  key: string;
  files: FileStore;
  filesInDatabase: boolean;
  /** The names of the settings in use. A new server needs them, and their values belong in a password manager. */
  settings: string[];
  keep?: number;
}

/** One complete, sealed copy of the database and its pictures. It gets its name only when nothing is missing. */
export async function backup({ url, root, key, files, filesInDatabase, settings, keep = 7 }: BackupOptions): Promise<{ directory: string; manifest: Manifest; removed: string[] }> {
  if (key.length < 24) throw new Error('BACKUP_KEY needs at least 24 characters. Keep it away from this server.');
  const startedAt = new Date();
  const name = startedAt.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const directory = path.join(root, `${name}.partial`);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const pool = createPool(url, { max: 2 });
  const parts: Manifest['parts'] = [];
  const add = async (file: string, source: Readable) => {
    const place = path.join(directory, file);
    await seal(key, source, createWriteStream(place, { mode: 0o600 }));
    parts.push({ name: file, ...(await fingerprint(place)) });
  };
  try {
    const client = await pool.connect();
    let checks: Checks;
    let major: number;
    let version: number | null;
    let ledger: Ledger[];
    try {
      // The dump and everything it will be compared with show the same moment.
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const { rows: [at] } = await client.query<{ snapshot: string; major: number }>(`SELECT pg_export_snapshot() AS snapshot, current_setting('server_version_num')::int / 10000 AS major`);
      major = at!.major;
      version = await schemaVersion(pool);
      const sampled = await client.query<{ id: string; body: string; sender: string | null }>('SELECT id, body, sender_id AS sender FROM messages ORDER BY md5(id::text) LIMIT 200');
      const approved = await client.query<Checks['approved'][number]>(`SELECT v.id AS version, a.object_key AS key, encode(a.digest, 'hex') AS digest FROM review_versions v JOIN review_assets a ON a.id = v.asset_id WHERE v.state = 'approved'`);
      const pictures = filesInDatabase ? { rows: [] } : await client.query<Checks['files'][number]>(`
        SELECT key, max(digest) AS digest FROM (
          SELECT object_key AS key, encode(digest, 'hex') AS digest FROM files WHERE state = 'ready' UNION ALL SELECT preview_key, '' FROM files WHERE state = 'ready'
          UNION ALL SELECT object_key, encode(digest, 'hex') FROM review_assets UNION ALL SELECT preview_key, '' FROM review_assets) k WHERE key IS NOT NULL GROUP BY key ORDER BY key`);
      checks = { counts: await count(client), messages: sampled.rows.map((row) => ({ id: row.id, digest: messageDigest(row) })), approved: approved.rows, files: pictures.rows };
      ledger = (await client.query<Ledger>(`SELECT workspace_id AS "workspaceId", requested_at AS "requestedAt", purge_after AS "purgeAfter" FROM deletions`)).rows;
      const dump = await postgresTool('pg_dump', major);
      const pipe = new PassThrough();
      await Promise.all([dump(['--format=custom', '--no-password', `--snapshot=${at!.snapshot}`], url, { output: pipe }).catch((error: unknown) => (pipe.destroy(error as Error), Promise.reject(error as Error))), add('database.dump.gpg', pipe)]);
      await client.query('COMMIT');
    } finally {
      client.release(true);
    }

    const missing: string[] = [];
    const kept: Checks['files'] = [];
    const queue = [...checks.files];
    const pictures = async function* (): AsyncGenerator<Entry> {
      for (let bytes = 0, count = 0; queue.length && bytes < PART_BYTES && count < 50_000; count++) {
        const file = queue.shift()!;
        const stream = await files.read(file.key);
        if (!stream) {
          missing.push(file.key);
          continue;
        }
        const pieces: Buffer[] = [];
        for await (const piece of stream) pieces.push(piece as Buffer);
        const content = Buffer.concat(pieces);
        const digest = createHash('sha256').update(content).digest('hex');
        if (file.digest && file.digest !== digest) throw new Error(`The stored picture ${file.key.slice(0, 12)}… is damaged`);
        kept.push({ key: file.key, digest });
        bytes += content.length;
        yield { name: file.key, content };
      }
    };
    for (let part = 1; queue.length; part++) await add(`files-${String(part).padStart(3, '0')}.zip.gpg`, Readable.from(zip(pictures()), { objectMode: false }));
    if (missing.length) {
      // A picture that was deleted while this ran is no loss. One that is still referred to is.
      const { rows } = await pool.query<{ key: string }>('SELECT k AS key FROM unnest($1::text[]) k WHERE authz.known_object(k)', [missing]);
      if (rows.length) throw new Error(`${rows.length} pictures are missing in the file storage`);
    }
    await add('checks.json.gpg', Readable.from([JSON.stringify({ ...checks, files: kept } satisfies Checks)]));
    await add('settings.json.gpg', Readable.from([JSON.stringify({ roles: ['migrator', 'app', 'worker', 'review_portal', 'ops_reader'], settings })]));

    const manifest: Manifest = { format: FORMAT, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), schemaVersion: version, postgres: major, filesInDatabase, parts };
    await writeFile(path.join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    const known = new Map([...(await readLedger(root)), ...ledger].map((entry) => [entry.workspaceId, entry]));
    await writeFile(path.join(root, DELETIONS), JSON.stringify([...known.values()]), { mode: 0o600 });
    await rename(directory, path.join(root, name));
    await writeFile(path.join(root, 'latest.json'), JSON.stringify({ set: name, finishedAt: manifest.finishedAt }), { mode: 0o600 });
    const old = (await sets(root)).slice(0, -keep);
    for (const each of old) await rm(path.join(root, each), { recursive: true });
    return { directory: path.join(root, name), manifest, removed: old };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  } finally {
    await pool.end();
  }
}
/** Complete sets only, the oldest first. */
export const sets = async (root: string) => (existsSync(root) ? (await readdir(root)).filter((name) => SET.test(name)).sort() : []);
