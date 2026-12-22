import pg from 'pg';
import { RUNTIME_ROLES, type RuntimeRole } from './bootstrap.ts';
import { migrate } from './migrate.ts';

export type LoginRole = RuntimeRole | 'migrator';
export const LOGIN_ROLES: readonly LoginRole[] = ['migrator', ...RUNTIME_ROLES];

/** Written for the owner. The message can stand on a public page, the detail belongs in the deployment log. */
export class SetupRefused extends Error {
  readonly detail: string | undefined;
  constructor(message: string, detail?: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'SetupRefused';
    this.detail = detail;
  }
}

export interface ManagedDatabase {
  /** The one login a database provider hands out. It owns the database and may create roles, but is no superuser. */
  adminUrl: string;
  /** One connection string per role, on the same server and database. */
  urls: Record<LoginRole, string>;
  use: 'production' | 'preview';
  log?: (line: string) => void;
}
export interface PreparedDatabase {
  /** Versions added by this run. */
  applied: number[];
  /** False until the first person has registered. */
  accounts: boolean;
}

const MARK = 'ThreadBuz';
const LOCK_KEY = 7_283_519_006;
const OLDEST_VERSION = 160_000;
const ACCEPT_WITHIN_MS = 30_000;
const WRONG_LOGIN = new Set(['28P01', '28000']);

const connect = async (connectionString: string) => {
  const client = new pg.Client({ connectionString, application_name: 'threadbuz-setup', connectionTimeoutMillis: 15_000 });
  // A connection the server drops is reported by the query that needed it.
  client.on('error', () => undefined);
  await client.connect();
  return client;
};
async function canLogIn(url: string): Promise<boolean> {
  try {
    await (await connect(url)).end();
    return true;
  } catch (error) {
    if (WRONG_LOGIN.has((error as { code?: string }).code ?? '')) return false;
    throw error;
  }
}

interface Found {
  version: number;
  database: string;
  /** Tables made by an earlier run, even one that stopped halfway. */
  ours: boolean;
  note: string | null;
  other: string | null;
}
const LOOK = `
  WITH things AS (
    SELECT format('%s.%s', n.nspname, c.relname) AS name,
      EXISTS (SELECT 1 FROM pg_roles r WHERE r.oid = c.relowner AND r.rolname = 'migrator' AND shobj_description(r.oid, 'pg_authid') = '${MARK}') AS ours
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname <> 'information_schema' AND n.nspname !~ '^(pg_|neon)'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'))
  SELECT current_setting('server_version_num')::int AS version, current_database() AS database,
    EXISTS (SELECT 1 FROM things WHERE ours) AS ours,
    (SELECT min(name) FROM things WHERE NOT ours) AS other,
    obj_description(to_regnamespace('authz'), 'pg_namespace') AS note`;

/**
 * Turns an empty managed database into this application's: roles, permissions and tables. Later runs only add
 * what is new. A database that holds something else is left exactly as it was.
 */
export async function prepareManaged(options: ManagedDatabase): Promise<PreparedDatabase> {
  try {
    return await prepare(options);
  } catch (error) {
    throw explain(error);
  }
}

async function prepare({ adminUrl, urls, use, log = () => undefined }: ManagedDatabase): Promise<PreparedDatabase> {
  const { host } = new URL(adminUrl);
  const admin = await connect(adminUrl);
  try {
    // Two deployments that build at the same moment take turns.
    await admin.query(`SET lock_timeout = '120s'`);
    await admin.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    const found = (await admin.query<Found>(LOOK)).rows[0]!;
    if (found.version < OLDEST_VERSION) throw new SetupRefused('The connected database is too old. ThreadBuz needs PostgreSQL 16 or newer.');
    if (!found.ours && found.other) {
      throw new SetupRefused('The connected database isn’t empty. ThreadBuz needs one of its own.', `It contains “${found.other}”, for example. Nothing was changed.`);
    }
    // A copy of the live database, as some providers make for each preview, has another address.
    if (use === 'preview' && found.note === `${MARK} production at ${host}`) {
      throw new SetupRefused('The connected database holds the live workspaces. A preview needs a database of its own.', 'Nothing was changed.');
    }

    await prepareRoles(admin, urls, found.database);
    const applied = await migrate(urls.migrator, { log });
    log(applied.length ? `Database is ready, ${applied.length} change(s) applied.` : 'Database is up to date.');
    const migrator = await connect(urls.migrator);
    try {
      await migrator.query(`COMMENT ON SCHEMA authz IS ${migrator.escapeLiteral(`${MARK} ${use} at ${host}`)}`);
      const { rowCount } = await migrator.query('SELECT 1 FROM auth."user" LIMIT 1');
      return { applied, accounts: Boolean(rowCount) };
    } finally {
      await migrator.end();
    }
  } finally {
    await admin.end();
  }
}

async function prepareRoles(admin: pg.Client, urls: ManagedDatabase['urls'], database: string): Promise<void> {
  const { rows } = await admin.query<{ name: LoginRole; note: string | null }>(
    `SELECT rolname AS name, shobj_description(oid, 'pg_authid') AS note FROM pg_roles WHERE rolname = ANY ($1)`,
    [LOGIN_ROLES],
  );
  const existing = new Set(rows.map((row) => row.name));
  const stranger = rows.find((row) => row.note !== MARK);
  if (stranger) {
    throw new SetupRefused('The connected database server is shared with something else. ThreadBuz needs a database project of its own.', `It already has a login named “${stranger.name}”. Nothing was changed.`);
  }
  const usable = new Set<LoginRole>();
  await Promise.all([...existing].map(async (role) => ((await canLogIn(urls[role])) ? usable.add(role) : undefined)));

  await admin.query('BEGIN');
  try {
    for (const role of LOGIN_ROLES) {
      if (usable.has(role)) continue;
      const password = admin.escapeLiteral(decodeURIComponent(new URL(urls[role]).password));
      // Everything these roles may not do is PostgreSQL's default for a new role. Only a superuser may spell it out.
      await admin.query(`${existing.has(role) ? 'ALTER' : 'CREATE'} ROLE ${role} LOGIN PASSWORD ${password}`);
      await admin.query(`COMMENT ON ROLE ${role} IS '${MARK}'`);
    }
    const db = admin.escapeIdentifier(database);
    await admin.query(`REVOKE ALL ON DATABASE ${db} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${db} TO ${LOGIN_ROLES.join(', ')}`);
    await admin.query(`GRANT CREATE ON DATABASE ${db} TO migrator`);
    await admin.query('GRANT USAGE, CREATE ON SCHEMA public TO migrator');
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK').catch(() => undefined);
    throw error;
  }

  // Providers with a connection proxy can take a moment to learn a new password.
  const deadline = Date.now() + ACCEPT_WITHIN_MS;
  for (const role of LOGIN_ROLES) {
    while (!(await canLogIn(urls[role]))) {
      if (Date.now() > deadline) throw new SetupRefused('The database provider doesn’t accept the logins ThreadBuz created.', `“${role}” was refused for ${ACCEPT_WITHIN_MS / 1000} seconds.`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

const UNREACHABLE = /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE)$/;
const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)/;
/** Says what the owner can do about it. */
function explain(error: unknown): SetupRefused {
  if (error instanceof SetupRefused) return error;
  const { code = '', message } = error as { code?: string; message: string };
  const because = (text: string) => new SetupRefused(text, code ? `${code}: ${message}` : message, error);
  if (WRONG_LOGIN.has(code)) return because('The connected database refuses its own login. Connect it again under Storage in Vercel.');
  if (CERTIFICATE.test(code)) return because('The connected database has no certificate that can be checked, so the connection isn’t safe.');
  if (UNREACHABLE.test(code) || /timeout/i.test(message)) return because('The connected database can’t be reached.');
  if (code === '42501') return because('The connected database’s login may not create other logins. ThreadBuz needs that to keep its parts apart. A Neon database allows it.');
  return because('The connected database couldn’t be prepared. The deployment log says why.');
}
