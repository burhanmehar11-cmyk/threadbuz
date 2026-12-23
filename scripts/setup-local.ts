/**
 * Creates .env for local development. Safe to run repeatedly: existing values are kept, and
 * only keys that are missing are added.
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ENV_FILE, ROOT } from './env.ts';

const SECRETS = new Set(['BETTER_AUTH_SECRET', 'REVIEW_AUTH_SECRET', 'OUTBOX_SECRET', 'BACKUP_KEY']);
const example = readFileSync(path.join(ROOT, '.env.example'), 'utf8');
const existing = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8') : '';
const keyOf = (line: string) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1];
const present = new Set(existing.split('\n').map(keyOf).filter(Boolean));

const generate = (line: string) => {
  const key = keyOf(line);
  return key && SECRETS.has(key) ? `${key}=${randomBytes(32).toString('base64url')}` : line;
};

if (!existing) {
  writeFileSync(ENV_FILE, example.split('\n').map(generate).join('\n'), { mode: 0o600 });
  console.log('Created .env with independent random secrets.');
} else {
  const missing = example.split('\n').filter((line) => keyOf(line) && !present.has(keyOf(line)));
  if (missing.length) {
    writeFileSync(ENV_FILE, `${existing.replace(/\n*$/, '\n')}${missing.map(generate).join('\n')}\n`);
    console.log(`Added ${missing.length} missing setting(s) to .env: ${missing.map(keyOf).join(', ')}`);
  } else {
    console.log('.env is complete. Nothing changed.');
  }
}
chmodSync(ENV_FILE, 0o600);
mkdirSync(path.join(ROOT, 'var/private'), { recursive: true, mode: 0o700 });
console.log('Next: pnpm infra:up, pnpm db:migrate, pnpm db:seed, pnpm dev');
