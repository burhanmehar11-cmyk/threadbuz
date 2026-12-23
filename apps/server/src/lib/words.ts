import { searchTerms } from '@threadbuz/contracts';
import { sql, type Sql } from '@threadbuz/db';

/** For lists that are short enough to be looked through. Finds nothing when there is no word to look for. */
export const matching = (text: Sql, q: string): Sql => sql`coalesce(authz.word_index(${text}) @@ authz.word_query(${searchTerms(q)}::text[]), false)`;
