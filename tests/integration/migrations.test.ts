import { cpSync, mkdtempSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectedVersion, migrate, MIGRATIONS_DIR, schemaVersion, RUNTIME_ROLES } from '@threadbuz/db';
import { createTestDatabase, type TestDatabase } from '@threadbuz/testkit';

describe('migrations', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase({ migrated: false });
  });
  afterAll(() => db.destroy());

  it('go from empty through every previous version to current, and repeat safely', async () => {
    const pool = db.pool('migrator');
    expect(await schemaVersion(pool)).toBeNull();
    const latest = expectedVersion();
    for (let version = 1; version <= latest; version++) {
      expect(await migrate(db.urls.migrator, { to: version })).toEqual([version]);
      expect(await schemaVersion(pool)).toBe(version);
    }
    expect(await migrate(db.urls.migrator)).toEqual([]);
  });

  it('serialize when two releases start at once', async () => {
    const other = await createTestDatabase({ migrated: false });
    try {
      const results = await Promise.all([migrate(other.urls.migrator), migrate(other.urls.migrator)]);
      expect(results.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: expectedVersion() }, (_, index) => index + 1));
    } finally {
      await other.destroy();
    }
  });

  it('refuse a file that changed after it was applied', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tb-migrations-'));
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      appendFileSync(path.join(dir, '0001_staff_auth.sql'), '\n-- edited\n');
      await expect(migrate(db.urls.migrator, { dir })).rejects.toThrow(/changed after it was applied/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('database roles', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.destroy());

  it.each(RUNTIME_ROLES)('%s owns nothing, creates nothing and cannot bypass row security', async (role) => {
    const pool = db.pool(role);
    const { rows } = await pool.query(`SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = current_user`);
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false });
    await expect(pool.query('CREATE TABLE public.sneaky (id int)')).rejects.toMatchObject({ code: '42501' });
    await expect(pool.query('CREATE SCHEMA sneaky')).rejects.toMatchObject({ code: '42501' });
    await expect(pool.query('SET ROLE migrator')).rejects.toMatchObject({ code: '42501' });
  });

  it('protects every tenant table with row security', async () => {
    const { rows } = await db.pool('migrator').query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity ORDER BY 1`,
    );
    expect(rows.map((row) => row.relname)).toEqual(['schema_migrations']);
  });

  it('gives no function in authz to everyone', async () => {
    const { rows } = await db.pool('migrator').query<{ name: string }>(
      `SELECT p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'authz' AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0)`,
    );
    expect(rows).toEqual([]);
  });

  it('pins search_path on every function that runs as its owner', async () => {
    const { rows } = await db.pool('migrator').query<{ name: string }>(
      `SELECT p.oid::regprocedure::text AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname IN ('public', 'authz', 'auth') AND p.prosecdef AND NOT coalesce(p.proconfig::text LIKE '%search_path=%', false)`,
    );
    expect(rows).toEqual([]);
  });

  it('can find child rows by index when a parent row is deleted', async () => {
    const { rows } = await db.pool('migrator').query<{ conname: string }>(
      `SELECT c.conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE c.contype = 'f' AND n.nspname = 'public' AND c.confdeltype = 'c'
         AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = ANY (c.conkey))
       ORDER BY 1`,
    );
    // Queue rows are few and short-lived, and are only cascaded when a whole workspace is purged.
    expect(rows.map((row) => row.conname)).toEqual(['outbox_jobs_workspace_id_fkey']);
  });
});
