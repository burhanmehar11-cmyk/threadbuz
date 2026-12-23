import { AssistAnswer, AssistInput, AssistUse, searchTerms } from '@threadbuz/contracts';
import { sql } from '@threadbuz/db';
import type { Config } from '../config.ts';
import { requireManager, type Router } from '../http/route.ts';
import type { Assistant } from '../lib/assistant.ts';
import { AppError } from '../lib/errors.ts';
import type { Limiter } from '../lib/limits.ts';
import { messagesById } from '../services/messages.ts';
import { searchMessages } from '../services/search.ts';

const READS = 12;
const PATIENCE_MS = 15_000;

export function assistRoutes(route: Router, { config, limiter, assistant }: { config: Config; limiter: Limiter; assistant: Assistant | null }): void {
  route.transfer('POST', '/assist', { body: AssistInput, response: AssistAnswer, before: (me) => limiter.take(`assist:${me.userId}`, 10, 60_000) }, async ({ body, within }) => {
    if (!assistant) throw new AppError('not_found');
    const passages = await within('write', async (db, actor) => {
      // The very search the person sees, so nothing they may not read can get into an answer.
      const { messages } = await searchMessages(db, actor, { ...body, limit: READS });
      const found = messages.filter(({ kind, body: text }) => kind === 'user' && text).map(({ id, senderId, body: text, mentions }) => ({ id, who: senderId, text: text.slice(0, 2000).replace(/<@([0-9a-f-]{36})>/g, (_, user: string) => `@${mentions.find(({ userId }) => userId === user)?.label ?? 'somebody'}`) }));
      const size = found.reduce((sum, { text }) => sum + text.length, body.q.length);
      const { taken } = await db.one<{ taken: boolean }>(sql`SELECT authz.take_assist(${size}, ${Math.ceil((size * assistant.costPerThousand) / 1000)}, ${config.ASSIST_MONTHLY_CHARACTERS}) AS taken`);
      if (!taken) throw new AppError('conflict', { message: 'This month’s short answers are used up. Search works as always.' });
      return found;
    });
    if (!passages.length) return { points: [], read: 0 };
    const points = await assistant.answer(searchTerms(body.q), passages, AbortSignal.timeout(PATIENCE_MS)).catch(() => {
      throw new AppError('unavailable', { message: 'No short answer right now. The messages below are complete.' });
    });
    // While it was being made, a message can have been deleted or a channel closed to this person. Such a source takes its sentence with it.
    const now = await within('read', (db, actor) => messagesById(db, actor, points.map(({ id }) => id)));
    const known = new Set(passages.map(({ id }) => id));
    return { points: points.flatMap(({ id, text }) => { const source = known.has(id) ? now.get(id) : undefined; return source && !source.deletedAt ? [{ text, id, roomId: source.roomId, rootId: source.rootId }] : []; }), read: passages.length };
  });
  route.workspace('GET', '/assist', { response: AssistUse }, async ({ db, actor }) => {
    requireManager(actor);
    const used = await db.maybe<{ requests: number; characters: number; cost: number }>(sql`SELECT requests, characters::float8 AS characters, cost::float8 / 1000000 AS cost FROM assist_months WHERE workspace_id = ${actor.workspaceId} AND month = date_trunc('month', now() AT TIME ZONE 'UTC')::date`);
    return { ...(used ?? { requests: 0, characters: 0, cost: 0 }), limit: config.ASSIST_MONTHLY_CHARACTERS };
  });
}
