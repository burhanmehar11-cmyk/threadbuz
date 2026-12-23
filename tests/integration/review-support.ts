import { randomUUID } from 'node:crypto';
import type { Deliverable, FileRef, PublicReview } from '@threadbuz/contracts';
import { drain } from '@threadbuz/server';
import sharp from 'sharp';
import type { Answer, Browser, TestServer, Workspace } from './support.ts';

export const orange = (width = 600, height = 400): Promise<Buffer> => sharp({ create: { width, height, channels: 3, background: '#ff7a1a' } }).png().toBuffer();
export const mailbox = (name = 'nora'): string => `${name}.${randomUUID().slice(0, 8)}@client.example`;

/** What a colleague fills in to ask a client. */
export const asking = (messageId: string, reviewerEmail: string, extra: object = {}) => ({
  requestId: randomUUID(),
  messageId,
  client: 'Sola Drinks',
  title: 'Sola citrus launch',
  caption: 'A little sunshine in every sip. Sola is almost here.',
  image: null,
  reviewerEmail,
  dueOn: null,
  ...extra,
});

/** Shorthand for what the team does in one workspace. */
export function desk(server: TestServer, workspace: Workspace) {
  const { url } = workspace;
  const latest = (deliverable: Deliverable) => deliverable.versions[0]!;
  const tools = {
    create: (who: Browser, input: object) => who.post<Deliverable>(`${url}/deliverables`, input),
    read: (who: Browser, id: string) => who.get<Deliverable>(`${url}/deliverables/${id}`),
    save: (who: Browser, deliverable: Deliverable, change: object = {}) => {
      const { id, revision, title, caption, reviewerEmail } = latest(deliverable);
      return who.patch<Deliverable>(`${url}/versions/${id}`, { revision, title, caption, reviewerEmail, image: 'keep', ...change });
    },
    send: (who: Browser, deliverable: Deliverable, change: object = {}) => {
      const { id, revision, reviewerEmail } = latest(deliverable);
      return who.post<Deliverable>(`${url}/versions/${id}/send`, { key: randomUUID(), revision, reviewerEmail, ...change });
    },
    next: (who: Browser, id: string) => who.post<Deliverable>(`${url}/deliverables/${id}/versions`),
    withdraw: (who: Browser, version: string) => who.post<Deliverable>(`${url}/versions/${version}/withdraw`),
    resend: (who: Browser, version: string) => who.post<Deliverable>(`${url}/versions/${version}/resend`),
    message: async (who: Browser, roomId: string, body = 'Here is the hero for Friday.', extra: object = {}) => (await workspace.send(who, roomId, body, extra)).body.messageId,
    /** A message with a picture. */
    async pictureMessage(who: Browser, roomId: string, picture?: Buffer, body = 'Internal: the budget is 40k.'): Promise<{ messageId: string; file: FileRef }> {
      const file = (await who.upload(`${url}/rooms/${roomId}/files`, picture ?? (await orange()), { name: 'INTERNAL hero v7 final.png' })).body;
      return { messageId: await tools.message(who, roomId, body, { fileIds: [file.id] }), file };
    },
    /** From a new message to a client who has the link. */
    async ask(who: Browser, roomId: string, extra: { reviewerEmail?: string } & Record<string, unknown> = {}): Promise<{ deliverable: Deliverable; client: Client }> {
      const email = extra.reviewerEmail ?? mailbox();
      const made = await tools.create(who, asking((extra.messageId as string | undefined) ?? (await tools.message(who, roomId)), email, extra));
      if (made.status !== 201) throw new Error(JSON.stringify(made.body));
      return tools.deliver(who, made.body);
    },
    /** Sends a draft and hands its link to the client. */
    async deliver(who: Browser, draft: Deliverable): Promise<{ deliverable: Deliverable; client: Client }> {
      const sent = await tools.send(who, draft);
      if (sent.status !== 200) throw new Error(JSON.stringify(sent.body));
      return { deliverable: sent.body, client: await clientOf(server, latest(draft).reviewerEmail) };
    },
  };
  return tools;
}

/** The newest link in a mailbox. */
export async function linkIn(server: TestServer, email: string, subject = /your decision/): Promise<string> {
  const { mail } = await server.mailTo(email, subject);
  const locator = /\/review\/([A-Za-z0-9_-]{43})\b/.exec(mail.text)?.[1];
  if (!locator) throw new Error('This message has no link to a review.');
  return locator;
}
export const clientOf = async (server: TestServer, email: string): Promise<Client> => new Client(server, await linkIn(server, email), email);

/** A client: a mailbox and a browser, and no account anywhere. */
export class Client {
  readonly server: TestServer;
  readonly locator: string;
  readonly email: string;
  readonly url: string;
  browser: Browser;
  constructor(server: TestServer, locator: string, email: string) {
    this.server = server;
    this.locator = locator;
    this.email = email;
    this.url = `/api/review/${locator}`;
    this.browser = server.browser();
  }
  #letters = (subject: RegExp) => this.server.sent.filter((mail) => mail.to === this.email && subject.test(mail.subject));
  ask = () => this.browser.post(`${this.url}/code`);
  enter = (code: string) => this.browser.post<PublicReview>(`${this.url}/verify`, { code });
  read = () => this.browser.get<PublicReview>(this.url);
  picture = () => this.browser.get(`${this.url}/asset`);
  decide = (review: PublicReview, outcome: 'approved' | 'changes_requested', feedback = '', key: string = randomUUID()): Promise<Answer<PublicReview>> =>
    this.browser.post<PublicReview>(`${this.url}/decision`, { key, version: review.review!.version, outcome, feedback });
  /** Asks for a code and waits for it, or for the letter that says there is none any more. */
  async letter(subject = /^Your code/): Promise<string> {
    const before = this.#letters(subject).length;
    const asked = await this.ask();
    if (asked.status !== 200) throw new Error(JSON.stringify(asked.body));
    for (const deadline = Date.now() + 5000; ; await new Promise((resolve) => setTimeout(resolve, 15))) {
      await drain(this.server.worker);
      const found = this.#letters(subject);
      if (found.length > before) return found.at(-1)!.text;
      if (Date.now() > deadline) throw new Error('No code arrived.');
    }
  }
  code = async (): Promise<string> => /^(\d{3} \d{3})$/m.exec(await this.letter())![1]!;
  /** Does what somebody does who can read that mailbox. */
  async open(): Promise<PublicReview> {
    const answer = await this.enter(await this.code());
    if (answer.status !== 200) throw new Error(JSON.stringify(answer.body));
    return answer.body;
  }
}

/** Lets time pass for one version: the record itself can't be changed, so its guard is lifted for a moment. */
export async function runOut(server: TestServer, version: string, by = '1 second'): Promise<void> {
  const client = await server.db.pool('migrator', 1).connect();
  try {
    await client.query('BEGIN');
    await client.query('ALTER TABLE review_versions DISABLE TRIGGER guard_review_version');
    await client.query(`UPDATE review_versions SET expires_at = now() - $2::interval WHERE id = $1`, [version, by]);
    await client.query('ALTER TABLE review_versions ENABLE TRIGGER guard_review_version');
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}
/** As if an hour had passed for everything that is counted. */
export const forgetCounters = (server: TestServer) => server.db.pool('migrator', 1).query('DELETE FROM rate_counters');
