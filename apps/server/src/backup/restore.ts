import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bootstrap, createPool, schemaVersion, type BootstrapOptions } from '@threadbuz/db';
import type pg from 'pg';
import type { FileStore } from '../files/store.ts';
import { count, FORMAT, messageDigest, readLedger, sets, type Checks, type Manifest } from './backup.ts';
import { collect, fingerprint, postgresTool, stored, unseal } from './tools.ts';

export interface RestoreOptions {
  root: string;
  /** Name of the copy. The newest one if left out. */
  set?: string;
  key: string;
  /** An administrator of the PostgreSQL server that receives the copy, and the passwords its logins get. */
  admin: Omit<BootstrapOptions, 'environment'>;
  /** Where the pictures go, given the database they belong to. */
  files: (pool: pg.Pool) => FileStore;
  say?: (text: string) => void;
}
export interface Restored {
  set: string;
  url: string;
  seconds: { database: number; files: number; checks: number; total: number };
  tables: number;
  rows: number;
  messages: number;
  approved: number;
  pictures: number;
  purged: number;
  stopped: number;
}

/**
 * Brings one copy back into a new, empty database and proves that it is the same: every count, sampled messages and the
 * exact bytes of every approved picture. Then forgets what was deleted since, and stops everything that would leave the
 * house. Nothing uses the result until somebody points a server at it.
 */
export async function restore({ root, set, key, admin, files, say = () => undefined }: RestoreOptions): Promise<Restored> {
  const started = performance.now();
  const lap = (since: number) => Math.round((performance.now() - since) / 100) / 10;
  const name = set ?? (await sets(root)).at(-1);
  if (!name || !(await sets(root)).includes(name)) throw new Error(name ? `There is no copy named ${name}` : 'There is no copy yet. Run pnpm backup first.');
  const directory = path.join(root, name);
  const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8')) as Manifest;
  if (manifest.format !== FORMAT) throw new Error('This copy was made by another version of the backup');
  for (const part of manifest.parts) {
    const found = await fingerprint(path.join(directory, part.name));
    if (found.sha256 !== part.sha256 || found.bytes !== part.bytes) throw new Error(`${part.name} is damaged`);
  }
  say(`${name}: all ${manifest.parts.length} parts are intact`);
  const sealed = collect();
  await unseal(key, path.join(directory, 'checks.json.gpg'), sealed.output);
  const checks = JSON.parse(sealed.text()) as Checks;

  const work = await mkdtemp(path.join(tmpdir(), 'tb-restore-'));
  const address = new URL(admin.adminUrl);
  address.pathname = `/${admin.database}`;
  const url = address.toString();
  // Fails if it exists: a copy never goes over something else.
  const entry = createPool(admin.adminUrl, { max: 1 });
  try {
    if ((await entry.query('SELECT 1 FROM pg_database WHERE datname = $1', [admin.database])).rowCount) throw new Error(`The database ${admin.database} exists already`);
  } finally {
    await entry.end();
  }
  const failures: string[] = [];
  const same = (what: string, right: boolean) => void (right || failures.push(what));
  let pool: pg.Pool | null = null;
  try {
    let since = performance.now();
    await bootstrap({ ...admin, environment: 'restore' });
    const dump = path.join(work, 'database.dump');
    await unseal(key, path.join(directory, 'database.dump.gpg'), createWriteStream(dump, { mode: 0o600 }));
    const tool = await postgresTool('pg_restore', manifest.postgres);
    await tool(['--exit-on-error', '--no-password', `--dbname=${admin.database}`], url, { input: createReadStream(dump) });
    pool = createPool(url, { max: 4 });
    await pool.query('ANALYZE');
    const seconds = { database: lap(since), files: 0, checks: 0, total: 0 };
    say(`Database restored in ${seconds.database} s`);

    since = performance.now();
    const store = files(pool);
    const expected = new Map(checks.files.map((file) => [file.key, file.digest]));
    let pictures = 0;
    for (const part of manifest.parts.filter((item) => item.name.startsWith('files-'))) {
      const archive = path.join(work, 'files.zip');
      await unseal(key, path.join(directory, part.name), createWriteStream(archive, { mode: 0o600 }));
      for await (const { name: file, content } of stored(archive)) {
        same(`picture ${file.slice(0, 12)}`, expected.get(file) === createHash('sha256').update(content).digest('hex'));
        await store.put(file, content);
        pictures++;
      }
    }
    same('number of pictures', pictures === expected.size);
    seconds.files = lap(since);

    since = performance.now();
    const counts = await count(pool);
    for (const table of new Set([...Object.keys(counts), ...Object.keys(checks.counts)])) same(`rows in ${table} (${counts[table]} instead of ${checks.counts[table]})`, counts[table] === checks.counts[table]);
    same('schema version', (await schemaVersion(pool)) === manifest.schemaVersion);
    const { rows: found } = await pool.query<{ id: string; body: string; sender: string | null }>('SELECT id, body, sender_id AS sender FROM messages WHERE id = ANY ($1::uuid[])', [checks.messages.map(({ id }) => id)]);
    const digests = new Map(found.map((row) => [row.id, messageDigest(row)]));
    for (const { id, digest } of checks.messages) same(`message ${id}`, digests.get(id) === digest);
    for (const { version, key: file, digest } of checks.approved) {
      const stream = await store.read(file);
      const hash = createHash('sha256');
      if (stream) for await (const piece of stream) hash.update(piece as Buffer);
      same(`approved picture of ${version}`, stream !== null && hash.digest('hex') === digest);
    }
    if (failures.length) throw new Error(`The copy differs: ${failures.slice(0, 5).join(', ')}${failures.length > 5 ? ` and ${failures.length - 5} more` : ''}`);

    // Letters that were waiting then must not go out now, and nobody stays signed in from before.
    const { rowCount: stopped } = await pool.query(`UPDATE outbox_jobs SET state = 'cancelled', failure_class = 'restored', sealed = NULL, lease_token = NULL, lease_until = NULL, finished_at = now() WHERE state IN ('queued', 'running') AND queue <> 'maintenance'`);
    await pool.query('DELETE FROM auth.session; DELETE FROM review_auth.session');
    let purged = 0;
    for (const { workspaceId, requestedAt, purgeAfter } of await readLedger(root)) {
      const { rows: [state] } = await pool.query<{ there: boolean; status: string | null }>('SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = $1) AS there', [workspaceId]);
      if (!state?.there) continue;
      await pool.query('INSERT INTO deletions (workspace_id, requested_at, purge_after) VALUES ($1, $2, $3) ON CONFLICT (workspace_id) DO NOTHING', [workspaceId, requestedAt, purgeAfter]);
      if (Date.parse(purgeAfter) <= Date.now()) {
        await pool.query('SELECT authz.purge_workspace($1)', [workspaceId]);
        purged++;
      } else await pool.query(`UPDATE workspaces SET status = 'deleting' WHERE id = $1`, [workspaceId]);
    }
    seconds.checks = lap(since);
    seconds.total = lap(started);
    return { set: name, url, seconds, tables: Object.keys(counts).length, rows: Object.values(counts).reduce((sum, n) => sum + n, 0), messages: checks.messages.length, approved: checks.approved.length, pictures, purged, stopped: stopped ?? 0 };
  } catch (error) {
    await pool?.end();
    pool = null;
    await drop(admin.adminUrl, admin.database);
    throw error;
  } finally {
    await pool?.end();
    await rm(work, { recursive: true, force: true });
  }
}

export async function drop(adminUrl: string, database: string): Promise<void> {
  const pool = createPool(adminUrl, { max: 1 });
  try {
    await pool.query(`DROP DATABASE IF EXISTS "${database.replaceAll('"', '')}" WITH (FORCE)`);
  } finally {
    await pool.end();
  }
}
export const spareName = () => `tb_restore_${randomBytes(6).toString('hex')}`;
export const makeRoom = (directory: string) => mkdir(directory, { recursive: true, mode: 0o700 });
