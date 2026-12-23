/** Operator commands that run on the server host, with the migration login. There is no web address for these. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Email, Id } from '@threadbuz/contracts';
import { createPool, uuidv7 } from '@threadbuz/db';
import type pg from 'pg';
import { digest, newToken } from '../lib/crypto.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);

const [command = '', ...rest] = process.argv.slice(2).filter((arg) => arg !== '--');
const option = (name: string) => {
  const index = rest.indexOf(`--${name}`);
  return index === -1 ? undefined : rest[index + 1];
};
const need = (key: string) => {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not set.`);
  return value;
};
const first = rest.find((arg, index) => !arg.startsWith('--') && !rest[index - 1]?.startsWith('--'));
const say = (text: string) => void process.stdout.write(`${text}\n`);
const record = (db: pg.Pool, workspace: string | null, action: string, type: string, id: string) =>
  db.query(`INSERT INTO audit_events (id, workspace_id, actor_kind, action, resource_type, resource_id) VALUES ($1, $2, 'operator', $3, $4, $5)`, [uuidv7(), workspace, action, type, id]);

const COMMANDS: Record<string, { usage: string; run: (db: pg.Pool) => Promise<void> }> = {
  'invite-owner': {
    usage: 'invite-owner <email> [--tier trial|studio|agency]',
    async run(db) {
      const email = Email.safeParse(first);
      if (!email.success) throw new Error('Give the email address of the person who will own the workspace.');
      const tier = option('tier') ?? 'trial';
      if (!['trial', 'studio', 'agency'].includes(tier)) throw new Error('--tier is trial, studio or agency.');
      const token = newToken();
      await db.query(`INSERT INTO operator_invites (id, email, token_digest, tier, expires_at) VALUES ($1, $2, $3, $4, now() + interval '7 days')`, [uuidv7(), email.data, digest(token), tier]);
      // Printed once. Only a digest is stored, so it cannot be shown again.
      say(`Send this link to ${email.data}. It works once, for 7 days, and only with that address:\n\n${need('APP_ORIGIN')}/join#${token}`);
    },
  },
  status: {
    usage: 'status',
    async run(db) {
      const { rows } = await db.query<Record<string, string | number>>('SELECT * FROM authz.health()');
      const now = rows[0]!;
      const failures = await db.query<{ kind: string; reason: string | null; count: string }>(`SELECT kind, failure_class AS reason, count(*) FROM outbox_jobs WHERE state = 'failed' OR (state = 'queued' AND attempts > 0) GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20`);
      const size = await db.query<{ size: string }>('SELECT pg_size_pretty(pg_database_size(current_database())) AS size');
      say(`Database            ${size.rows[0]!.size}`);
      say(`Waiting work        ${now.queued}, the oldest overdue by ${now.overdue_seconds} s`);
      say(`Failed today        ${now.failed_today}`);
      say(`Mail today          ${now.mail_signin} for signing in, ${now.mail_other} other, of ${process.env.MAIL_DAILY_LIMIT || 100}`);
      say(`Files to remove     ${now.discarded}`);
      say(`Deletions waiting   ${now.deletions_waiting}`);
      const latest = path.join(process.env.BACKUP_ROOT || path.join(root, 'var/backups'), 'latest.json');
      const backup = existsSync(latest) ? (JSON.parse(readFileSync(latest, 'utf8')) as { finishedAt: string }) : null;
      const hours = backup ? (Date.now() - Date.parse(backup.finishedAt)) / 3_600_000 : null;
      say(`Last backup         ${hours === null ? 'none on this machine' : `${hours.toFixed(1)} hours ago${hours > 26 ? '. TOO OLD' : ''}`}`);
      for (const { kind, reason, count } of failures.rows) say(`  ${count} × ${kind}: ${reason ?? 'unknown'}`);
      if (Number(now.failed_today) || Number(now.overdue_seconds) > 900) process.exitCode = 2;
    },
  },
  'keep-workspace': {
    usage: 'keep-workspace <workspace id>',
    async run(db) {
      const id = Id.parse(first);
      const { rowCount } = await db.query('DELETE FROM deletions WHERE workspace_id = $1 AND purged_at IS NULL', [id]);
      if (!rowCount) throw new Error('No deletion of this workspace is waiting.');
      await db.query(`UPDATE workspaces SET status = 'active' WHERE id = $1 AND status = 'deleting'`, [id]);
      await record(db, id, 'workspace.kept', 'workspace', id);
      say('The workspace is open again. Everything in it is still there.');
    },
  },
  'reset-two-step': {
    usage: 'reset-two-step <email>',
    async run(db) {
      const email = Email.parse(first);
      const { rows } = await db.query<{ id: string }>(`UPDATE auth."user" SET "twoFactorEnabled" = false WHERE email = $1 AND "twoFactorEnabled" RETURNING id`, [email]);
      if (!rows[0]) throw new Error('No account with this address uses two-step sign-in.');
      await db.query('DELETE FROM auth."twoFactor" WHERE "userId" = $1', [rows[0].id]);
      await db.query('DELETE FROM auth.session WHERE "userId" = $1', [rows[0].id]);
      await record(db, null, 'user.two_step_reset', 'user', rows[0].id);
      say('Two-step sign-in is off for this account, and all its devices are signed out. Make sure you know who asked for it.');
    },
  },
};

try {
  const chosen = COMMANDS[command];
  if (!chosen) throw new Error(`Usage:\n${Object.values(COMMANDS).map(({ usage }) => `  ${usage}`).join('\n')}`);
  const pool = createPool(need('MIGRATION_DATABASE_URL'), { max: 1 });
  try {
    await chosen.run(pool);
  } finally {
    await pool.end();
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
