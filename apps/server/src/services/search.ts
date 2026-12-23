import { searchTerms, type SearchPage, type SearchQuery } from '@threadbuz/contracts';
import { sql, type Db } from '@threadbuz/db';
import type { z } from 'zod';
import type { Actor } from '../http/route.ts';
import { messagesById } from './messages.ts';

/** Messages this person may read. The database checks that first, so nothing about the others shows. */
export async function searchMessages(db: Db, actor: Actor, query: z.output<typeof SearchQuery>): Promise<SearchPage> {
  const { room = null, from = null, since = null, until = null, before = null, limit } = query;
  const found = await db.rows<{ id: string }>(sql`
    SELECT id FROM authz.find_messages(${searchTerms(query.q)}::text[], ${room}, ${from}, ${since}, ${until}, ${before}, ${limit + 1}) AS id`);
  const ids = found.slice(0, limit).map(({ id }) => id);
  const messages = await messagesById(db, actor, ids);
  return { messages: ids.flatMap((id) => messages.get(id) ?? []), next: found.length > limit ? ids.at(-1)! : null };
}
