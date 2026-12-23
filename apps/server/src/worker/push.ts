import { createHash } from 'node:crypto';
import { sql, withWorkspaceJob } from '@threadbuz/db';
import { send, SendError } from '../lib/outgoing.ts';
import { encryptPush, pushKeys } from '../lib/push.ts';
import { MailError } from '../mail/transport.ts';
import type { Handler } from './jobs.ts';

interface About {
  workspace: string;
  workspaceId: string;
  roomId: string;
  rootId: string | null;
  direct: boolean;
  room: string | null;
  sender: string | null;
  devices: { id: string; endpoint: string; key: string; auth: string; names: boolean }[];
}
const WHAT: Record<string, string> = { mention: 'mentioned you', reply: 'replied in a thread', message: 'wrote', decision: 'A client answered', reminder: 'Your reminder is due' };

/** What a lock screen may show. Never what was written. */
export function notice(about: Omit<About, 'devices'>, kind: string, message: string, names: boolean): { title: string; body: string; tag: string; path: string } {
  const path = `/w/${about.workspaceId}/c/${about.roomId}${about.rootId ? `/t/${about.rootId}` : ''}?m=${message}`;
  const where = about.direct ? '' : about.room ? ` in #${about.room}` : '';
  const what = WHAT[kind] ?? WHAT.message!;
  const body = !names ? 'Something new for you' : kind === 'decision' || kind === 'reminder' ? `${what}${where}` : `${about.sender ?? 'Somebody'} ${about.direct ? 'wrote to you' : what}${where}`;
  return { title: about.workspace, body, tag: `${about.workspaceId}:${kind === 'reminder' ? `reminder:${message}` : about.roomId}`, path };
}

export const sendPush: Handler = async (job, { pool, config }) => {
  if (!config.ENABLE_WEB_PUSH) return { skipped: 'off' };
  const { user, message, kind } = job.data as { user: string; message: string; kind: string };
  // Old news would only wake somebody up.
  if (Date.now() - new Date(job.createdAt).getTime() > 6 * 3600_000) return { skipped: 'too_late' };
  const inside = <T>(work: Parameters<typeof withWorkspaceJob<T>>[2]) => withWorkspaceJob(pool, job.workspaceId!, work);
  const { about } = await inside((db) => db.one<{ about: About | null }>(sql`SELECT authz.push_about(${user}, ${message}, ${kind}) AS about`));
  if (!about?.devices.length) return { skipped: 'nobody_to_tell' };
  const keys = pushKeys(config.OUTBOX_SECRET);
  // A push service keeps only the last one of a topic for a device that is off.
  const topic = createHash('sha256').update(about.roomId).digest('base64url').slice(0, 32);
  const results = await Promise.allSettled(about.devices.map(async (device) => {
    const body = encryptPush(JSON.stringify(notice(about, kind, message, device.names)), { key: Buffer.from(device.key, 'base64'), auth: Buffer.from(device.auth, 'base64') });
    try {
      await send(device.endpoint, { body, local: config.HOOKS_ALLOW_LOCAL, headers: { 'content-type': 'application/octet-stream', 'content-encoding': 'aes128gcm', ttl: '21600', urgency: 'high', topic, authorization: `vapid t=${keys.jwt(new URL(device.endpoint).origin, config.APP_ORIGIN)}, k=${keys.publicKey}` } });
    } catch (error) {
      // The browser took its permission back or the app was removed.
      if (error instanceof SendError && (error.status === 404 || error.status === 410 || error.problem === 'address_refused')) return inside((db) => db.exec(sql`SELECT authz.drop_device(${device.id})`));
      throw error;
    }
  }));
  // With several devices a second attempt would ring twice on those it reached.
  const failed = results.filter((result) => result.status === 'rejected');
  if (failed.length === results.length) throw new MailError((failed[0]!.reason as SendError).problem ?? 'internal', (failed[0]!.reason as SendError).permanent ?? false);
  return { done: true };
};
