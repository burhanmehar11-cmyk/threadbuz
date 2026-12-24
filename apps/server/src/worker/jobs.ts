import type { LinkState, Outcome } from '@threadbuz/contracts';
import { sql, uuidv7, withoutTenant, withWorkspaceJob } from '@threadbuz/db';
import type pg from 'pg';
import type { Config } from '../config.ts';
import { purgeDiscarded } from '../files/purge.ts';
import type { FileStore } from '../files/store.ts';
import {
  closedLetter,
  codeLetter,
  decidedLetter,
  existsLetter,
  inviteLetter,
  render,
  resetLetter,
  clientCode,
  clientInvite,
  clientNews,
  clientWrote,
  reviewLetter,
  reviewReminder,
  verifyLetter,
  type Letter,
} from '../mail/templates.ts';
import type { Sealer } from '../lib/crypto.ts';
import { deliverToApp } from './apps.ts';
import { sendPush } from './push.ts';
import { MailError, type MailTransport } from '../mail/transport.ts';

/** How long an entry stays in somebody's activity list. The message itself stays. */
const INBOX_DAYS = 90;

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
  sealer: Sealer;
  files: FileStore;
}
/** `skipped` ends the job without doing it, because it no longer makes sense. */
export type Ending = { done: true; ref?: string } | { skipped: string };
export type Handler = (job: Job, context: JobContext) => Promise<Ending>;

/** The provider counts messages per UTC day. A letter that finds the day used up waits for the next one. */
async function deliver(job: Job, { mail, pool, config }: JobContext, to: string, letter: Letter): Promise<Ending> {
  const signin = job.queue === 'auth' || job.kind === 'review.code';
  const { rows } = await pool.query<{ free: boolean }>('SELECT authz.take_mail($1, $2, $3) AS free', [signin, config.MAIL_DAILY_LIMIT, config.MAIL_AUTH_RESERVE]);
  if (!rows[0]?.free) throw new MailError('daily_limit', false, 86_400_000 - (Date.now() % 86_400_000) + Math.random() * 600_000);
  try {
    return { done: true, ref: await mail.send({ id: job.id, to, ...render(letter) }) };
  } catch (error) {
    // What the provider refused, or never saw, doesn't count.
    await pool.query('SELECT authz.return_mail($1)', [signin]);
    throw error;
  }
}
const olderThan = (job: Job, minutes: number) => Date.now() - Date.parse(job.createdAt) > minutes * 60_000;
const address = (job: Job) => String(job.data.email);

interface ReviewMail {
  version_id: string;
  email: string;
  workspace: string;
  title: string;
  state: LinkState;
  expires_at: string;
  reminded: boolean;
}
/** Read right before a letter goes out: the request may have been answered, withdrawn or replaced while the job waited. */
const reviewBehind = (job: Job, { pool }: JobContext) =>
  withWorkspaceJob(pool, job.workspaceId!, (db) => db.maybe<ReviewMail>(sql`SELECT * FROM authz.review_letter(${String(job.data.grantId)})`));

const clientBehind = (job: Job, { pool }: JobContext) =>
  withWorkspaceJob(pool, job.workspaceId!, (db) => db.maybe<{ email: string; workspace: string; client: string; sealed: Buffer; may_enter: boolean }>(sql`SELECT * FROM authz.client_letter(${String(job.data.personId)})`));
/** The link of a client's page is kept encrypted, because every later letter leads to the same one. */
const clientLetter =
  (write: (origin: string, locator: string, workspace: string) => Letter): Handler =>
  async (job, context) => {
    const person = await clientBehind(job, context);
    if (!person?.may_enter) return { skipped: 'page_closed' };
    return deliver(job, context, person.email, write(context.config.APP_ORIGIN, context.sealer.open(person.sealed, String(job.data.personId)), person.workspace));
  };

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

  'scheduled.due': async (job, { pool }) => {
    const { result } = await withWorkspaceJob(pool, job.workspaceId!, (db) => db.one<{ result: string }>(sql`SELECT authz.deliver_scheduled(${String(job.data.id)}, ${uuidv7()}) AS result`));
    // Moved to a later time or taken back: that has a job of its own, or none.
    return result === 'done' ? { done: true } : { skipped: result };
  },

  'app.deliver': deliverToApp,
  'push.send': sendPush,

  'review.invite': async (job, context) => {
    const review = await reviewBehind(job, context);
    if (review?.state !== 'pending') return { skipped: 'review_closed' };
    return deliver(job, context, review.email, reviewLetter(context.config.APP_ORIGIN, job.secret!, review.workspace, review.title, review.expires_at));
  },
  'review.reminder': async (job, context) => {
    const review = await reviewBehind(job, context);
    if (review?.state !== 'pending' || review.reminded) return { skipped: 'review_closed' };
    const outcome = await deliver(job, context, review.email, reviewReminder(context.config.APP_ORIGIN, job.secret!, review.workspace, review.title, review.expires_at));
    await withWorkspaceJob(context.pool, job.workspaceId!, (db) => db.exec(sql`SELECT authz.mark_reminded(${review.version_id})`));
    return outcome;
  },
  'review.code': async (job, context) => {
    if (olderThan(job, 9)) return { skipped: 'code_expired' };
    const review = await reviewBehind(job, context);
    return review ? deliver(job, context, review.email, codeLetter(job.secret!, review.workspace)) : { skipped: 'review_gone' };
  },
  'review.closed': async (job, context) => {
    const review = await reviewBehind(job, context);
    return review ? deliver(job, context, review.email, closedLetter(review.workspace, review.title, review.state)) : { skipped: 'review_gone' };
  },
  'review.decided': async (job, context) => {
    const decision = await withWorkspaceJob(context.pool, job.workspaceId!, (db) =>
      db.maybe<{ email: string; workspace: string; title: string; ordinal: number; outcome: Outcome; deliverable_id: string }>(sql`SELECT * FROM authz.decision_letter(${String(job.data.versionId)})`),
    );
    if (!decision) return { skipped: 'nobody_to_tell' };
    const url = `${context.config.APP_ORIGIN}/w/${job.workspaceId}/reviews/${decision.deliverable_id}`;
    return deliver(job, context, decision.email, decidedLetter(url, decision.workspace, decision.title, decision.ordinal, decision.outcome));
  },

  'client.invite': clientLetter(clientInvite),
  'client.news': clientLetter(clientNews),
  'client.code': async (job, context) => {
    if (olderThan(job, 9)) return { skipped: 'code_expired' };
    const person = await clientBehind(job, context);
    return person?.may_enter ? deliver(job, context, person.email, clientCode(job.secret!, person.workspace)) : { skipped: 'page_closed' };
  },
  'client.wrote': async (job, context) => {
    const page = await withWorkspaceJob(context.pool, job.workspaceId!, (db) => db.maybe<{ email: string; workspace: string; client: string; room_id: string }>(sql`SELECT * FROM authz.client_wrote_letter(${String(job.data.projectId)})`));
    return page ? deliver(job, context, page.email, clientWrote(`${context.config.APP_ORIGIN}/w/${job.workspaceId}/c/${page.room_id}`, page.workspace, page.client)) : { skipped: 'nobody_to_tell' };
  },

  // Queued by the database whenever a file is removed, whatever removed it.
  'files.purge': async (_job, { pool, files }) => {
    await purgeDiscarded(pool, files);
    return { done: true };
  },

  'maintenance.hourly': async (_job, { pool, config, files }) => {
    await withoutTenant(pool, async (db) => {
      await db.exec(sql`SELECT authz.expire_counters(), authz.expire_auth(), authz.expire_events(${config.EVENT_RETENTION_DAYS}), authz.expire_files(), authz.tidy_calls(), authz.end_guests(), authz.expire_deliveries(), authz.expire_inbox(${INBOX_DAYS}), authz.expire_records(${config.AUDIT_RETENTION_DAYS}), authz.advance_plans(${config.OWNER_EMAIL ?? ''})`);
      // Finished work is kept for a week for support questions. It holds no links.
      await db.exec(sql`DELETE FROM outbox_jobs WHERE state IN ('done', 'cancelled') AND finished_at < now() - interval '7 days'`);
      await db.exec(sql`DELETE FROM outbox_jobs WHERE state = 'failed' AND finished_at < now() - interval '30 days'`);
    });
    // Requests that ran out are already treated as closed everywhere. This writes it down, a few at a time.
    for (let round = 0; round < 20; round++) {
      const { closed } = await withoutTenant(pool, (db) => db.one<{ closed: string }>(sql`SELECT authz.expire_reviews()::text AS closed`));
      if (closed === '0') break;
    }
    // Workspaces whose owner deleted them, once the time for second thoughts is over.
    for (let round = 0; round < 20; round++) if (!(await withoutTenant(pool, (db) => db.one<{ more: boolean }>(sql`SELECT authz.purge_due() AS more`))).more) break;
    // Also what an earlier attempt could not remove.
    await purgeDiscarded(pool, files);
    return { done: true };
  },
};
