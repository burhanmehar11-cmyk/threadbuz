import { Id } from './common.ts';
import { SearchQuery } from './search.ts';
import { z } from './zod.ts';

export const AssistInput = SearchQuery.pick({ q: true, room: true, from: true, since: true, until: true });
/** Every sentence names the message it comes from. One without a source is never shown. */
export const AssistAnswer = z.object({ points: z.array(z.object({ text: z.string(), id: Id, roomId: Id, rootId: Id.nullable() })), read: z.number().int() });
export type AssistAnswer = z.infer<typeof AssistAnswer>;
export const AssistUse = z.object({ requests: z.number().int(), characters: z.number().int(), limit: z.number().int(), /** In dollars. */ cost: z.number() });
export type AssistUse = z.infer<typeof AssistUse>;
