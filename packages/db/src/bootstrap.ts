import pg from 'pg';

/**
 * Roles. `migrator` owns every object. The other four can log in but own nothing, cannot
 * create objects and cannot bypass row security.
 *
 *   app            HTTP and socket process, staff identity required for tenant rows
 *   worker         background jobs, one workspace at a time
 *   review_portal  external reviewer routes, reaches only the review schema
 *   ops_reader     operator console, aggregate metadata only
 */
export const RUNTIME_ROLES = ['app', 'worker', 'review_portal', 'ops_reader'] as const;
export type RuntimeRole = (typeof RUNTIME_ROLES)[number];

export interface BootstrapOptions {
  adminUrl: string;
  database: string;
  /** Written on the database itself. Sample data and resets are refused anywhere but development. */
  environment: string;
  passwords: Record<RuntimeRole | 'migrator', string>;
}

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) throw new Error(`Unsafe identifier: ${name}`);
  return `"${name}"`;
};

/** Idempotent. Creates or updates the roles and creates the database when it is missing. */
export async function bootstrap(options: BootstrapOptions): Promise<void> {
  const client = new pg.Client({ connectionString: options.adminUrl, application_name: 'threadbuz-bootstrap' });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [7_283_519_005]);
    for (const role of ['migrator', ...RUNTIME_ROLES] as const) {
      const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
      const attributes = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
      const password = client.escapeLiteral(options.passwords[role]);
      await client.query(`${rowCount ? 'ALTER' : 'CREATE'} ROLE ${ident(role)} ${attributes} PASSWORD ${password}`);
    }
    const db = ident(options.database);
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [options.database]);
    if (!rowCount) await client.query(`CREATE DATABASE ${db} OWNER migrator`);
    await client.query(`ALTER DATABASE ${db} SET threadbuz.environment = ${client.escapeLiteral(options.environment)}`);
    await client.query(`REVOKE ALL ON DATABASE ${db} FROM PUBLIC`);
    await client.query(`GRANT CONNECT ON DATABASE ${db} TO ${RUNTIME_ROLES.map(ident).join(', ')}`);
  } finally {
    await client.end();
  }
}

/** Reads the role passwords and database name out of the configured connection strings. */
export function bootstrapOptionsFromEnv(env: NodeJS.ProcessEnv): BootstrapOptions {
  const read = (key: string) => {
    const value = env[key];
    if (!value) throw new Error(`${key} is not set. Run pnpm setup:local first.`);
    return new URL(value);
  };
  const migrator = read('MIGRATION_DATABASE_URL');
  const urls = {
    migrator,
    app: read('DATABASE_URL'),
    worker: read('WORKER_DATABASE_URL'),
    review_portal: read('REVIEW_DATABASE_URL'),
    ops_reader: read('OPS_DATABASE_URL'),
  };
  for (const [role, url] of Object.entries(urls)) {
    if (url.username !== role) throw new Error(`The connection string for ${role} must log in as ${role}`);
  }
  const password = (url: URL) => decodeURIComponent(url.password);
  return {
    adminUrl: read('ADMIN_DATABASE_URL').toString(),
    database: decodeURIComponent(migrator.pathname.slice(1)),
    environment: env.APP_ENV ?? 'production',
    passwords: {
      migrator: password(urls.migrator),
      app: password(urls.app),
      worker: password(urls.worker),
      review_portal: password(urls.review_portal),
      ops_reader: password(urls.ops_reader),
    },
  };
}
