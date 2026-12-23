import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { bootstrap, bootstrapOptionsFromEnv, createPool, loadMigrations, migrate, type RuntimeRole } from '@threadbuz/db';

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const ENV_KEY: Record<RuntimeRole | 'migrator', string> = {
  migrator: 'MIGRATION_DATABASE_URL',
  app: 'DATABASE_URL',
  worker: 'WORKER_DATABASE_URL',
  review_portal: 'REVIEW_DATABASE_URL',
  ops_reader: 'OPS_DATABASE_URL',
};

const adminUrl = () => {
  const url = process.env.ADMIN_DATABASE_URL;
  if (!url) throw new Error('ADMIN_DATABASE_URL is not set. Run pnpm setup:local, then pnpm infra:up.');
  return url;
};
async function admin<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl(), application_name: 'threadbuz-tests' });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const withDatabase = (url: string, database: string) => {
  const next = new URL(url);
  next.pathname = `/${database}`;
  return next.toString();
};
/** Connection strings for a database other than the configured one, with the same roles and passwords. */
export function urlsFor(database: string): Urls {
  return Object.fromEntries(Object.entries(ENV_KEY).map(([role, key]) => [role, withDatabase(process.env[key]!, database)])) as Urls;
}

const templateName = () => `tb_template_${createHash('sha256').update(loadMigrations().map((item) => item.checksum).join()).digest('hex').slice(0, 16)}`;

/** Run once per test run. Later databases are file copies of this one, which takes milliseconds. */
export async function prepareTemplate(): Promise<void> {
  const template = templateName();
  await admin(async (client) => {
    await client.query('SELECT pg_advisory_lock(7283519010)');
    const { rows } = await client.query<{ datname: string }>(`SELECT datname FROM pg_database WHERE datname LIKE 'tb\\_%'`);
    const hourAgo = Date.now() - 3_600_000;
    for (const { datname } of rows) {
      const stamp = /^tb_test_([0-9a-z]+)_/.exec(datname)?.[1];
      const stale = stamp ? parseInt(stamp, 36) < hourAgo : datname.startsWith('tb_template_') && datname !== template;
      if (stale) await client.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
    }
    if (rows.some((row) => row.datname === template)) return;
    const build = `${template}_build`;
    await client.query(`DROP DATABASE IF EXISTS "${build}" WITH (FORCE)`);
    await bootstrap({ ...bootstrapOptionsFromEnv(process.env), database: build, environment: 'test' });
    await migrate(withDatabase(process.env.MIGRATION_DATABASE_URL!, build));
    // Renamed only when complete, so an interrupted run never leaves a half-built template.
    await client.query(`ALTER DATABASE "${build}" RENAME TO "${template}"`);
  });
}

type Urls = Record<RuntimeRole | 'migrator', string>;
/** One database with a login per role, whoever made it. */
export interface OpenDatabase {
  urls: Urls;
  /** Environment overrides that point a server or worker at this database. */
  env: Record<string, string>;
  pool: (role: RuntimeRole | 'migrator', max?: number) => pg.Pool;
  destroy: () => Promise<void>;
}
export interface TestDatabase extends OpenDatabase {
  name: string;
  /** Changes the marker that says what kind of database this is. Only a superuser can. */
  markAs: (environment: string) => Promise<void>;
}

export function openDatabase(urls: Urls, remove: () => Promise<unknown> = async () => undefined): OpenDatabase {
  const pools: pg.Pool[] = [];
  return {
    urls,
    env: Object.fromEntries(Object.entries(ENV_KEY).map(([role, key]) => [key, urls[role as RuntimeRole]])),
    pool(role, max = 5) {
      // Tests open one for a single question. Kept for the usual half minute, they would use up all connections.
      const pool = createPool(urls[role], { max, idleMs: 500, applicationName: 'threadbuz-tests' });
      pools.push(pool);
      return pool;
    },
    async destroy() {
      await Promise.all(pools.splice(0).map((pool) => pool.end()));
      await remove();
    },
  };
}

export async function createTestDatabase(options: { migrated?: boolean } = {}): Promise<TestDatabase> {
  const name = `tb_test_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
  const migrated = options.migrated ?? true;
  if (migrated) await admin((client) => client.query(`CREATE DATABASE "${name}" TEMPLATE "${templateName()}" OWNER migrator`));
  const markAs = (environment: string) => bootstrap({ ...bootstrapOptionsFromEnv(process.env), database: name, environment });
  await markAs('test');
  const drop = () => admin((client) => client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
  return { name, markAs, ...openDatabase(urlsFor(name), drop) };
}
