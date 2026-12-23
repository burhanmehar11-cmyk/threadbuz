import { z } from './zod.ts';

export const Id = z.uuid();
/** Room sequences are 64-bit in PostgreSQL, so they travel as decimal strings. */
export const Seq = z.string().regex(/^\d{1,19}$/);
export const Timestamp = z.iso.datetime({ offset: true });
export const Email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('Enter a valid email address.'));

export const Role = z.enum(['owner', 'admin', 'member']);
export type Role = z.infer<typeof Role>;
export const MemberStatus = z.enum(['active', 'suspended', 'removed']);
export type MemberStatus = z.infer<typeof MemberStatus>;

export const LIMITS = {
  messageChars: 4000,
  topicChars: 250,
  nameChars: 80,
  pageDefault: 50,
  pageMax: 100,
  eventsPage: 200,
  filesPerMessage: 10,
  /** Width times height. */
  picturePixels: 20_000_000,
  /** Different ones on one message. */
  reactionsPerMessage: 20,
  pinsPerRoom: 100,
  inviteDays: 7,
} as const;

/** Compares two decimal-string sequences without losing precision. */
export function compareSeq(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}
export const maxSeq = (a: string, b: string): string => (compareSeq(a, b) >= 0 ? a : b);

export const Ok = z.object({ ok: z.literal(true) });
export const OK: z.infer<typeof Ok> = { ok: true };

/** What somebody typed to find something. */
export const SearchText = z.string().trim().min(1).max(200);
/** Exactly one emoji, as keyboards and pickers write it. Not a letter, a word or several at once. */
export const OneEmoji = z.string().max(40).regex(/^\p{RGI_Emoji}$/v);
