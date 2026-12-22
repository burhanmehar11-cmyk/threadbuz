import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

/** Beside this package in the repository, or beside the bundle in a release. */
function findMigrations(): string {
  const candidates = ['../migrations', './migrations'].map((relative) => fileURLToPath(new URL(relative, import.meta.url)));
  return candidates.find((dir) => existsSync(dir)) ?? candidates[0]!;
}
export const MIGRATIONS_DIR = findMigrations();
const LOCK_KEY = 7_283_519_004;

export interface Migration {
  version: number;
  name: string;
  checksum: string;
  sql: string;
}

export function loadMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  const migrations = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => {
      const match = /^(\d{4})_([a-z0-9_]+)\.sql$/.exec(file);
      if (!match) throw new Error(`Migration file name is not NNNN_name.sql: ${file}`);
      const body = readFileSync(path.join(dir, file), 'utf8');
      return {
        version: Number(match[1]),
        name: match[2]!,
        checksum: createHash('sha256').update(body).digest('hex'),
        sql: body,
      };
    });
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) throw new Error(`Migration versions must be contiguous near ${migration.name}`);
  });
  return migrations;
}

/** The schema version this build of the code expects. */
export function expectedVersion(dir?: string): number {
  return loadMigrations(dir).at(-1)?.version ?? 0;
}

export interface MigrateOptions {
  dir?: string;
  /** Stop after this version. Used to test upgrades from a previous schema. */
  to?: number;
  log?: (message: string) => void;
}

/** Applies pending migrations, one transaction per file, under a session advisory lock. */
export async function migrate(connectionString: string, options: MigrateOptions = {}): Promise<number[]> {
  const log = options.log ?? (() => undefined);
  const client = new pg.Client({ connectionString, application_name: 'threadbuz-migrate' });
  await client.connect();
  const applied: number[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        version integer PRIMARY KEY,
        name text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query<{ version: number; name: string; checksum: string }>(
      'SELECT version, name, checksum FROM public.schema_migrations ORDER BY version',
    );
    const done = new Map(rows.map((row) => [row.version, row]));
    for (const migration of loadMigrations(options.dir)) {
      const previous = done.get(migration.version);
      if (previous) {
        if (previous.checksum !== migration.checksum) {
          throw new Error(
            `Migration ${migration.version}_${migration.name} changed after it was applied. Add a new migration instead.`,
          );
        }
        continue;
      }
      if (options.to !== undefined && migration.version > options.to) break;
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query('INSERT INTO public.schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [
          migration.version,
          migration.name,
          migration.checksum,
        ]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${migration.version}_${migration.name} failed: ${(error as Error).message}`, {
          cause: error,
        });
      }
      applied.push(migration.version);
      log(`applied ${String(migration.version).padStart(4, '0')}_${migration.name}`);
    }
  } finally {
    await client.end();
  }
  return applied;
}

/** Current version, or null when the database has never been migrated. */
export async function schemaVersion(pool: pg.Pool | pg.Client): Promise<number | null> {
  try {
    const { rows } = await pool.query<{ version: number | null }>(
      'SELECT max(version) AS version FROM public.schema_migrations',
    );
    return rows[0]?.version ?? null;
  } catch (error) {
    if ((error as { code?: string }).code === '42P01') return null;
    throw error;
  }
}
