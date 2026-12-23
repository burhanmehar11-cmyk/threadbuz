/**
 * backup                      One sealed copy of the database and its pictures in BACKUP_ROOT.
 * verify [set]                Brings it back into a database that is thrown away again, and compares.
 * restore <database> [set]    The same into a new database that stays. Nothing uses it until DATABASE_URL points there.
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootstrapOptionsFromEnv, createPool } from '@threadbuz/db';
import { backup } from '../backup/backup.ts';
import { drop, makeRoom, restore, spareName } from '../backup/restore.ts';
import { loadConfig } from '../config.ts';
import { createDatabaseStore, createLocalStore, createStore } from '../files/store.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);
const say = (text: string) => void process.stdout.write(`${text}\n`);
const need = (key: string) => {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not set.`);
  return value;
};
const place = path.resolve(root, process.env.BACKUP_ROOT || 'var/backups');
const [command, ...rest] = process.argv.slice(2).filter((arg) => arg !== '--');

try {
  const key = need('BACKUP_KEY');
  if (command === 'backup') {
    // A hosted database is reached with its owner's address. Its pictures are inside it.
    const hosted = process.env.BACKUP_DATABASE_URL;
    const url = hosted || need('MIGRATION_DATABASE_URL');
    const pool = createPool(url, { max: 2 });
    try {
      const config = hosted ? null : loadConfig(process.env);
      const settings = Object.keys(process.env).filter((name) => /^(APP_|DATABASE_|WORKER_|REVIEW_|OPS_|MIGRATION_|ADMIN_|BETTER_|OUTBOX_|GOOGLE_|OWNER_|MAIL_|SMTP_|RESEND_|FILE_|S3_|STORAGE_|BILLING_|ALLOW_|ENABLE_)/.test(name) && process.env[name]).sort();
      const { directory, manifest, removed } = await backup({ url, root: place, key, files: config ? createStore({ ...config, FILE_ROOT: path.resolve(root, config.FILE_ROOT) }, pool) : createDatabaseStore(pool), filesInDatabase: config ? config.FILE_DRIVER === 'database' : true, settings });
      say(`${directory}\n${manifest.parts.length} parts, ${(manifest.parts.reduce((sum, part) => sum + part.bytes, 0) / 1e6).toFixed(1)} MB, ${((Date.parse(manifest.finishedAt) - Date.parse(manifest.startedAt)) / 1000).toFixed(1)} s${removed.length ? `. Removed ${removed.length} older` : ''}`);
      say('Now copy this folder to another place. A copy next to the original is lost with it.');
    } finally {
      await pool.end();
    }
  } else if (command === 'verify' || command === 'restore') {
    const keep = command === 'restore';
    const target = keep ? rest[0] : spareName();
    if (!target || !/^[a-z][a-z0-9_]{0,40}$/.test(target)) throw new Error('Give the name of the new database, in small letters.');
    const set = keep ? rest[1] : rest[0];
    const pictures = keep ? path.join(place, '..', `files-${target}`) : await mkdtemp(path.join(tmpdir(), 'tb-restored-'));
    if (keep) await makeRoom(pictures);
    try {
      const done = await restore({ root: place, key, ...(set ? { set } : {}), admin: { ...bootstrapOptionsFromEnv(process.env), database: target }, files: () => createLocalStore(pictures), say });
      say(`Same content: ${done.rows} rows in ${done.tables} tables, ${done.messages} sampled messages, ${done.approved} approved pictures, ${done.pictures} picture files.`);
      say(`Stopped ${done.stopped} waiting letters. Forgot ${done.purged} deleted workspaces again.`);
      say(`Took ${done.seconds.total} s (database ${done.seconds.database}, pictures ${done.seconds.files}, comparison ${done.seconds.checks}). The goal is under 4 hours.`);
      if (keep) say(`Kept as database ${target}, with its pictures in ${pictures}. docs/recovery.md says how to go online with it.`);
      else await writeFile(path.join(place, 'last-verified.json'), JSON.stringify({ ...done, url: undefined, at: new Date().toISOString() }, null, 2));
    } finally {
      if (!keep) {
        await drop(need('ADMIN_DATABASE_URL'), target);
        await rm(pictures, { recursive: true, force: true });
      }
    }
  } else throw new Error('Use pnpm backup, pnpm restore:verify [copy] or pnpm restore <new database> [copy].');
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
