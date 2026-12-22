import { sql, uuidv7, type Db } from '@threadbuz/db';
import type { Sealer } from './crypto.ts';

export type Queue = 'auth' | 'review' | 'notify' | 'maintenance';
export interface NewJob {
  queue: Queue;
  kind: string;
  /** The same key never runs twice, however often the request that created it is repeated. */
  dedupeKey: string;
  /** Identifiers and addresses only. Anything that grants access goes in `secret`. */
  data: Record<string, unknown>;
  secret?: string;
  workspaceId?: string;
  runAt?: string;
}

/** Part of the caller's transaction: the work exists exactly when the change it belongs to does. */
export async function enqueue(db: Db, sealer: Sealer, job: NewJob): Promise<void> {
  const id = uuidv7();
  await db.exec(sql`
    INSERT INTO outbox_jobs (id, workspace_id, queue, kind, dedupe_key, data, sealed, run_at)
    VALUES (${id}, ${job.workspaceId ?? null}, ${job.queue}, ${job.kind}, ${job.dedupeKey}, ${JSON.stringify(job.data)},
            ${job.secret === undefined ? null : sealer.seal(job.secret, id)}, coalesce(${job.runAt ?? null}::timestamptz, now()))
    ON CONFLICT DO NOTHING`);
}
