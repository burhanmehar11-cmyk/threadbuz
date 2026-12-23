import { createHmac } from 'node:crypto';
import { CallList, Id, JoinCallInput, JoinedCall, KeepCallInput, KeptCall, OK, Ok, SendSignalInput, SignalList, type Call, type Signal } from '@threadbuz/contracts';
import { sql, uuidv7 } from '@threadbuz/db';
import { z } from 'zod';
import type { Config } from '../config.ts';
import type { Router } from '../http/route.ts';
import { AppError } from '../lib/errors.ts';
import type { Limiter } from '../lib/limits.ts';

/** How long a login for the relay works. The relay itself ends nothing that is connected by then. */
const RELAY_HOURS = 4;
type Settings = Pick<Config, 'CALL_STUN_URLS' | 'CALL_TURN_URLS' | 'CALL_TURN_SECRET'>;
/** A login that ends by itself, in the form coturn and similar relays check without asking anybody. */
export function iceServers({ CALL_STUN_URLS, CALL_TURN_URLS, CALL_TURN_SECRET }: Settings, person: string, relay: boolean, now = Date.now()) {
  const servers: { urls: string[]; username?: string; credential?: string }[] = CALL_STUN_URLS.length ? [{ urls: CALL_STUN_URLS }] : [];
  if (relay && CALL_TURN_URLS.length && CALL_TURN_SECRET) {
    const username = `${Math.floor(now / 1000) + RELAY_HOURS * 3600}:${person}`;
    servers.push({ urls: CALL_TURN_URLS, username, credential: createHmac('sha1', CALL_TURN_SECRET).update(username).digest('base64') });
  }
  return servers;
}

/** Calls. The server introduces browsers to each other and never hears or sees what they send. */
export function callRoutes(route: Router, { config, limiter }: { config: Config; limiter: Limiter }): void {
  const byId = z.object({ id: Id });
  const wanted = () => {
    if (!config.ENABLE_MEDIA_CALLS) throw new AppError('not_found');
  };

  route.workspace('GET', '/calls', { response: CallList }, async ({ db, actor }) => ({
    calls: config.ENABLE_MEDIA_CALLS
      ? await db.rows<Call>(sql`
          SELECT c.id, c.room_id AS "roomId", c.started_by AS "startedBy", c.started_at AS "startedAt", p.people FROM calls c
          CROSS JOIN LATERAL (SELECT json_agg(json_build_object('id', p.id, 'userId', p.user_id, 'joinedAt', p.joined_at, 'audio', p.audio, 'video', p.video, 'screen', p.screen) ORDER BY p.joined_at, p.id) AS people
            FROM call_people p WHERE p.workspace_id = c.workspace_id AND p.room_id = c.room_id AND p.call_id = c.id AND authz.is_there(p)) AS p
          WHERE c.workspace_id = ${actor.workspaceId} AND c.ended_at IS NULL AND p.people IS NOT NULL ORDER BY c.started_at`)
      : [],
  }));
  route.workspace('POST', '/rooms/:id/call', { params: byId, body: JoinCallInput, response: JoinedCall, before: (me) => (wanted(), limiter.take(`calls:${me.userId}`, 30, 60_000)) }, async ({ db, actor, params, body }) => {
    const peerId = uuidv7();
    if (!(await db.maybe(sql`SELECT 1 FROM rooms WHERE workspace_id = ${actor.workspaceId} AND id = ${params.id}`))) throw new AppError('not_found');
    let callId: string;
    try {
      ({ id: callId } = await db.one<{ id: string }>(sql`SELECT authz.join_call(${uuidv7()}, ${params.id}, ${peerId}, ${config.CALL_PEOPLE}, ${body.audio}, ${body.video}) AS id`));
    } catch (error) {
      if (error instanceof Error && error.message === 'call_full') throw new AppError('conflict', { message: `This call is full. Up to ${config.CALL_PEOPLE} people can take part.` });
      throw error;
    }
    const { used } = await db.one<{ used: number }>(sql`
      SELECT coalesce((SELECT relayed FROM call_traffic WHERE workspace_id = ${actor.workspaceId} AND month = date_trunc('month', now() AT TIME ZONE 'UTC')::date), 0)::float8 AS used`);
    const servers = iceServers(config, peerId, used < config.CALL_RELAY_BYTES);
    return { callId, peerId, iceServers: servers, relay: servers.some((server) => server.credential) };
  });
  route.workspace('PUT', '/calls/people/:id', { params: byId, body: KeepCallInput, response: KeptCall, before: (me) => limiter.take(`call-life:${me.userId}`, 120, 60_000) }, async ({ db, params, body }) =>
    db.one<KeptCall>(sql`SELECT authz.keep_call(${params.id}, ${body.audio}, ${body.video}, ${body.screen}, ${body.relayed}) AS here`));
  route.workspace('DELETE', '/calls/people/:id', { params: byId, response: Ok }, async ({ db, params }) => {
    await db.exec(sql`SELECT authz.leave_call(${params.id})`);
    return OK;
  });
  route.workspace('POST', '/calls/people/:id/signals', { params: byId, body: SendSignalInput, response: Ok, before: (me) => limiter.take(`signals:${me.userId}`, 240, 60_000) }, async ({ db, params, body }) => {
    await db.exec(sql`SELECT authz.send_signal(${params.id}, ${body.to}, ${JSON.stringify(body.signal)})`);
    return OK;
  });
  route.workspace('GET', '/calls/people/:id/signals', { params: byId, query: z.object({ after: z.string().regex(/^\d{1,18}$/).default('0') }), response: SignalList }, async ({ db, params, query }) => {
    const rows = await db.rows<{ id: string; from: string; data: string }>(sql`SELECT id::text, from_peer AS "from", data FROM authz.read_signals(${params.id}, ${query.after}::bigint)`);
    return { signals: rows.map(({ id, from, data }) => ({ id, from, signal: JSON.parse(data) as Signal })) };
  });
}
