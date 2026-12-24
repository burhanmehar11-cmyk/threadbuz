import { z } from './zod.ts';
import { Email, Id, Timestamp } from './common.ts';
import { ClientName, Outcome, cleanLine, cleanText } from './reviews.ts';

export const CLIENT_LIMITS = { welcomeChars: 2000, titleChars: 200, bodyChars: 4000, wordsChars: 2000, people: 20 } as const;

/** What can stand on a client's page. Everything there was put there for the client, one thing at a time. */
export const ClientItemKind = z.enum(['news', 'step', 'link', 'question', 'message']);
export type ClientItemKind = z.infer<typeof ClientItemKind>;

const Shown = z.object({
  id: Id,
  kind: ClientItemKind,
  title: z.string(),
  body: z.string(),
  url: z.string().nullable(),
  dueOn: z.iso.date().nullable(),
  done: z.boolean(),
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

export const OpenClientPageInput = z.object({ client: ClientName, roomId: Id });
export const UpdateClientPageInput = z.object({ welcome: cleanText(CLIENT_LIMITS.welcomeChars).optional(), open: z.boolean().optional(), roomId: Id.optional() });
const title = cleanLine(CLIENT_LIMITS.titleChars, 'Write a few words.');
const body = cleanText(CLIENT_LIMITS.bodyChars).default('');
export const ClientWords = cleanText(CLIENT_LIMITS.wordsChars).pipe(z.string().min(1, 'Write something first.'));
export const ClientItemInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('news'), title, body }),
  z.object({ kind: z.literal('step'), title, body, dueOn: z.iso.date().nullable().default(null) }),
  z.object({ kind: z.literal('link'), title, url: z.url({ protocol: /^https$/, error: 'Use an address that begins with https://.' }).max(1000) }),
  z.object({ kind: z.literal('question'), title, body, dueOn: z.iso.date().nullable().default(null) }),
  z.object({ kind: z.literal('message'), body: ClientWords }),
]);
export type ClientItemInput = z.infer<typeof ClientItemInput>;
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
      items: z.array(ClientItem),
      reviews: z.array(z.object({ version: Id, title: z.string(), ordinal: z.number().int(), state: z.enum(['pending', ...Outcome.options]), sentAt: Timestamp, expiresAt: Timestamp })),
    })
    .nullable(),
});
export type PublicClientPage = z.infer<typeof PublicClientPage>;
/** The browser chooses the ID of a message, so sending it again changes nothing. */
export const ClientMessageInput = z.object({ id: Id, text: ClientWords });
export const ClientAnswerInput = z.object({ text: ClientWords });
