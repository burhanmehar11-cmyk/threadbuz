import { createPool } from '@threadbuz/db';
import { pino } from 'pino';
import { loadConfig } from '../config.ts';
import { createStore } from '../files/store.ts';
import { checkReadiness } from '../http/health.ts';
import { createSealer } from '../lib/crypto.ts';
import { createTransport } from '../mail/transport.ts';
import { createListener } from '../realtime/listener.ts';
import { runDue, scheduleRecurring } from './run.ts';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL, base: null, name: 'worker' });
const pool = createPool(config.WORKER_DATABASE_URL, { max: 5, applicationName: 'threadbuz-worker' });
const readiness = await checkReadiness(pool);
if (!readiness.ready) {
  log.fatal({ reason: readiness.reason }, 'Refusing to start. Check PostgreSQL and run pnpm db:migrate.');
  await pool.end();
  process.exit(1);
}

const deps = { config, pool, mail: createTransport(config), files: createStore(config, pool), sealer: createSealer(config.OUTBOX_SECRET), log };
const POLL_MS = 5000;
let stopping = false;
let wake: () => void = () => undefined;
// New work announces itself. Polling covers retries, expired leases and a lost signal.
const listener = createListener({ connectionString: config.WORKER_DATABASE_URL, channels: ['tb_job'], onSignal: () => wake(), onConnected: () => wake(), onLost: (reason) => log.warn({ reason }, 'lost the signal connection') });
await listener.start();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopping = true;
    wake();
    setTimeout(() => process.exit(1), 25_000).unref();
  });
}
log.info('worker ready');

while (!stopping) {
  // Armed before looking, so a signal during the look is not lost.
  const woken = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, POLL_MS);
    wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
  try {
    await scheduleRecurring(pool);
    while (!stopping && (await runDue(deps)) > 0);
  } catch (error) {
    log.error({ name: (error as Error).name, code: (error as { code?: string }).code }, 'could not look for work');
  }
  if (!stopping) await woken;
}
await listener.stop();
deps.mail.close();
await pool.end();
