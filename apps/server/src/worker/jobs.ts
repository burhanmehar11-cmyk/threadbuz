import { sql, withoutTenant, withWorkspaceJob } from '@threadbuz/db';
import type pg from 'pg';
import type { Config } from '../config.ts';
import { purgeDiscarded } from '../files/purge.ts';
import type { FileStore } from '../files/store.ts';
import { existsLetter, inviteLetter, render, resetLetter, verifyLetter, type Letter } from '../mail/templates.ts';
import type { MailTransport } from '../mail/transport.ts';

export interface Job {
  id: string;
  workspaceId: string | null;
  queue: string;
  kind: string;
  data: Record<string, unknown>;
  /** Decrypted one-time value. */
  secret: string | null;
  createdAt: string;
  attempts: number;
}
export interface JobContext {
  config: Config;
  pool: pg.Pool;
  mail: MailTransport;
  files: FileStore;
}
/** `skipped` ends the job without doing it, because it no longer makes sense. */
export type Outcome = { done: true; ref?: string } | { skipped: string };
export type Handler = (job: Job, context: JobContext) => Promise<Outcome>;

const deliver = async (job: Job, { mail }: JobContext, to: string, letter: Letter): Promise<Outcome> => ({ done: true, ref: await mail.send({ id: job.id, to, ...render(letter) }) });
const olderThan = (job: Job, minutes: number) => Date.now() - Date.parse(job.createdAt) > minutes * 60_000;
const address = (job: Job) => String(job.data.email);

export const HANDLERS: Record<string, Handler> = {
  // A link that would arrive after it stopped working only confuses people.
  'auth.verify': async (job, context) => (olderThan(job, 23 * 60) ? { skipped: 'link_expired' } : deliver(job, context, address(job), verifyLetter(context.config.APP_ORIGIN, job.secret!))),
  'auth.reset': async (job, context) => (olderThan(job, 50) ? { skipped: 'link_expired' } : deliver(job, context, address(job), resetLetter(context.config.APP_ORIGIN, job.secret!))),
  'auth.exists': async (job, context) => deliver(job, context, address(job), existsLetter(context.config.APP_ORIGIN)),

  'invite.member': async (job, context) => {
    // Read again just before sending: it may have been withdrawn or replaced while the job waited.
    const invite = await withWorkspaceJob(context.pool, job.workspaceId!, (db) =>
      db.maybe<{ email: string; inviter: string | null; workspace: string }>(sql`
        SELECT i.email, w.name AS workspace, m.display_name AS inviter FROM invites i JOIN workspaces w ON w.id = i.workspace_id
        LEFT JOIN memberships m ON m.workspace_id = i.workspace_id AND m.user_id = i.inviter_id AND m.status = 'active'
        WHERE i.id = ${String(job.data.inviteId)} AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now() AND w.status = 'active'`),
    );
    if (!invite) return { skipped: 'invite_closed' };
    return deliver(job, context, invite.email, inviteLetter(context.config.APP_ORIGIN, job.secret!, invite.inviter ?? 'A colleague', invite.workspace));
  },

  // Queued by the database whenever a file is removed, whatever removed it.
  'files.purge': async (_job, { pool, files }) => {
    await purgeDiscarded(pool, files);
    return { done: true };
  },

  'maintenance.hourly': async (_job, { pool, config, files }) => {
    await withoutTenant(pool, async (db) => {
      await db.exec(sql`SELECT authz.expire_counters(), authz.expire_auth(), authz.expire_events(${config.EVENT_RETENTION_DAYS}), authz.expire_files()`);
      // Finished work is kept for a week for support questions. It holds no links.
      await db.exec(sql`DELETE FROM outbox_jobs WHERE state IN ('done', 'cancelled') AND finished_at < now() - interval '7 days'`);
      await db.exec(sql`DELETE FROM outbox_jobs WHERE state = 'failed' AND finished_at < now() - interval '30 days'`);
    });
    // Also what an earlier attempt could not remove.
    await purgeDiscarded(pool, files);
    return { done: true };
  },
};
