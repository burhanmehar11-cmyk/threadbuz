/**
 * Sample workspace for development. People and copy are fictional and come from the supplied
 * prototype. Refuses any database that is not a local development or test database.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { hashPassword } from 'better-auth/crypto';
import { createPool, sql, uuidv7, withTenant, withUser, type Db } from '@threadbuz/db';
import { loadConfig } from './config.ts';
import { cleanPicture } from './files/pictures.ts';
import { createStore } from './files/store.ts';
import type { Actor } from './http/route.ts';
import { attachFiles, finishFile, reserveFile } from './services/files.ts';
import { saveMessage, setPin, setReaction } from './services/marks.ts';

export const SEED_PASSWORD = 'northstar-demo';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'postgres']);

export class SeedRefused extends Error {}

type Person = { key: string; name: string; email: string; title: string; role: 'owner' | 'admin' | 'member' };
const NORTHSTAR: Person[] = [
  { key: 'burhan', name: 'Burhan Javed', email: 'burhan@northstar.example', title: 'Owner', role: 'owner' },
  { key: 'ayaan', name: 'Ayaan Malik', email: 'ayaan@northstar.example', title: 'Account lead', role: 'admin' },
  { key: 'maya', name: 'Maya Chen', email: 'maya@northstar.example', title: 'Designer', role: 'member' },
  { key: 'zoe', name: 'Zoe Williams', email: 'zoe@northstar.example', title: 'Producer', role: 'member' },
  { key: 'leo', name: 'Leo Park', email: 'leo@northstar.example', title: 'Copywriter', role: 'member' },
];
/** A second workspace, so switching and tenant separation can be tried by hand. */
const HARBOR: Person = { key: 'nora', name: 'Nora Ellis', email: 'nora@harbor.example', title: 'Founder', role: 'owner' };

interface Post {
  room: string;
  from: string;
  body: string;
  minute: number;
  /** Index of the post this one replies to. */
  replyTo?: number;
  /** Whoever the text names with an @. */
  names?: string;
  /** One of the example pictures that came with the prototype. */
  picture?: { file: string; name: string };
  reactions?: Record<string, readonly string[]>;
  /** Who pinned it, and who saved it for later. */
  pinned?: string;
  saved?: string;
}
const POSTS: Post[] = [
  { room: 'announcements', from: 'zoe', body: 'The studio review has moved to Friday at 2 PM.', minute: 1 },
  { room: 'general', from: 'ayaan', body: 'Morning! What’s everyone working on today?', minute: 2 },
  { room: 'marketing', from: 'ayaan', body: 'Let’s lead with the citrus launch.', minute: 3 },
  { room: 'design', from: 'maya', body: 'The brand guide is ready for a final look.', minute: 4 },
  { room: 'client-updates', from: 'burhan', body: 'Keeping internal account notes here.', minute: 5 },
  { room: 'design', from: 'zoe', body: 'I’ll check the type on mobile.', minute: 6 },
  { room: 'random', from: 'leo', body: 'What’s on your studio playlist? 🎧', minute: 7 },
  { room: '@zoe', from: 'zoe', body: 'Let’s review the creative after lunch.', minute: 8 },
  { room: '@leo', from: 'leo', body: 'I have two more options for the headline.', minute: 10 },
  { room: '@maya', from: 'maya', body: 'Can you take a look at the new launch creative?', minute: 11, saved: 'burhan' },
  { room: '@ayaan', from: 'ayaan', body: 'The client likes the Friday launch date.', minute: 12 },
  { room: 'sola-launch', from: 'zoe', body: 'Good morning, team! ☀️ Can we get the final Sola assets ready for Friday?', minute: 13, reactions: { '🙌': ['ayaan', 'maya', 'leo'] }, pinned: 'zoe' },
  { room: 'sola-launch', from: 'maya', body: 'Here’s the updated hero for the launch. I went a little bolder with the orange.', minute: 18, picture: { file: 'sola.png', name: 'Sola — Launch hero.png' }, reactions: { '🔥': ['ayaan', 'zoe', 'leo', 'burhan'], '🧡': ['zoe', 'leo'] } },
  { room: 'sola-launch', from: 'ayaan', body: 'Love the citrus slices. Can we use this for the landing page too?', minute: 21, replyTo: 12 },
  { room: 'sola-launch', from: 'maya', body: 'Definitely. I’ll export a wider crop for the site.', minute: 23, replyTo: 12 },
  { room: 'sola-launch', from: 'leo', body: 'That color really pops. I’d keep the copy short: **A little sunshine in every sip.**', minute: 27, reactions: { '👍': ['maya', 'zoe'] } },
  { room: 'sola-launch', from: 'ayaan', body: '@Burhan Javed can you review the creative before we send it to the client?', minute: 35, names: 'burhan' },
  { room: 'marketing', from: 'burhan', body: 'Are the launch posts ready for Friday morning?', minute: 28, reactions: { '👀': ['maya'] } },
  { room: 'marketing', from: 'leo', body: 'Two are. The third one waits for the final headline.', minute: 31, replyTo: 17 },
  { room: 'marketing', from: 'ayaan', body: 'You’ll have it by noon.', minute: 33, replyTo: 17 },
];
const UNREAD_FOR_OWNER = new Set(['announcements', 'design']);

async function assertDevelopment(env: NodeJS.ProcessEnv, db: { query: (text: string) => Promise<{ rows: { env: string | null }[] }> }) {
  if (env.APP_ENV !== 'development' && env.APP_ENV !== 'test') throw new SeedRefused('Sample data is only for development. APP_ENV is not development.');
  const { rows } = await db.query(`SELECT current_setting('threadbuz.environment', true) AS env`);
  if (rows[0]?.env !== 'development' && rows[0]?.env !== 'test') throw new SeedRefused('This database is not marked as a development database. Nothing was written.');
}

export async function seed(env: NodeJS.ProcessEnv, log: (line: string) => void): Promise<void> {
  const need = (key: string) => {
    const value = env[key];
    if (!value) throw new SeedRefused(`${key} is not set. Run pnpm setup:local first.`);
    if (!LOCAL_HOSTS.has(new URL(value).hostname)) throw new SeedRefused(`${key} does not point at this machine. Nothing was written.`);
    return value;
  };
  const app = createPool(need('DATABASE_URL'), { max: 4, applicationName: 'threadbuz-seed' });
  const owner = createPool(need('MIGRATION_DATABASE_URL'), { max: 1, applicationName: 'threadbuz-seed' });
  try {
    await assertDevelopment(env, app);
    const existing = await owner.query(`SELECT 1 FROM workspaces WHERE slug = 'northstar-studio'`);
    if (existing.rowCount) {
      log('Sample workspace is already there. Nothing changed.');
      return;
    }

    const password = await hashPassword(SEED_PASSWORD);
    const ids = new Map<string, string>();
    for (const person of [...NORTHSTAR, HARBOR]) {
      const id = randomUUID();
      ids.set(person.key, id);
      await app.query(`INSERT INTO auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, person.name, person.email]);
      await app.query(
        `INSERT INTO auth.account (id, "accountId", "providerId", "userId", password, "updatedAt") VALUES ($1, $2, 'credential', $3, $4, now())`,
        [randomUUID(), id, id, password],
      );
    }
    const id = (key: string) => ids.get(key)!;

    const workspaceId = uuidv7();
    const rooms = new Map<string, string>([['general', uuidv7()]]);
    await withUser(app, id('burhan'), (db) =>
      db.exec(sql`SELECT authz.create_workspace(${workspaceId}, 'Northstar Studio', 'northstar-studio', 'UTC', 'Burhan Javed', ${rooms.get('general')}, 'general', NULL, true)`),
    );
    await owner.query(`SELECT authz.apply_tier($1, 'studio', 'manual')`, [workspaceId]);
    for (const person of NORTHSTAR) {
      await owner.query(
        `INSERT INTO memberships (workspace_id, user_id, role, display_name, title, can_share) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET title = excluded.title`,
        [workspaceId, id(person.key), person.role, person.name, person.title, person.role !== 'member'],
      );
      await owner.query(`INSERT INTO room_members (workspace_id, room_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [workspaceId, rooms.get('general'), id(person.key)]);
    }

    const as = <T>(key: string, fn: (db: Db) => Promise<T>) => withTenant(app, { workspaceId, userId: id(key) }, fn);
    const everyone = NORTHSTAR.map((person) => id(person.key));
    for (const name of ['announcements', 'sola-launch', 'design', 'marketing', 'client-updates', 'random']) {
      const roomId = uuidv7();
      rooms.set(name, roomId);
      const isPrivate = name === 'client-updates';
      await as('burhan', (db) =>
        db.exec(sql`SELECT authz.create_room(${roomId}, ${isPrivate ? 'private' : 'public'}, ${name}, ${name === 'sola-launch' ? 'Sola citrus soda. Launch is Friday.' : ''}, ${isPrivate ? [id('ayaan')] : everyone})`),
      );
    }
    for (const key of ['leo', 'zoe', 'ayaan', 'maya']) {
      const row = await as('burhan', (db) => db.one<{ id: string }>(sql`SELECT authz.open_dm(${uuidv7()}, ${id(key)}) AS id`));
      rooms.set(`@${key}`, row.id);
    }

    const store = createStore(loadConfig(env), app);
    const actor = (key: string): Actor => ({ workspaceId, userId: id(key), role: 'member', requestId: 'seed' });
    /** Goes the way of every upload, so the sample has a preview and counts as used space. */
    const addPicture = async (key: string, roomId: string, messageId: string, { file, name }: NonNullable<Post['picture']>) => {
      const source = await readFile(new URL(`../../../prototype/${file}`, import.meta.url));
      const picture = await cleanPicture(source);
      const reserved = await as(key, (db) => reserveFile(db, actor(key), roomId, { id: randomUUID(), name, bytes: source.length }, null));
      if (!('slot' in reserved)) throw new Error('This upload is new');
      const { slot } = reserved;
      await store.put(slot.objectKey, picture.body);
      if (picture.preview) await store.put(slot.previewKey, picture.preview);
      await as(key, async (db) => {
        await finishFile(db, slot, name, source, picture, null);
        await attachFiles(db, actor(key), roomId, messageId, [slot.id]);
      });
    };

    const base = Date.now() - 40 * 60_000;
    const posted: string[] = [];
    for (const post of POSTS) {
      const roomId = rooms.get(post.room)!;
      const messageId = uuidv7();
      const at = new Date(base + post.minute * 60_000);
      const rootId = post.replyTo === undefined ? null : posted[post.replyTo]!;
      await as(post.from, async (db) => {
        const { seq } = await db.one<{ seq: string }>(sql`SELECT authz.append_event(${workspaceId}, ${roomId}, 'message.created', ${messageId}, ${id(post.from)}) AS seq`);
        await db.exec(sql`
          INSERT INTO messages (id, workspace_id, room_id, sender_id, client_message_id, request_digest, root_id, body, created_seq, updated_seq, created_at)
          VALUES (${messageId}, ${workspaceId}, ${roomId}, ${id(post.from)}, ${randomUUID()}, ${createHash('sha256').update(post.body).digest()}, ${rootId}, ${post.body}, ${seq}, ${seq}, ${at})`);
        if (rootId) await db.exec(sql`UPDATE messages SET reply_count = reply_count + 1, last_reply_at = ${at}, updated_seq = ${seq} WHERE id = ${rootId}`);
        const named = NORTHSTAR.filter((person) => person.key === post.names);
        await db.exec(sql`SELECT authz.tell_people(${messageId}, ${named.map((person) => id(person.key))}::uuid[], ${named.map((person) => person.name)}::text[], false)`);
      });
      if (post.picture) await addPicture(post.from, roomId, messageId, post.picture);
      for (const [emoji, people] of Object.entries(post.reactions ?? {})) for (const key of people) await as(key, (db) => setReaction(db, actor(key), messageId, emoji, true));
      const { pinned, saved } = post;
      if (pinned) await as(pinned, (db) => setPin(db, actor(pinned), messageId, true));
      if (saved) await as(saved, (db) => saveMessage(db, actor(saved), messageId, 'open'));
      posted.push(messageId);
    }
    for (const person of NORTHSTAR) {
      await owner.query(
        `UPDATE room_members rm SET last_read_seq = r.head_seq FROM rooms r
         WHERE r.id = rm.room_id AND rm.workspace_id = $1 AND rm.user_id = $2 AND NOT (r.name IS NOT NULL AND r.name = ANY ($3))`,
        [workspaceId, id(person.key), person.key === 'burhan' ? [...UNREAD_FOR_OWNER] : []],
      );
    }
    await as('burhan', (db) => db.exec(sql`UPDATE room_members SET starred = true WHERE room_id = ${rooms.get('sola-launch')} AND user_id = ${id('burhan')}`));

    const harborId = uuidv7();
    const harborRoom = uuidv7();
    await withUser(app, id('nora'), (db) =>
      db.exec(sql`SELECT authz.create_workspace(${harborId}, 'Harbor Collective', 'harbor-collective', 'UTC', 'Nora Ellis', ${harborRoom}, 'general', NULL, true)`),
    );
    await owner.query(`INSERT INTO memberships (workspace_id, user_id, role, display_name, title) VALUES ($1, $2, 'member', 'Burhan Javed', 'Advisor')`, [harborId, id('burhan')]);
    await owner.query(`INSERT INTO room_members (workspace_id, room_id, user_id) VALUES ($1, $2, $3)`, [harborId, harborRoom, id('burhan')]);

    log('Created “Northstar Studio” and “Harbor Collective” with fictional people.');
    log(`Sign in with burhan@northstar.example and the password ${SEED_PASSWORD}`);
    log('Everyone else (maya, ayaan, zoe, leo @northstar.example, nora@harbor.example) uses the same password.');
  } finally {
    await Promise.all([app.end(), owner.end()]);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await seed(process.env, console.log);
  } catch (error) {
    console.error(error instanceof SeedRefused ? `Refused: ${error.message}` : error);
    process.exitCode = 1;
  }
}
