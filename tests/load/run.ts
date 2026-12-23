/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * Measures the built application the way section 11 of the specification asks: 100 people in five busy rooms, five messages
 * a second, pictures beside them, then half of all connections lost at once. `pnpm test:load 15` runs for 15 minutes.
 * Every person here does what a browser tab does: a signal comes in, and it reads the log from where it stood.
 */
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import type { EventPage, Message, MessagePage, SendMessageResult, ServerEvents, ClientEvents, WatchReply } from '@threadbuz/contracts';
import { chromium } from '@playwright/test';
import { hashPassword } from 'better-auth/crypto';
import pg from 'pg';
import sharp from 'sharp';
import { io, type Socket } from 'socket.io-client';

const minutes = Number(process.argv[2] ?? 1);
const [ROOMS, SEATS, RATE] = [5, 20, 5];
const origin = process.env.E2E_BASE_URL!;
const pool = new pg.Pool({ connectionString: process.env.E2E_ADMIN_URL, max: 2 });
const PASSWORD = 'correct horse battery';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const errors = new Map<string, number>();
const failed = (what: string) => void errors.set(what, (errors.get(what) ?? 0) + 1);
const spread = (list: number[]) => {
  const sorted = list.toSorted((a, b) => a - b);
  const at = (p: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? NaN);
  return { count: list.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
};
const [acknowledged, delivered, rendered, uploads, caughtUp] = Array.from({ length: 5 }, (): number[] => []) as [number[], number[], number[], number[], number[]];

class Person {
  cookie = '';
  readonly seen = new Map<string, number>();
  repeated = 0;
  #position = '0';
  #busy: Promise<void> | null = null;
  #again = false;
  readonly email: string;
  readonly id: string;
  readonly place: { workspaceId: string; roomId: string };
  socket!: Socket<ServerEvents, ClientEvents>;
  constructor(id: string, email: string, place: Person['place']) {
    [this.id, this.email, this.place] = [id, email, place];
  }
  async ask<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const raw = Buffer.isBuffer(body);
    const response = await fetch(`${origin}/api/v1${path}`, { method, headers: { cookie: this.cookie, ...(method === 'GET' ? {} : { origin }), ...(body === undefined || raw ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: raw ? new Uint8Array(body) : JSON.stringify(body) }) });
    if (path === '/auth/sign-in') this.cookie = response.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ');
    if (!response.ok) throw new Error(`${method} ${path.replace(/[0-9a-f-]{36}/g, ':id').split('?')[0]} ${response.status}`);
    return (await response.json()) as T;
  }
  get url() {
    return `/workspaces/${this.place.workspaceId}/rooms/${this.place.roomId}`;
  }
  async arrive() {
    await this.ask('POST', '/auth/sign-in', { email: this.email, password: PASSWORD });
    const page = await this.ask<MessagePage>('GET', `${this.url}/messages?limit=50`);
    this.#position = page.headSeq;
    await this.connect();
  }
  async connect() {
    this.socket = io(origin, { transports: ['websocket'], extraHeaders: { cookie: this.cookie, origin }, auth: { as: this.id }, reconnection: false, forceNew: true });
    this.socket.on('room.changed', () => void this.follow());
    await new Promise<void>((resolve, reject) => {
      this.socket.once('connect', resolve);
      this.socket.once('connect_error', reject);
    });
    const reply = await new Promise<WatchReply>((resolve) => this.socket.emit('watch', { workspaceId: this.place.workspaceId }, resolve));
    if (!reply.ok) throw new Error('watch refused');
  }
  follow(): Promise<void> {
    this.#again = true;
    return (this.#busy ??= this.#read().finally(() => (this.#busy = null)));
  }
  async #read() {
    try {
      while (this.#again) {
        this.#again = false;
        const page = await this.ask<EventPage>('GET', `${this.url}/events?after=${this.#position}`);
        if (page.resyncRequired) throw new Error('resync');
        this.#position = page.events.at(-1)?.seq ?? page.headSeq;
        if (BigInt(this.#position) < BigInt(page.headSeq)) this.#again = true;
        for (const message of page.messages) this.#saw(message);
      }
    } catch (error) {
      failed((error as Error).message);
    }
  }
  #saw(message: Message) {
    if (this.seen.has(message.id)) return;
    this.seen.set(message.id, Date.now());
    const sent = Number(message.body.split(' ')[0]);
    if (this.socket.connected && !reconnecting) delivered.push(Date.now() - sent);
  }
}
let reconnecting = false;

const hash = await hashPassword(PASSWORD);
const people: Person[] = [];
for (let room = 0; room < ROOMS; room++) {
  let place: Person['place'] | undefined;
  for (let seat = 0; seat < SEATS; seat++) {
    const [id, email] = [randomUUID(), `load.${room}.${seat}@load.example`];
    await pool.query(`INSERT INTO auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, `Person ${room}.${seat}`, email]);
    await pool.query(`INSERT INTO auth.account (id, "accountId", "providerId", "userId", password, "updatedAt") VALUES ($1, $2, 'credential', $3, $4, now())`, [randomUUID(), id, id, hash]);
    if (!place) {
      const owner = new Person(id, email, { workspaceId: '', roomId: '' });
      await owner.ask('POST', '/auth/sign-in', { email, password: PASSWORD });
      place = await owner.ask<Person['place']>('POST', '/workspaces', { name: `Load ${room}`, displayName: `Person ${room}.${seat}` });
      await pool.query(`SELECT authz.apply_tier($1, 'agency', 'manual')`, [place.workspaceId]);
      await pool.query(`UPDATE entitlements SET seat_limit = $2 WHERE workspace_id = $1`, [place.workspaceId, SEATS]);
    } else {
      await pool.query(`INSERT INTO memberships (workspace_id, user_id, display_name, role) VALUES ($1, $2, $3, 'member')`, [place.workspaceId, id, `Person ${room}.${seat}`]);
      await pool.query(`INSERT INTO room_members (workspace_id, room_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [place.workspaceId, place.roomId, id]);
    }
    people.push(new Person(id, email, place));
  }
}
for (let at = 0; at < people.length; at += 10) await Promise.all(people.slice(at, at + 10).map((person) => person.arrive()));
console.log(`${people.length} people connected.`);

// One real browser in the first room. The text itself says when it was sent, so the page can tell how long that took.
const browser = await chromium.launch();
const context = await browser.newContext({ baseURL: origin });
await context.addCookies(people[0]!.cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: decodeURIComponent(pair.slice(pair.indexOf('=') + 1)), url: origin })));
const page = await context.newPage();
await page.exposeFunction('drawn', (ms: number) => void rendered.push(ms));
await page.goto(`/w/${people[0]!.place.workspaceId}/c/${people[0]!.place.roomId}`);
await page.getByRole('textbox').first().waitFor();
await page.evaluate(() => {
  const seen = new Set<string>();
  new MutationObserver(() => {
    for (const element of document.querySelectorAll('.timeline .copy')) {
      const text = element.textContent ?? '';
      if (seen.has(text) || !/^\d{13} /.test(text)) continue;
      seen.add(text);
      (window as unknown as { drawn: (ms: number) => void }).drawn(Date.now() - Number(text.slice(0, 13)));
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
});

const pid = process.env.E2E_SERVER_PID!;
const server = { cpu: [] as number[], memory: [] as number[] };
const stat = () => {
  const fields = execFileSync('cat', [`/proc/${pid}/stat`]).toString().split(' ');
  const rss = Number(/VmRSS:\s+(\d+)/.exec(execFileSync('cat', [`/proc/${pid}/status`]).toString())![1]) / 1024;
  return { ticks: Number(fields[13]) + Number(fields[14]), rss };
};
let before = stat();
const watching = setInterval(() => {
  const now = stat();
  server.cpu.push((now.ticks - before.ticks) / 5);
  server.memory.push(now.rss);
  before = now;
}, 5000);

const sentTo = new Map<string, Set<string>>();
let [turn, twice, attempts] = [0, 0, 0];
const write = async () => {
  const person = people[(turn++ * 21) % people.length]!;
  const body = { clientMessageId: randomUUID(), body: `${Date.now()} A message of ordinary length, number ${turn}, for everybody who works in this room today.` };
  const started = performance.now();
  attempts++;
  try {
    const { message } = await person.ask<SendMessageResult>('POST', `${person.url}/messages`, body);
    acknowledged.push(performance.now() - started);
    const room = sentTo.get(person.place.roomId) ?? new Set();
    sentTo.set(person.place.roomId, room.add(message.id));
    // A browser that never saw the answer sends the same message again.
    if (turn % 10 === 0 && (await person.ask<SendMessageResult>('POST', `${person.url}/messages`, body)).message.id !== message.id) twice++;
  } catch (error) {
    failed((error as Error).message);
  }
};
const noise = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#6c43dc', noise: { type: 'gaussian', mean: 128, sigma: 30 } } }).jpeg({ quality: 80 }).toBuffer();
const upload = async () => {
  const person = people[(turn * 7 + 3) % people.length]!;
  const started = performance.now();
  try {
    await person.ask('POST', `${person.url}/files`, noise, { 'content-type': 'image/jpeg', 'x-tb-upload': randomUUID(), 'x-tb-name': 'load.jpg' });
    uploads.push(performance.now() - started);
  } catch (error) {
    failed((error as Error).message);
  }
};
const writing = setInterval(() => void write(), 1000 / RATE);
const uploading = setInterval(() => void upload(), 5000);
await sleep(minutes * 60_000);

// Half of them lose their connection at once, miss five seconds, and come back together.
reconnecting = true;
const half = people.filter((_, index) => index % 2);
for (const person of half) person.socket.disconnect();
await sleep(5000);
const back = performance.now();
await Promise.all(half.map(async (person) => {
  await person.connect();
  await person.follow();
  caughtUp.push(performance.now() - back);
}));
await sleep(5000);
clearInterval(writing);
clearInterval(uploading);
await sleep(3000);
await Promise.all(people.map((person) => person.follow()));
clearInterval(watching);

let [lost, foreign] = [0, 0];
for (const person of people) {
  const expected = sentTo.get(person.place.roomId) ?? new Set();
  for (const id of expected) if (!person.seen.has(id)) lost++;
  for (const id of person.seen.keys()) if (!expected.has(id)) foreign++;
}
const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE body ~ '^[0-9]{13} '`);
const report = {
  minutes, people: people.length, messages: attempts, stored: rows[0]!.n,
  lost, foreign, duplicates: twice + rows[0]!.n - acknowledged.length,
  acknowledgedMs: spread(acknowledged), deliveredMs: spread(delivered), renderedMs: spread(rendered), uploadMs: spread(uploads), uploadBytes: noise.length, caughtUpMs: spread(caughtUp),
  serverCpuPercent: spread(server.cpu), serverMemoryMb: spread(server.memory), errors: Object.fromEntries(errors),
};
console.log(JSON.stringify(report, null, 2));
for (const person of people) person.socket.disconnect();
await browser.close();
await pool.end();
const good = !lost && !foreign && !report.duplicates && !errors.size && report.acknowledgedMs.p95 < 500 && report.renderedMs.p95 < 1000 && report.renderedMs.count > 0;
console.log(good ? 'Within the targets.' : 'Outside the targets.');
process.exit(good ? 0 : 1);
