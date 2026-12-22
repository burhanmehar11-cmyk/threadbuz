import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import type { Bootstrap, ClientEvents, Me, PresenceSnapshot, RoomHint, ServerEvents, TypingHint, WatchReply, WorkspaceHint } from '@threadbuz/contracts';
import { buildApp, createSealer, drain, loadConfig, type Config, type MailTransport, type OutgoingMail, type RunDeps } from '@threadbuz/server';
import { createTestDatabase, type OpenDatabase } from '@threadbuz/testkit';
import { io, type Socket } from 'socket.io-client';

export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'correct horse battery';
let hashed: Promise<string> | undefined;

type App = Awaited<ReturnType<typeof buildApp>>;
export interface Answer<T = unknown> {
  status: number;
  body: T;
  headers: Record<string, string | string[] | number | undefined>;
  code: string | undefined;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** Carries a request to a server and brings back its answer. */
export type Carry = (request: { method: Method; url: string; headers: Record<string, string>; remoteAddress: string; payload?: object }) => Promise<{
  statusCode: number;
  headers: Record<string, string | string[] | number | undefined>;
  body: string;
}>;

/** A signed-in or signed-out person with their own cookies. */
export class Browser {
  readonly cookies = new Map<string, string>();
  readonly #carry: Carry;
  readonly #origin: string;
  ip = `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  userId = '';
  email = '';
  constructor(carry: Carry, origin = ORIGIN) {
    this.#carry = carry;
    this.#origin = origin;
  }
  /** The same person in the same browser, answered by another server. */
  at(carry: Carry): Browser {
    const same = new Browser(carry, this.#origin);
    for (const [name, value] of this.cookies) same.cookies.set(name, value);
    return Object.assign(same, { userId: this.userId, email: this.email });
  }
  get cookie(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  async request<T = unknown>(method: Method, url: string, body?: unknown, headers: Record<string, string | undefined> = {}): Promise<Answer<T>> {
    const sent: Record<string, string> = { ...(method === 'GET' ? {} : { origin: this.#origin }), ...(this.cookies.size ? { cookie: this.cookie } : {}), 'user-agent': 'integration-test' };
    for (const [key, value] of Object.entries(headers)) if (value === undefined) delete sent[key];
    else sent[key] = value;
    const response = await this.#carry({ method, url, headers: sent, remoteAddress: this.ip, ...(body === undefined ? {} : { payload: body as object }) });
    for (const line of [response.headers['set-cookie'] ?? []].flat().map(String)) {
      const [pair, ...attributes] = line.split(';');
      const at = pair!.indexOf('=');
      const [name, value] = [pair!.slice(0, at), pair!.slice(at + 1)];
      if (!value || attributes.some((item) => /^\s*max-age=0$/i.test(item))) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const json: unknown = String(response.headers['content-type'] ?? '').includes('json') ? JSON.parse(response.body) : response.body;
    return { status: response.statusCode, body: json as T, headers: response.headers, code: (json as { error?: { code?: string } } | null)?.error?.code };
  }
  get = <T = unknown>(url: string) => this.request<T>('GET', url);
  post = <T = unknown>(url: string, body: unknown = {}) => this.request<T>('POST', url, body);
  put = <T = unknown>(url: string, body: unknown = {}) => this.request<T>('PUT', url, body);
  patch = <T = unknown>(url: string, body: unknown = {}) => this.request<T>('PATCH', url, body);
  del = <T = unknown>(url: string) => this.request<T>('DELETE', url);

  async signIn(email = this.email, password = PASSWORD): Promise<this> {
    const answer = await this.post('/api/v1/auth/sign-in', { email, password });
    if (answer.status !== 200) throw new Error(`Sign-in failed: ${JSON.stringify(answer.body)}`);
    const me = await this.get<Me>('/api/v1/me');
    this.userId = me.body.user.id;
    this.email = email;
    return this;
  }
}

export interface TestServer {
  app: App;
  carry: Carry;
  db: OpenDatabase;
  config: Config;
  sent: OutgoingMail[];
  worker: RunDeps;
  browser: () => Browser;
  /** A confirmed account created directly in the database, signed in through the real endpoint. */
  person: (name: string, email?: string) => Promise<Browser>;
  /** The one-time value in the newest message to this address, after the queue has run. */
  mailTo: (email: string, subject?: RegExp) => Promise<{ mail: OutgoingMail; token: string }>;
  flush: () => Promise<void>;
  listen: () => Promise<string>;
  close: () => Promise<void>;
}

/** Runs on a fresh database, or on a given one that stays when the server closes. */
export async function startServer(env: Record<string, string> = {}, own?: OpenDatabase): Promise<TestServer> {
  const db = own ?? (await createTestDatabase());
  const config = loadConfig({
    ...process.env,
    GOOGLE_CLIENT_ID: '',
    GOOGLE_CLIENT_SECRET: '',
    ...db.env,
    APP_ENV: 'test',
    APP_ORIGIN: ORIGIN,
    TRUST_PROXY: '',
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    ALLOW_PUBLIC_SIGNUP: 'true',
    AUTH_ATTEMPTS_PER_MINUTE: '1000',
    MESSAGE_BURST: '1000',
    ...env,
  });
  const app = await buildApp({ config, pool: db.pool('app', 10) });
  await app.ready();
  const sent: OutgoingMail[] = [];
  const mail: MailTransport = { send: async (message) => (sent.push(message), `ref-${message.id}`), close: () => undefined };
  const quiet = { info: () => undefined, warn: () => undefined };
  const worker: RunDeps = { config, pool: db.pool('worker'), mail, sealer: createSealer(config.OUTBOX_SECRET), log: quiet };
  const carry: Carry = (request) => app.inject(request);
  const server: TestServer = {
    app,
    carry,
    db,
    config,
    sent,
    worker,
    browser: () => new Browser(carry),
    async person(name, email = `${name.toLowerCase().replace(/\W+/g, '.')}@example.com`) {
      hashed ??= hashPassword(PASSWORD);
      const id = randomUUID();
      const owner = db.pool('migrator', 2);
      await owner.query(`INSERT INTO auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, name, email]);
      await owner.query(`INSERT INTO auth.account (id, "accountId", "providerId", "userId", password, "updatedAt") VALUES ($1, $2, 'credential', $3, $4, now())`, [randomUUID(), id, id, await hashed]);
      return new Browser(carry).signIn(email);
    },
    async flush() {
      // Mail is queued after the answer was sent, so give that a moment.
      await new Promise((resolve) => setTimeout(resolve, 40));
      await drain(worker);
    },
    async mailTo(email, subject = /./) {
      const deadline = Date.now() + 4000;
      for (;;) {
        await drain(worker);
        const found = sent.filter((message) => message.to === email && subject.test(message.subject)).at(-1);
        if (found) return { mail: found, token: /#(\S+)/.exec(found.text)?.[1] ?? '' };
        if (Date.now() > deadline) throw new Error(`No message to ${email} arrived.`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    listen: () => app.listen({ port: 0, host: '127.0.0.1' }),
    async close() {
      await app.close();
      if (!own) await db.destroy();
    },
  };
  return server;
}

/** One browser tab's socket, remembering everything it was sent. */
export class Tab {
  readonly socket: Socket<ServerEvents, ClientEvents>;
  readonly rooms: RoomHint[] = [];
  readonly changes: WorkspaceHint[] = [];
  readonly typing: TypingHint[] = [];
  readonly revoked: string[] = [];
  presence: PresenceSnapshot | null = null;
  ended = false;
  constructor(url: string, headers: Record<string, string>) {
    this.socket = io(url, { transports: ['websocket'], extraHeaders: headers, reconnection: false, forceNew: true });
    this.socket.on('room.changed', (hint) => this.rooms.push(hint));
    this.socket.on('workspace.changed', (hint) => this.changes.push(hint));
    this.socket.on('typing', (hint) => this.typing.push(hint));
    this.socket.on('presence', (snapshot) => (this.presence = snapshot));
    this.socket.on('access.revoked', (hint) => this.revoked.push(hint.workspaceId));
    this.socket.on('session.ended', () => (this.ended = true));
  }
  connected = () =>
    new Promise<void>((resolve, reject) => {
      this.socket.once('connect', resolve);
      this.socket.once('connect_error', reject);
    });
  watch = (workspaceId: string) => new Promise<WatchReply>((resolve) => this.socket.emit('watch', { workspaceId }, resolve));
}
export const until = async (check: () => boolean, what: string, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Waited too long for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

export interface Workspace {
  id: string;
  url: string;
  owner: Browser;
  generalId: string;
  /** Adds a person through a real invitation. */
  add: (name: string, role?: 'admin' | 'member') => Promise<Browser>;
  bootstrap: (who: Browser) => Promise<Bootstrap>;
  createRoom: (who: Browser, name: string, kind?: 'public' | 'private', memberIds?: string[]) => Promise<string>;
  send: (who: Browser, roomId: string, body: string, extra?: object) => Promise<Answer<{ messageId: string; seq: string; duplicate: boolean }>>;
}

/** A workspace with an owner, on a plan with room for the people a test needs. */
export async function createWorkspace(server: TestServer, name = 'Studio', tier: 'trial' | 'studio' | 'agency' = 'agency'): Promise<Workspace> {
  const key = randomUUID().slice(0, 8);
  const owner = await server.person(`Owner ${key}`);
  const made = await owner.post<{ workspaceId: string; roomId: string }>('/api/v1/workspaces', { name, displayName: 'Owner' });
  if (made.status !== 201) throw new Error(JSON.stringify(made.body));
  const id = made.body.workspaceId;
  const url = `/api/v1/workspaces/${id}`;
  await server.db.pool('migrator', 1).query(`SELECT authz.apply_tier($1, $2, 'manual')`, [id, tier]);
  const must = <T>(answer: Answer<T>): T => {
    if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`);
    return answer.body;
  };
  return {
    id,
    url,
    owner,
    generalId: made.body.roomId,
    async add(personName, role = 'member') {
      const email = `${personName.toLowerCase().replace(/\W+/g, '.')}.${key}@example.com`;
      const person = await server.person(personName, email);
      must(await owner.post(`${url}/invites`, { emails: [email], role }));
      const { token } = await server.mailTo(email, /invited you/);
      must(await person.post('/api/v1/invites/accept', { token, displayName: personName }));
      return person;
    },
    bootstrap: async (who) => must(await who.get<Bootstrap>(`${url}/bootstrap`)),
    createRoom: async (who, roomName, kind = 'public', memberIds = []) => must(await who.post<{ roomId: string }>(`${url}/rooms`, { kind, name: roomName, memberIds })).roomId,
    send: (who, roomId, body, extra = {}) => who.post(`${url}/rooms/${roomId}/messages`, { clientMessageId: randomUUID(), body, ...extra }),
  };
}
