import { z } from './zod.ts';
import { Email, Id, Timestamp } from './common.ts';
import { ClientName, Outcome, cleanLine, cleanText } from './reviews.ts';

export const CLIENT_LIMITS = { welcomeChars: 2000, titleChars: 200, bodyChars: 4000, docChars: 20_000, choices: 10, choiceChars: 120, wordsChars: 2000, people: 20 } as const;

/** What can stand on a client's page. Everything there was put there for the client, one thing at a time. */
export const ClientItemKind = z.enum(['news', 'step', 'link', 'question', 'message', 'doc', 'picture']);
export type ClientItemKind = z.infer<typeof ClientItemKind>;

const Shown = z.object({
  id: Id,
  kind: ClientItemKind,
  title: z.string(),
  body: z.string(),
  url: z.string().nullable(),
  dueOn: z.iso.date().nullable(),
  done: z.boolean(),
  /** Answers to pick from. Empty when any words will do. */
  choices: z.array(z.string()).default([]),
  image: z.object({ id: Id, width: z.number().int(), height: z.number().int() }).nullable().default(null),
  answer: z.string().nullable(),
  answeredAt: Timestamp.nullable(),
  /** The mailbox that wrote the message or the answer. */
  by: z.string().nullable(),
  fromTeam: z.boolean(),
  createdAt: Timestamp,
});
export const ClientItem = Shown;
export type ClientItem = z.infer<typeof ClientItem>;

/* The team's side */

export const ClientPerson = z.object({ id: Id, email: z.string(), seenAt: Timestamp.nullable(), createdAt: Timestamp });
export type ClientPerson = z.infer<typeof ClientPerson>;
export const ClientPage = z.object({
  id: Id,
  label: z.string(),
  archived: z.boolean(),
  roomId: Id,
  welcome: z.string(),
  open: z.boolean(),
  people: z.array(ClientPerson),
  items: z.array(ClientItem),
});
export type ClientPage = z.infer<typeof ClientPage>;

/** What a new page begins with: nothing, a ready-made start, or what stands on the page of another client. */
export const ClientStart = z.enum(['empty', 'project', 'campaign', 'website']);
export type ClientStart = z.infer<typeof ClientStart>;
export const OpenClientPageInput = z.object({ client: ClientName, roomId: Id, start: z.union([ClientStart, Id]).default('empty') });
export const UpdateClientPageInput = z.object({ welcome: cleanText(CLIENT_LIMITS.welcomeChars).optional(), open: z.boolean().optional(), roomId: Id.optional() });
const title = cleanLine(CLIENT_LIMITS.titleChars, 'Write a few words.');
const body = cleanText(CLIENT_LIMITS.bodyChars).default('');
export const ClientWords = cleanText(CLIENT_LIMITS.wordsChars).pipe(z.string().min(1, 'Write something first.'));
export const ClientItemInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('news'), title, body }),
  z.object({ kind: z.literal('step'), title, body, dueOn: z.iso.date().nullable().default(null) }),
  z.object({ kind: z.literal('link'), title, url: z.url({ protocol: /^https$/, error: 'Use an address that begins with https://.' }).max(1000) }),
  z.object({ kind: z.literal('doc'), title, body: cleanText(CLIENT_LIMITS.docChars).pipe(z.string().min(1, 'Write something first.')) }),
  /** Without a file, the picture stays the one it is. */
  z.object({ kind: z.literal('picture'), title, body, fileId: Id.nullable().default(null) }),
  z.object({
    kind: z.literal('question'),
    title,
    body,
    dueOn: z.iso.date().nullable().default(null),
    choices: z
      .array(cleanLine(CLIENT_LIMITS.choiceChars, 'Write a few words.'))
      .max(CLIENT_LIMITS.choices, `Use up to ${CLIENT_LIMITS.choices} answers.`)
      .refine((all) => all.length !== 1 && new Set(all).size === all.length, 'Give at least two answers, each of them once.')
      .default([]),
  }),
  z.object({ kind: z.literal('message'), body: ClientWords }),
]);
export type ClientItemInput = z.infer<typeof ClientItemInput>;
/** How dark a colour is, so white letters on it can be read (WCAG, 4.5 to 1). */
export function carriesWhite(tint: string): boolean {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(tint.slice(at, at + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5;
}
/** The look of all pages of a workspace. */
export const ClientBrand = z.object({ tint: z.string().nullable(), logo: z.string().nullable() });
export type ClientBrand = z.infer<typeof ClientBrand>;
export const ClientBrandInput = z.object({
  tint: z.string().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Choose a colour.').refine(carriesWhite, 'Choose a darker colour, so white letters on it can be read.').nullable(),
  /** `keep`, `none`, or a picture uploaded a moment ago. */
  logo: z.union([z.enum(['keep', 'none']), Id]).default('keep'),
});
export const TickInput = z.object({ done: z.boolean() });
export const ClientPersonInput = z.object({ email: Email });

/* The client's side */

export const PublicClientPage = z.object({
  /** The mailbox that proved itself. */
  email: z.string(),
  /** Null when the team closed the page, or took this mailbox off it. */
  page: z
    .object({
      workspace: z.string(),
      client: z.string(),
      welcome: z.string(),
      tint: z.string().nullable().default(null),
      logo: z.boolean().default(false),
      items: z.array(ClientItem),
      reviews: z.array(z.object({ version: Id, title: z.string(), ordinal: z.number().int(), state: z.enum(['pending', ...Outcome.options]), sentAt: Timestamp, expiresAt: Timestamp })),
    })
    .nullable(),
  /** The largest picture they can send. */
  uploadBytes: z.number().int().optional(),
});
export type PublicClientPage = z.infer<typeof PublicClientPage>;
/** The browser chooses the ID of a message, so sending it again changes nothing. */
export const ClientMessageInput = z.object({ id: Id, text: ClientWords });
export const ClientAnswerInput = z.object({ text: ClientWords });
