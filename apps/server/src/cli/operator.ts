/** Operator commands that run on the server host, with the migration login. There is no web address for these. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Email } from '@threadbuz/contracts';
import { createPool, uuidv7 } from '@threadbuz/db';
import { digest, newToken } from '../lib/crypto.ts';

const envFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [command, ...rest] = process.argv.slice(2).filter((arg) => arg !== '--');
const option = (name: string) => {
  const index = rest.indexOf(`--${name}`);
  return index === -1 ? undefined : rest[index + 1];
};
const need = (key: string) => {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not set.`);
  return value;
};

try {
  if (command !== 'invite-owner') throw new Error('Usage: invite-owner <email> [--tier trial|studio|agency]');
  const email = Email.safeParse(rest.find((arg, index) => !arg.startsWith('--') && !rest[index - 1]?.startsWith('--')));
  if (!email.success) throw new Error('Give the email address of the person who will own the workspace.');
  const tier = option('tier') ?? 'trial';
  if (!['trial', 'studio', 'agency'].includes(tier)) throw new Error('--tier is trial, studio or agency.');
  const token = newToken();
  const pool = createPool(need('MIGRATION_DATABASE_URL'), { max: 1 });
  try {
    await pool.query(`INSERT INTO operator_invites (id, email, token_digest, tier, expires_at) VALUES ($1, $2, $3, $4, now() + interval '7 days')`, [uuidv7(), email.data, digest(token), tier]);
  } finally {
    await pool.end();
  }
  // Printed once. Only a digest is stored, so it cannot be shown again.
  process.stdout.write(`Send this link to ${email.data}. It works once, for 7 days, and only with that address:\n\n${need('APP_ORIGIN')}/join#${token}\n`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
