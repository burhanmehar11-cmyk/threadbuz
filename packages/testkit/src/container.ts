import { execFile, spawnSync } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import pg from 'pg';
import { haveImage, postgresImages } from './images.ts';

/** Exact versions, so a failure means that this code changed and not the image. */
const IMAGES = { 16: '16.16-alpine', 17: '17.12-alpine', 18: '18.7' } as const;
export type PostgresVersion = keyof typeof IMAGES;
export const POSTGRES_VERSIONS = [16, 17, 18] as const satisfies readonly PostgresVersion[];

const LABEL = 'threadbuz.test';
const ANSWERS_WITHIN_MS = 60_000;
const run = promisify(execFile);
const docker = async (...args: string[]) => (await run('docker', args, { timeout: 180_000 })).stdout.trim();

/** Tests that need a database server of their own are left out where Docker is missing, but never without notice in CI. */
export const hasDocker = spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 10_000 }).status === 0;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

/** What an interrupted test run left behind. */
async function removeOld(): Promise<void> {
  const list = await docker('ps', '--all', '--filter', `label=${LABEL}`, '--format', `{{.ID}} {{.Label "${LABEL}"}}`);
  const old = list.split('\n').map((line) => line.split(' ')).filter(([id, since]) => id && Number(since) < Date.now() - 3_600_000);
  if (old.length) await docker('rm', '--force', '--volumes', ...old.map(([id]) => id!));
}

export interface OwnPostgres {
  /** Runs one statement as the superuser, for what only a provider can do. */
  root: <T extends pg.QueryResultRow = pg.QueryResultRow>(statement: string, database?: string) => Promise<T[]>;
  /** The address of a database for one login. The connection isn't encrypted. */
  url: (user: string, password: string, database: string) => string;
  /** Pulls the plug: no goodbye to clients, nothing written that was not written before. */
  kill: () => Promise<void>;
  /** Resolves when the server answers. Its data is what was there before. */
  start: () => Promise<void>;
  remove: () => Promise<void>;
}

/** A PostgreSQL server that belongs to one test, so it can be stopped or have another version. */
export async function startPostgres(version: PostgresVersion): Promise<OwnPostgres> {
  await removeOld();
  const image = await haveImage(postgresImages(IMAGES[version]));
  // Chosen here, because Docker would choose another one after a restart.
  const port = await freePort();
  const id = await docker('run', '--detach', '--label', `${LABEL}=${Date.now()}`, '--publish', `127.0.0.1:${port}:5432`, '--env', 'POSTGRES_PASSWORD=superuser-only', image);
  const url: OwnPostgres['url'] = (user, password, database) => `postgres://${user}:${encodeURIComponent(password)}@127.0.0.1:${port}/${database}?sslmode=disable`;
  const root: OwnPostgres['root'] = async <T extends pg.QueryResultRow>(statement: string, database = 'postgres') => {
    const client = new pg.Client({ connectionString: url('postgres', 'superuser-only', database), connectionTimeoutMillis: 5000 });
    client.on('error', () => undefined);
    try {
      await client.connect();
      return (await client.query<T>(statement)).rows;
    } finally {
      await client.end().catch(() => undefined);
    }
  };
  const answers = async () => {
    const deadline = Date.now() + ANSWERS_WITHIN_MS;
    for (;;) {
      try {
        await root('SELECT 1');
        return;
      } catch (error) {
        if (Date.now() > deadline) throw new Error(`PostgreSQL ${version} did not start: ${await docker('logs', '--tail', '20', id)}`, { cause: error });
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  };
  const remove = async () => void (await docker('rm', '--force', '--volumes', id));
  try {
    await answers();
  } catch (error) {
    await remove();
    throw error;
  }
  return {
    root,
    url,
    kill: async () => void (await docker('kill', '--signal', 'KILL', id)),
    async start() {
      await docker('start', id);
      await answers();
    },
    remove,
  };
}

export const PROVIDER_LOGIN = 'neondb_owner';
/** Sets a server up as a provider such as Neon does. Its login owns its databases and may create roles, but is no superuser. */
export async function asProvider(server: OwnPostgres, password: string, ...databases: string[]): Promise<void> {
  await server.root('CREATE ROLE neon_superuser NOLOGIN CREATEDB CREATEROLE BYPASSRLS REPLICATION');
  await server.root('GRANT pg_read_all_data, pg_write_all_data TO neon_superuser');
  await server.root(`CREATE ROLE ${PROVIDER_LOGIN} LOGIN PASSWORD '${password}' CREATEDB CREATEROLE BYPASSRLS REPLICATION IN ROLE neon_superuser`);
  for (const name of databases) await server.root(`CREATE DATABASE ${name} OWNER ${PROVIDER_LOGIN}`);
}
