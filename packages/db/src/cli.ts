/** Database commands: bootstrap, migrate, status. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bootstrap, bootstrapOptionsFromEnv } from './bootstrap.ts';
import { createPool } from './client.ts';
import { expectedVersion, migrate, schemaVersion } from './migrate.ts';

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const required = (key: string) => {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not set. Run pnpm setup:local first.`);
  return value;
};

const command = process.argv[2];
try {
  if (command === 'bootstrap') {
    await bootstrap(bootstrapOptionsFromEnv(process.env));
    console.log('Roles and database are in place.');
  } else if (command === 'migrate') {
    const applied = await migrate(required('MIGRATION_DATABASE_URL'), { log: console.log });
    console.log(applied.length ? `Applied ${applied.length} migration(s).` : 'Already up to date.');
  } else if (command === 'status') {
    const pool = createPool(required('MIGRATION_DATABASE_URL'));
    const [current, expected] = [await schemaVersion(pool), expectedVersion()];
    await pool.end();
    console.log(`Database schema: ${current ?? 'empty'}. This build expects: ${expected}.`);
    if (current !== expected) process.exitCode = 1;
  } else {
    console.error('Usage: cli.ts bootstrap | migrate | status');
    process.exitCode = 1;
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
