import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createPool } from '@threadbuz/db';

export const ORIGIN = process.env.E2E_BASE_URL!;
/** Of every account the sample data and these tests create. */
export const PASSWORD = 'northstar-demo';
const db = createPool(process.env.E2E_ADMIN_URL!, { max: 2, applicationName: 'threadbuz-e2e' });
export const query = async <T extends object>(text: string, values: unknown[] = []): Promise<T[]> => (await db.query(text, values)).rows as T[];

export interface Person {
  id: string;
  name: string;
  email: string;
}
/** A confirmed account that belongs to nobody's workspace yet. */
export async function person(name: string): Promise<Person> {
  const id = randomUUID();
  const email = `${name.toLowerCase().replace(/\W+/g, '.')}.${id.slice(0, 8)}@example.com`;
  await query(`INSERT INTO auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, name, email]);
  await query(
    `INSERT INTO auth.account (id, "accountId", "providerId", "userId", password, "updatedAt")
     SELECT $1, $2::text, 'credential', $2::uuid, a.password, now() FROM auth.account a JOIN auth."user" u ON u.id = a."userId" WHERE u.email = 'burhan@northstar.example'`,
    [randomUUID(), id],
  );
  return { id, name, email };
}

/** One browser of one person. Requests share its cookies. */
export class Seat {
  readonly who: Person;
  readonly context: BrowserContext;
  readonly page: Page;
  constructor(who: Person, context: BrowserContext, page: Page) {
    this.who = who;
    this.context = context;
    this.page = page;
  }
  async api<T = unknown>(method: string, path: string, data?: unknown): Promise<{ status: number; body: T }> {
    const response = await this.context.request.fetch(`${ORIGIN}/api/v1${path}`, { method, headers: { origin: ORIGIN }, ...(data === undefined ? {} : { data }) });
    return { status: response.status(), body: (await response.json().catch(() => null)) as T };
  }
  async must<T = unknown>(method: string, path: string, data?: unknown): Promise<T> {
    const { status, body } = await this.api<T>(method, path, data);
    expect(status, `${method} ${path} ${JSON.stringify(body)}`).toBeLessThan(300);
    return body;
  }
  /** The message box of the open conversation. */
  get composer() {
    return this.page.getByRole('textbox', { name: /^Message / });
  }
  get timeline() {
    return this.page.locator('.timeline').first();
  }
  async say(text: string): Promise<void> {
    await this.composer.fill(text);
    await this.composer.press('Enter');
  }
  /** Signs in through the page, as a person does. */
  async signIn(): Promise<void> {
    await this.page.goto('/signin');
    await this.page.getByLabel('Email').fill(this.who.email);
    await this.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await this.page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(this.page).not.toHaveURL(/\/(?:signin|open)$/);
  }
  async signOut(): Promise<void> {
    await this.page.getByRole('button', { name: /Profile and status$/ }).click();
    await this.page.getByRole('menuitem', { name: 'Sign out' }).click();
    await this.page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
    await expect(this.page).toHaveURL('/signin');
  }
}
export async function sit(browser: Browser, who: Person | string, options: { signedIn?: boolean } = {}): Promise<Seat> {
  const someone = typeof who === 'string' ? await person(who) : who;
  const context = await browser.newContext({ baseURL: ORIGIN, locale: 'en-US' });
  const seat = new Seat(someone, context, await context.newPage());
  if (options.signedIn ?? true) await seat.must('POST', '/auth/sign-in', { email: someone.email, password: PASSWORD });
  return seat;
}

export interface Studio {
  id: string;
  generalId: string;
  at: (path?: string) => string;
}
/** A workspace on a plan with room for the people a test needs. */
export async function studio(owner: Seat, name = 'Studio'): Promise<Studio> {
  const made = await owner.must<{ workspaceId: string; roomId: string }>('POST', '/workspaces', { name, displayName: owner.who.name });
  await query(`SELECT authz.apply_tier($1, 'agency', 'manual')`, [made.workspaceId]);
  return { id: made.workspaceId, generalId: made.roomId, at: (path = '') => `/w/${made.workspaceId}${path}` };
}
/** Adds a person the way the database does it once an invitation is accepted. The invitation itself has its own tests. */
export async function admit(owner: Seat, place: Studio, ...seats: Seat[]): Promise<void> {
  for (const seat of seats) {
    const { results } = await owner.must<{ results: { email: string; link?: string }[] }>('POST', `/workspaces/${place.id}/invites`, { emails: [seat.who.email], role: 'member' });
    expect(results).toHaveLength(1);
    await seat.must('POST', '/invites/accept', { token: await mailed(seat.who.email, /invited you/), displayName: seat.who.name });
  }
}

const MAILPIT = 'http://127.0.0.1:8025/api/v1';
interface Mail {
  ID: string;
  Subject: string;
  Text: string;
}
/** Waits for a message in the local mail catcher. */
export async function mailTo(email: string, subject: RegExp): Promise<Mail> {
  let found: Mail | undefined;
  await expect(async () => {
    const { messages } = (await (await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json()) as { messages: Mail[] };
    const hit = messages.find((message) => subject.test(message.Subject));
    expect(hit, `a message to ${email}`).toBeTruthy();
    found = (await (await fetch(`${MAILPIT}/message/${hit!.ID}`)).json()) as Mail;
  }).toPass({ timeout: 10_000, intervals: [50, 100, 200] });
  return found!;
}
/** A mailbox somebody outside looks into. Every message is read once, so asking again waits for the next one. */
export class Mailbox {
  readonly email: string;
  /** All that has arrived, as text and as the formatted page. */
  readonly received: string[] = [];
  readonly #read = new Set<string>();
  constructor(name: string) {
    this.email = `${name}.${randomUUID().slice(0, 8)}@sola.example`;
  }
  async next(subject: RegExp): Promise<string> {
    let text = '';
    await expect(async () => {
      const { messages } = (await (await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:"${this.email}"`)}`)).json()) as { messages: Mail[] };
      const hit = messages.find((message) => subject.test(message.Subject) && !this.#read.has(message.ID));
      expect(hit, `a new message to ${this.email}`).toBeTruthy();
      const mail = (await (await fetch(`${MAILPIT}/message/${hit!.ID}`)).json()) as Mail & { HTML: string };
      this.#read.add(mail.ID);
      this.received.push(mail.Subject, mail.Text, mail.HTML);
      text = mail.Text;
    }).toPass({ timeout: 10_000, intervals: [50, 100, 200] });
    return text;
  }
  /** Where the newest request for a decision leads. */
  readonly link = async (): Promise<string> => /\/review\/[A-Za-z0-9_-]{43}/.exec(await this.next(/your decision/))![0];
  readonly code = async (): Promise<string> => /^\d{3} \d{3}$/m.exec(await this.next(/^Your code/))![0];
}

/** The link inside, which is what a person would open. */
export async function linkIn(email: string, subject: RegExp): Promise<string> {
  const { Text } = await mailTo(email, subject);
  return /http:\/\/\S+#\S+/.exec(Text)![0];
}
export const mailed = async (email: string, subject: RegExp): Promise<string> => (await linkIn(email, subject)).split('#')[1]!;

export interface GoogleAccount {
  email: string;
  name: string;
  /** Whether Google has seen that this address belongs to them. */
  confirmed?: boolean;
}
/** Google's page on which this browser's owner chooses an account, or turns back. */
export async function google(context: BrowserContext, ...accounts: GoogleAccount[]): Promise<void> {
  await context.route('https://accounts.google.com/**', (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const back = (answer: Record<string, string>) => `${asked.get('redirect_uri')}?${new URLSearchParams({ ...answer, state: asked.get('state')! })}`.replaceAll('&', '&amp;');
    const choices = accounts.map((account) => `<p><a href="${back({ code: Buffer.from(JSON.stringify(account)).toString('base64url') })}">${account.email}</a></p>`);
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Google</title><h1>Choose an account</h1>${choices.join('')}<p><a href="${back({ error: 'access_denied' })}">Cancel</a></p>` });
  });
}

/** Nothing sticks out sideways, and assistive technology finds nothing to stumble over. */
export async function fits(page: Page, where: string): Promise<void> {
  const problems = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    // Tabs move sideways in their own row when a system's letters are too wide for all of them.
    const wide = [...document.querySelectorAll('body *')].filter((node) => node.getBoundingClientRect().right > width + 1 && !node.closest('.sr-only, [role="tablist"]')).map((node) => `${node.tagName}.${node.className} is too wide`);
    return document.documentElement.scrollWidth > width ? [...wide, 'the page scrolls sideways'] : wide;
  });
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect([...problems, ...violations.map((item) => `${item.id}: ${item.nodes.map((node) => node.target.join(' ')).join(', ')}`)], where).toEqual([]);
}
