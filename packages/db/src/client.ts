import pg from 'pg';
import type { Sql } from './sql.ts';

export type Row = Record<string, unknown>;

/** The only query surface used by services. */
export interface Db {
  rows<T = Row>(query: Sql): Promise<T[]>;
  /** Exactly one row, otherwise it throws. */
  one<T = Row>(query: Sql): Promise<T>;
  maybe<T = Row>(query: Sql): Promise<T | null>;
  /** Number of affected rows. */
  exec(query: Sql): Promise<number>;
}

interface Queryable {
  query(config: { text: string; values: unknown[] }): Promise<pg.QueryResult>;
}

export function wrap(client: Queryable): Db {
  const run = (query: Sql) => client.query(query.toQuery());
  return {
    async rows<T>(query: Sql) {
      return (await run(query)).rows as T[];
    },
    async one<T>(query: Sql) {
      const { rows } = await run(query);
      if (rows.length !== 1) throw new Error(`Expected exactly one row, received ${rows.length}`);
      return rows[0] as T;
    },
    async maybe<T>(query: Sql) {
      const { rows } = await run(query);
      if (rows.length > 1) throw new Error(`Expected at most one row, received ${rows.length}`);
      return (rows[0] as T | undefined) ?? null;
    },
    async exec(query: Sql) {
      return (await run(query)).rowCount ?? 0;
    },
  };
}

export interface PoolOptions {
  max?: number;
  searchPath?: string;
  applicationName?: string;
  /** Upper bound for one statement. Protects the pool from a runaway query. */
  statementTimeoutMs?: number;
  /** How long an unused connection stays open. */
  idleMs?: number;
  /** Return timestamps as Date objects. The default is the ISO string that the API sends. */
  dates?: boolean;
}

const TIMESTAMPTZ = 1184;
const isoTimestamps: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    oid === TIMESTAMPTZ && format !== 'binary' ? (value: string) => new Date(value).toISOString() : pg.types.getTypeParser(oid, format as 'text')) as typeof pg.types.getTypeParser,
};

export function createPool(connectionString: string, options: PoolOptions = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    idleTimeoutMillis: options.idleMs ?? 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: options.applicationName ?? 'threadbuz',
    statement_timeout: options.statementTimeoutMs ?? 15_000,
    idle_in_transaction_session_timeout: 30_000,
    ...(options.dates ? {} : { types: isoTimestamps }),
    ...(options.searchPath ? { options: `-c search_path=${options.searchPath}` } : {}),
  });
  // An idle connection dropped by the server must not crash the process.
  pool.on('error', () => undefined);
  return pool;
}

const RETRYABLE = new Set(['40001', '40P01']);

export function pgCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;
}

/** What the network says when nobody answers at an address. */
export const NETWORK_FAILURE = /^(ECONNREFUSED|ECONNRESET|ECONNABORTED|EPIPE|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENETDOWN|ENOTFOUND|EAI_AGAIN)$/;
/** Connection trouble, a full or restarting server, and a statement that took too long. */
const SERVER_AWAY = /^(08...|53300|57P0[1-35]|57014)$/;
/** The driver reports these without a code. */
const LOST = /^(Connection terminated|Query read timeout|timeout expired|timeout exceeded when trying to connect|Client (has encountered a connection error|was closed))/;

/** The database did not answer, or stopped halfway. Nothing is wrong with the request, so the same one can work later. */
export function isAway(error: unknown): boolean {
  let reason = error;
  for (let depth = 0; reason instanceof Error && depth < 5; depth++, reason = reason.cause) {
    const code = pgCode(reason) ?? '';
    if (NETWORK_FAILURE.test(code) || SERVER_AWAY.test(code) || LOST.test(reason.message)) return true;
  }
  return false;
}

export function pgConstraint(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'constraint' in error && typeof error.constraint === 'string'
    ? error.constraint
    : undefined;
}

export interface TxOptions {
  isolation?: 'read committed' | 'repeatable read';
  readOnly?: boolean;
  /** Retries after a deadlock or serialization failure. The callback must only touch the database. */
  retries?: number;
}

export async function transaction<T>(
  pool: pg.Pool,
  setup: (db: Db) => Promise<void>,
  fn: (db: Db) => Promise<T>,
  options: TxOptions = {},
): Promise<T> {
  const attempts = 1 + (options.retries ?? 2);
  const mode = `${options.isolation ? ` ISOLATION LEVEL ${options.isolation.toUpperCase()}` : ''}${options.readOnly ? ' READ ONLY' : ''}`;
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query(`BEGIN${mode}`);
      const db = wrap(client);
      await setup(db);
      const result = await fn(db);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = true;
      }
      if (attempt < attempts && RETRYABLE.has(pgCode(error) ?? '')) {
        await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20 * attempt));
        continue;
      }
      throw error;
    } finally {
      client.release(broken);
    }
  }
}
