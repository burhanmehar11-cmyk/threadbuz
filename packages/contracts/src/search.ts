import { z } from './zod.ts';
import { Id, SearchText, Timestamp } from './common.ts';
import { Message } from './messages.ts';

export const SearchQuery = z.object({
  q: SearchText,
  room: Id.optional(),
  from: Id.optional(),
  since: Timestamp.optional(),
  /** The first moment that no longer counts. */
  until: Timestamp.optional(),
  before: Id.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
/** Newest first. There is no total, because counting would take as long as reading everything. */
export const SearchPage = z.object({ messages: z.array(Message), next: Id.nullable() });
export type SearchPage = z.infer<typeof SearchPage>;

/** What has to stand in a text: each word, and "words in quotes" as they are. */
export function searchTerms(text: string): string[] {
  const terms = [...text.matchAll(/["“”„]([^"“”„]+)["“”„]?|[^\s"“”„]+/g)].map(([all, phrase]) => (phrase ?? all.replace(/[.,;:!?…]+$/, '')).trim());
  return [...new Set(terms.filter(Boolean))].slice(0, 12);
}
