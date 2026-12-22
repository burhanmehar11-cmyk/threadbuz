import { createPool } from '@threadbuz/db';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { checkReadiness } from './http/health.ts';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL, { max: config.DATABASE_POOL_MAX, applicationName: 'threadbuz-api' });
const app = await buildApp({ config, pool });

const readiness = await checkReadiness(pool);
if (!readiness.ready) {
  const help = {
    database_unreachable: 'Start PostgreSQL (pnpm infra:up).',
    login_refused: 'Run pnpm db:bootstrap, which gives every role the password in its connection string.',
    schema_mismatch: 'Run pnpm db:migrate with the release you are starting.',
    unsafe_role: 'DATABASE_URL must use the restricted app role.',
  };
  app.log.fatal({ reason: readiness.reason }, `Refusing to start. ${help[readiness.reason]}`);
  await pool.end();
  process.exit(1);
}

await app.listen({ host: config.HOST, port: config.PORT });

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    // Finish requests in flight, then leave. A second limit covers a stuck connection.
    setTimeout(() => process.exit(1), 10_000).unref();
    void app.close().then(() => pool.end()).then(() => process.exit(0));
  });
}
