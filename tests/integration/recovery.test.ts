import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { bootstrapOptionsFromEnv } from '@threadbuz/db';
import { backup, createLocalStore, createStore, drop, restore, spareName } from '@threadbuz/server';
import { asking, clientOf, desk, mailbox } from './review-support.ts';
import { createWorkspace, startServer, type TestServer, type Workspace } from './support.ts';

const KEY = 'only-for-this-test-0123456789';
let server: TestServer;
let studio: Workspace;
let doomed: Workspace;
let root: string;
const names: string[] = [];
beforeAll(async () => {
  server = await startServer();
  root = await mkdtemp(path.join(tmpdir(), 'tb-backup-'));
  studio = await createWorkspace(server, 'Kept');
  doomed = await createWorkspace(server, 'Doomed');
  const team = desk(server, studio);
  const { messageId, file } = await team.pictureMessage(studio.owner, await studio.createRoom(studio.owner, 'launch'));
  const email = mailbox();
  const draft = (await team.create(studio.owner, asking(messageId, email, { image: { fileId: file.id } }))).body;
  await team.send(studio.owner, draft);
  const client = await clientOf(server, email);
  expect((await client.decide(await client.open(), 'approved')).status).toBe(200);
  // A letter that still waits when the copy is made.
  await server.db.pool('migrator', 1).query(`INSERT INTO outbox_jobs (id, queue, kind, dedupe_key, run_at) VALUES (gen_random_uuid(), 'notify', 'invite.created', gen_random_uuid()::text, now())`);
});
afterAll(async () => {
  for (const name of names) await drop(process.env.ADMIN_DATABASE_URL!, name);
  await rm(root, { recursive: true, force: true });
  await server.close();
});
const copy = () => backup({ url: server.db.urls.migrator, root, key: KEY, files: createStore(server.config, server.db.pool('migrator', 2)), filesInDatabase: false, settings: ['APP_ORIGIN'] });
const target = async (options: { key?: string; set?: string } = {}) => {
  const name = spareName();
  names.push(name);
  const files = createLocalStore(path.join(root, `restored-${name}`));
  const done = await restore({ root, key: options.key ?? KEY, ...(options.set ? { set: options.set } : {}), admin: { ...bootstrapOptionsFromEnv(process.env), database: name }, files: () => files });
  return { done, files, name };
};

it('brings back the same database and pictures, forgets what was deleted since, and sends nothing', async () => {
  const { directory, manifest } = await copy();
  expect(manifest.parts.map(({ name }) => name)).toEqual(['database.dump.gpg', 'files-001.zip.gpg', 'checks.json.gpg', 'settings.json.gpg']);
  // Nothing can be read without the key.
  for (const { name } of manifest.parts) expect((await readFile(path.join(directory, name))).includes('Sola')).toBe(false);
  await expect(target({ key: 'the-wrong-key-0123456789012345' })).rejects.toThrow(/gpg failed/);

  // Deleted after the copy was made. The ledger lies next to the copies.
  await writeFile(path.join(root, 'deletions.json'), JSON.stringify([{ workspaceId: doomed.id, requestedAt: '2026-01-01T00:00:00Z', purgeAfter: '2026-01-08T00:00:00Z' }]));
  const { done, name } = await target();
  expect(done).toMatchObject({ approved: 1, purged: 1, stopped: 3 });
  expect(done.pictures).toBeGreaterThan(0);
  expect(done.messages).toBeGreaterThan(0);
  console.log(`Backup ${Date.parse(manifest.finishedAt) - Date.parse(manifest.startedAt)} ms, restore ${done.seconds.total} s, ${done.rows} rows`);

  const pool = new pg.Pool({ connectionString: done.url, max: 1 });
  try {
    const { rows } = await pool.query('SELECT name FROM workspaces');
    expect(rows).toEqual([{ name: 'Kept' }]);
    expect((await pool.query(`SELECT count(*)::int AS n FROM outbox_jobs WHERE state = 'queued' AND queue <> 'maintenance'`)).rows).toEqual([{ n: 0 }]);
  } finally {
    await pool.end();
  }
  // A server started on the copy works, and the logins have the same limits as before.
  const urls = Object.fromEntries(Object.entries(server.db.urls).map(([role, url]) => [role, Object.assign(new URL(url), { pathname: `/${name}` }).toString()]));
  const app = new pg.Pool({ connectionString: urls.app, max: 1 });
  try {
    expect((await app.query('SELECT count(*)::int AS n FROM messages')).rows).toEqual([{ n: 0 }]);
    await expect(app.query('CREATE TABLE nope (id int)')).rejects.toMatchObject({ code: '42501' });
  } finally {
    await app.end();
  }
}, 60_000);

it('notices a damaged copy before anything is restored, and leaves no half-made database', async () => {
  const { directory } = await copy();
  const file = path.join(directory, 'files-001.zip.gpg');
  const bytes = await readFile(file);
  bytes[bytes.length >> 1]! ^= 1;
  await writeFile(file, bytes);
  await expect(target()).rejects.toThrow('files-001.zip.gpg is damaged');
  const admin = new pg.Pool({ connectionString: process.env.ADMIN_DATABASE_URL, max: 1 });
  try {
    expect((await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [names.at(-1)])).rowCount).toBe(0);
  } finally {
    await admin.end();
  }
}, 60_000);

it('refuses to call a copy complete when a picture is missing, and leaves none behind', async () => {
  const files = { ...createStore(server.config, server.db.pool('migrator', 2)), read: () => Promise.resolve(null) };
  const before = await readdir(root);
  await expect(backup({ url: server.db.urls.migrator, root, key: KEY, files, filesInDatabase: false, settings: [] })).rejects.toThrow('missing in the file storage');
  expect(await readdir(root)).toEqual(before);
}, 60_000);
