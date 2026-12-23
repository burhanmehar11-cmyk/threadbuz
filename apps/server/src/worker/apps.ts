import { sql, withWorkspaceJob } from '@threadbuz/db';
import { send, sign, SendError } from '../lib/outgoing.ts';
import { MailError } from '../mail/transport.ts';
import type { Handler } from './jobs.ts';

interface Delivery {
  appId: string;
  event: 'message' | 'command' | 'test' | 'run';
  url: string | null;
  name: string;
  command: string | null;
  secret: string | null;
  oldSecret: string | null;
  open: boolean;
  room: { id: string; name: string } | null;
  user: { id: string; name: string } | null;
  message: { id: string; text: string; threadOf: string | null; createdAt: string } | null;
}
/** Somebody waits for the answer to a command. After a minute it only confuses. */
const TRIES = { message: 6, run: 6, command: 3, test: 1 };
export const secretContext = (appId: string) => `app:${appId}`;

/** Sends one event to the app it belongs to, signed, and to nobody else. */
export const deliverToApp: Handler = async (job, { pool, sealer, config }) => {
  const id = String(job.data.id);
  const inside = <T>(work: Parameters<typeof withWorkspaceJob<T>>[2]) => withWorkspaceJob(pool, job.workspaceId!, work);
  const note = (state: string, status: number | null = null, problem: string | null = null) => inside((db) => db.exec(sql`SELECT authz.note_delivery(${id}, ${state}, ${job.attempts}, ${status}, ${problem})`));
  const { delivery } = await inside((db) => db.one<{ delivery: Delivery | null }>(sql`SELECT authz.delivery(${id}) AS delivery`));
  if (!delivery) return { skipped: 'app_gone' };
  if (!delivery.open) {
    await note('skipped', null, 'closed');
    return { skipped: 'closed' };
  }
  try {
    if (delivery.event === 'run') {
      // The steps and the note that they were done are one transaction.
      const { result } = await inside(async (db) => {
        const ran = await db.one<{ result: string }>(sql`SELECT authz.run_workflow(${id}) AS result`);
        await db.exec(sql`SELECT authz.note_delivery(${id}, ${ran.result === 'done' ? 'done' : 'skipped'}, ${job.attempts}, NULL, ${ran.result === 'done' ? null : 'closed'})`);
        return ran;
      });
      return result === 'done' ? { done: true } : { skipped: result };
    }
    const { event, room, user, message } = delivery;
    const body = JSON.stringify({ id, event, workspaceId: job.workspaceId, room, user, ...(event === 'message' ? { message } : {}), ...(event === 'command' ? { command: delivery.command, text: job.secret ?? '' } : {}) });
    const secrets = [delivery.secret, delivery.oldSecret].flatMap((sealed) => (sealed ? [sealer.open(Buffer.from(sealed, 'base64'), secretContext(delivery.appId))] : []));
    const at = Math.floor(Date.now() / 1000);
    const answer = await send(delivery.url!, { body, local: config.HOOKS_ALLOW_LOCAL, headers: { 'x-threadbuz-delivery': id, 'x-threadbuz-timestamp': String(at), 'x-threadbuz-signature': sign(body, at, secrets) } });
    if (event === 'command') {
      const text = textOf(answer.text);
      if (text) await inside((db) => db.exec(sql`SELECT authz.answer_command(${id}, ${text})`));
    }
    await note('done', answer.status);
    return { done: true };
  } catch (error) {
    const known = error instanceof SendError ? error : null;
    const last = known?.permanent || job.attempts >= TRIES[delivery.event];
    await note(last ? 'failed' : 'waiting', known?.status ?? null, known?.problem ?? 'internal');
    throw new MailError(known?.problem ?? 'internal', Boolean(last));
  }
};

/** An answer is optional, and only its `text` is used. */
function textOf(answer: string): string | null {
  try {
    const { text } = JSON.parse(answer) as { text?: unknown };
    return typeof text === 'string' && text.trim() ? text.trim().slice(0, 10_000) : null;
  } catch {
    return null;
  }
}
