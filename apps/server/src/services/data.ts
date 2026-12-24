import type { AuditPage, FirstSteps, Measures, PlanPage, Usage } from '@threadbuz/contracts';
import { sql, uuidv7, type Db } from '@threadbuz/db';
import type { FileStore } from '../files/store.ts';
import { EXTENSION, type PictureMime } from '../files/pictures.ts';
import type { Actor, Within } from '../http/route.ts';
import { requireManager } from '../http/route.ts';
import { audit } from '../lib/audit.ts';
import { AppError } from '../lib/errors.ts';
import { takeWithin } from '../lib/limits.ts';
import type { Entry } from '../lib/zip.ts';

export async function readUsage(db: Db, actor: Actor): Promise<Usage> {
  requireManager(actor);
  return db.one<Usage>(sql`
    SELECT e.tier, e.state, e.period_end AS "periodEnd",
      json_build_object('used', (SELECT count(*) FROM memberships m WHERE m.workspace_id = e.workspace_id AND m.status = 'active' AND m.guest_of IS NULL), 'limit', e.seat_limit) AS seats,
      json_build_object('used', (SELECT count(*) FROM projects p WHERE p.workspace_id = e.workspace_id AND p.archived_at IS NULL), 'limit', e.project_limit) AS projects,
      json_build_object('used', authz.my_reviews_used(), 'limit', e.review_limit) AS reviews,
      json_build_object('used', u.storage_bytes + u.reserved_bytes, 'limit', e.storage_limit) AS storage,
      authz.count_messages()::int AS messages
    FROM entitlements e JOIN usage u USING (workspace_id) WHERE e.workspace_id = ${actor.workspaceId}`);
}

export async function readPlan(db: Db, actor: Actor): Promise<PlanPage> {
  requireManager(actor);
  return db.one(sql`
    SELECT (SELECT r.tier FROM plan_requests r WHERE r.workspace_id = e.workspace_id AND r.handled_at IS NULL ORDER BY r.created_at DESC LIMIT 1) AS wanted,
      e.ended_at + interval '30 days' AS "exportUntil" FROM entitlements e WHERE e.workspace_id = ${actor.workspaceId}`);
}
export async function requestPlan(db: Db, actor: Actor, tier: 'studio' | 'agency'): Promise<void> {
  requireManager(actor);
  if (actor.role !== 'owner') throw new AppError('forbidden');
  await takeWithin(db, `plan:${actor.workspaceId}`, 10, 86_400);
  const id = uuidv7();
  await db.exec(sql`INSERT INTO plan_requests (id, workspace_id, requested_by, tier) VALUES (${id}, ${actor.workspaceId}, ${actor.userId}, ${tier})`);
  await audit(db, actor, 'plan.requested', 'plan', id, { tier });
}

/** How reviews go, read from what is there anyway. Nobody is watched for it. */
export async function readMeasures(db: Db, actor: Actor): Promise<Measures> {
  requireManager(actor);
  return db.one(sql`
    SELECT w.measures_shared AS shared, m.sent::int, m.decided::int, m.approved::int, m.unanswered::int, m.first_decision_hours AS "firstDecisionHours",
      m.median_hours AS "medianHours", m.active_weeks::int AS "activeWeeks", m.review_weeks::int AS "reviewWeeks"
    FROM workspaces w, authz.my_measure() m WHERE w.id = ${actor.workspaceId}`);
}
export async function readFirstSteps(db: Db, actor: Actor): Promise<FirstSteps> {
  requireManager(actor);
  return db.one(sql`
    SELECT (SELECT count(*) > 1 FROM memberships WHERE workspace_id = ${actor.workspaceId} AND status = 'active')
        OR EXISTS (SELECT 1 FROM invites WHERE workspace_id = ${actor.workspaceId} AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > now()) AS people,
      authz.count_messages() > 0 AS message, EXISTS (SELECT 1 FROM projects WHERE workspace_id = ${actor.workspaceId}) AS client,
      (SELECT sent > 0 FROM authz.my_measure()) AS review`);
}

const AUDIT_PAGE = 50;
export async function readAudit(db: Db, actor: Actor, before: string | undefined): Promise<AuditPage> {
  requireManager(actor);
  // What happened in a conversation somebody can't read stays unknown to them, except that something did.
  const entries = await db.rows<AuditPage['entries'][number]>(sql`
    SELECT a.id, a.created_at AS at, a.actor_kind AS "actorKind", a.actor_id AS "actorId", a.action, a.resource_type AS "resourceType",
      CASE WHEN a.resource_type IN ('member', 'user') THEN a.resource_id END AS "resourceId"
    FROM audit_events a WHERE a.workspace_id = ${actor.workspaceId}
      AND (${before ?? null}::uuid IS NULL OR (a.created_at, a.id) < (SELECT b.created_at, b.id FROM audit_events b WHERE b.id = ${before ?? null}))
    ORDER BY a.created_at DESC, a.id DESC LIMIT ${AUDIT_PAGE + 1}`);
  const page = entries.slice(0, AUDIT_PAGE);
  return { entries: page, next: entries.length > AUDIT_PAGE ? page.at(-1)!.id : null };
}

export async function requestExport(db: Db, actor: Actor, pictures: boolean): Promise<{ id: string; expiresAt: string }> {
  requireManager(actor);
  if (actor.role !== 'owner' && (await db.maybe(sql`SELECT 1 FROM workspaces WHERE id = ${actor.workspaceId} AND exports_by_owners`))) throw new AppError('forbidden', { message: 'In this workspace only owners export.' });
  await takeWithin(db, `export:${actor.userId}`, 10, 86_400);
  const id = uuidv7();
  await audit(db, actor, 'workspace.exported', 'export', id, { pictures });
  return db.one(sql`INSERT INTO export_jobs (id, workspace_id, requested_by, pictures) VALUES (${id}, ${actor.workspaceId}, ${actor.userId}, ${pictures}) RETURNING id, expires_at AS "expiresAt"`);
}
export async function findExport(db: Db, actor: Actor, id: string): Promise<{ pictures: boolean; slug: string }> {
  requireManager(actor);
  const found = await db.maybe<{ pictures: boolean; slug: string }>(sql`
    SELECT x.pictures, w.slug FROM export_jobs x JOIN workspaces w ON w.id = x.workspace_id WHERE x.id = ${id} AND x.expires_at > now()`);
  if (!found) throw new AppError('not_found');
  return found;
}

const README = `This is a copy of the conversations you can read in this ThreadBuz workspace, made for you.

people.json          Everyone in the workspace.
conversations/       One file for each channel and direct conversation, with its members and messages in order.
notes.json           Shared notes as they stand now.
tasks.json           Tasks, open and done.
reviews.json         Client reviews with every version and decision.
client-pages.json    The pages of your clients, with what they answered and wrote.
pictures/            The pictures, if you asked for them. Messages and reviews name them by their path.

Private channels and direct messages you don't take part in are not included. Deleted messages are not included either.
A message that was imported from another chat names its writer under importedFrom.
Times are in UTC. The files are JSON in UTF-8.
`;
const PAGE = 500;
interface Room {
  id: string;
  kind: string;
  name: string | null;
}

/**
 * Everything the person who asked may read, a page at a time. Every page checks again who they are and what they may see,
 * so a download that is under way ends when their access does.
 */
export async function* contents(within: Within, files: FileStore, pictures: boolean): AsyncGenerator<Entry> {
  const text = async function* (value: unknown) {
    yield `${JSON.stringify(value, null, 2)}\n`;
  };
  // A short transaction for each page. Being a manager is part of what is checked every time.
  const read = <T extends object>(work: (db: Db, actor: Actor) => Promise<T[]>) =>
    within('read', (db, actor) => {
      requireManager(actor);
      return work(db, actor);
    });
  yield { name: 'README.txt', content: Buffer.from(README) };
  yield { name: 'people.json', content: text(await read((db, { workspaceId }) => db.rows(sql`
    SELECT m.user_id AS id, m.display_name AS name, u.email, m.title, m.role, m.status, m.joined_at AS "joinedAt" FROM memberships m JOIN auth."user" u ON u.id = m.user_id WHERE m.workspace_id = ${workspaceId} ORDER BY m.joined_at, m.user_id`))) };

  const rooms = await read<Room>((db, { workspaceId }) => db.rows(sql`SELECT id, kind, name FROM rooms WHERE workspace_id = ${workspaceId} ORDER BY kind, name, id`));
  const wanted = new Map<string, { path: string; key: string }>();
  for (const room of rooms) {
    const messages = async function* () {
      const [about] = await read((db) => db.rows(sql`
        SELECT r.id, r.kind, r.name, r.topic, r.created_at AS "createdAt", r.archived_at AS "archivedAt", (SELECT coalesce(json_agg(rm.user_id), '[]') FROM room_members rm WHERE rm.room_id = r.id) AS members
        FROM rooms r WHERE r.id = ${room.id}`));
      yield `${JSON.stringify(about ?? room).slice(0, -1)},"messages":[`;
      for (let after = '0', first = true; ; ) {
        const rows = await read<{ seq: string; files: { id: string; name: string; mime: PictureMime; key: string }[] }>((db, { workspaceId }) => db.rows(sql`
          SELECT m.created_seq::text AS seq, m.id, m.kind, m.sender_id AS "senderId", m.body AS text, m.created_at AS "createdAt", m.edited_at AS "editedAt", m.root_id AS "threadOf", (SELECT x.author FROM imported_messages x WHERE x.message_id = m.id) AS "importedFrom", (SELECT x.name FROM app_messages x WHERE x.message_id = m.id) AS "app",
            (SELECT coalesce(json_agg(json_build_object('emoji', x.emoji, 'userId', x.user_id) ORDER BY x.id), '[]') FROM reactions x WHERE x.message_id = m.id) AS reactions,
            (SELECT coalesce(json_agg(json_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'key', f.object_key) ORDER BY f.position), '[]') FROM files f WHERE f.message_id = m.id) AS files
          FROM messages m WHERE m.workspace_id = ${workspaceId} AND m.room_id = ${room.id} AND m.created_seq > ${after}::bigint AND m.deleted_at IS NULL ORDER BY m.created_seq LIMIT ${PAGE}`));
        for (const { seq, files: attached, ...message } of rows) {
          const list = attached.map(({ id, name, mime, key }) => {
            const path = `pictures/${id}.${EXTENSION[mime]}`;
            wanted.set(id, { path, key });
            return { name, ...(pictures ? { path } : {}) };
          });
          yield `${first ? '' : ','}\n${JSON.stringify({ ...message, files: list })}`;
          first = false;
          after = seq;
        }
        if (rows.length < PAGE) break;
      }
      yield '\n]}\n';
    };
    // Names of channels may contain letters that some systems can't write down, so each file also has the number of its channel.
    yield { name: `conversations/${room.kind === 'dm' ? 'direct' : room.name}-${room.id.slice(-12)}.json`, content: messages() };
  }

  yield { name: 'notes.json', content: text(await read((db, { workspaceId }) => db.rows(sql`
    SELECT id, room_id AS "roomId", title, body AS text, created_by AS "createdBy", updated_by AS "updatedBy", created_at AS "createdAt", updated_at AS "updatedAt" FROM notes WHERE workspace_id = ${workspaceId} ORDER BY id`))) };
  yield { name: 'tasks.json', content: text(await read((db, { workspaceId }) => db.rows(sql`
    SELECT id, room_id AS "roomId", list, title, owner_id AS "ownerId", due_on::text AS "dueOn", message_id AS "messageId", done_at AS "doneAt", done_by AS "doneBy", created_by AS "createdBy", created_at AS "createdAt" FROM tasks WHERE workspace_id = ${workspaceId} ORDER BY id`))) };

  const reviews = await read<{ versions: { assetId: string | null; mime: PictureMime | null; key?: string }[] }>((db, { workspaceId }) => db.rows(sql`
    SELECT d.id, p.label AS client, d.room_id AS "roomId", d.message_id AS "messageId", d.owner_id AS "ownerId", d.due_on AS "dueOn", d.created_at AS "createdAt", d.closed_at AS "closedAt",
      (SELECT coalesce(json_agg(json_build_object('ordinal', v.ordinal, 'state', v.state, 'title', v.title, 'caption', v.caption, 'reviewer', v.reviewer_email, 'authorId', v.author_id, 'sentAt', v.sent_at, 'expiresAt', v.expires_at,
        'assetId', a.id, 'mime', a.mime, 'key', a.object_key,
        'decision', (SELECT json_build_object('outcome', c.outcome, 'feedback', c.feedback, 'email', c.email, 'decidedAt', c.decided_at) FROM decisions c WHERE c.version_id = v.id)) ORDER BY v.ordinal), '[]')
        FROM review_versions v LEFT JOIN review_assets a ON a.id = v.asset_id WHERE v.deliverable_id = d.id) AS versions
    FROM deliverables d JOIN projects p ON p.id = d.project_id WHERE d.workspace_id = ${workspaceId} ORDER BY d.id`));
  yield {
    name: 'reviews.json',
    content: text(reviews.map((review) => ({
      ...review,
      versions: review.versions.map(({ assetId, mime, key, ...version }) => {
        if (!assetId || !mime || !key) return version;
        const path = `pictures/review-${assetId}.${EXTENSION[mime]}`;
        wanted.set(`review-${assetId}`, { path, key });
        return { ...version, ...(pictures ? { picture: path } : {}) };
      }),
    }))),
  };

  yield {
    name: 'client-pages.json',
    content: text(await read((db, { workspaceId }) => db.rows(sql`
      SELECT p.id, p.label AS client, c.room_id AS "roomId", c.welcome, c.is_open AS open, ARRAY(SELECT x.email FROM client_people x WHERE x.project_id = c.project_id AND x.revoked_at IS NULL ORDER BY x.email) AS people,
        (SELECT coalesce(json_agg(json_build_object('kind', i.kind, 'title', i.title, 'text', i.body, 'choices', i.choices, 'pictureId', i.asset_id, 'url', i.url, 'dueOn', i.due_on, 'doneAt', i.done_at, 'authorId', i.author_id, 'answer', i.answer, 'answeredAt', i.answered_at,
          'by', (SELECT x.email FROM client_people x WHERE x.id = coalesce(i.person_id, i.answered_by)), 'createdAt', i.created_at) ORDER BY i.created_at, i.id), '[]') FROM client_items i WHERE i.project_id = c.project_id) AS items
      FROM client_pages c JOIN projects p ON p.id = c.project_id WHERE c.workspace_id = ${workspaceId} ORDER BY p.id`))),
  };

  if (!pictures) return;
  for (const { path, key } of wanted.values()) {
    await read(() => Promise.resolve([]));
    const stream = await files.read(key);
    if (!stream) continue;
    const pieces: Buffer[] = [];
    for await (const piece of stream) pieces.push(piece as Buffer);
    yield { name: path, content: Buffer.concat(pieces) };
  }
}

export async function requestDeletion(db: Db, actor: Actor, name: string, days: number): Promise<{ purgeAfter: string }> {
  if (actor.role !== 'owner') throw new AppError('forbidden');
  const workspace = await db.one<{ name: string }>(sql`SELECT name FROM workspaces WHERE id = ${actor.workspaceId}`);
  if (workspace.name.trim() !== name.trim()) throw new AppError('validation_failed', { fields: { name: 'Type the name exactly as it is.' } });
  return db.one(sql`SELECT authz.request_deletion(${days}) AS "purgeAfter"`);
}
