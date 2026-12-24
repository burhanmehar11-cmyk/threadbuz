import type {
  CreateReviewInput,
  Deliverable,
  Project,
  ProjectList,
  Receipt,
  ReviewPage,
  ReviewQuery,
  ReviewStatus,
  ReviewSummary,
  ReviewVersion,
  ReviewView,
  SaveDraftInput,
  SendReviewInput,
  UpdateProjectInput,
  UpdateReviewInput,
} from '@threadbuz/contracts';
import { none, sql, uuidv7, type Db, type Sql } from '@threadbuz/db';
import type { z } from 'zod';
import type { Config } from '../config.ts';
import { EXTENSION, type PictureMime } from '../files/pictures.ts';
import type { StoredPicture } from '../http/picture.ts';
import type { Actor } from '../http/route.ts';
import { audit } from '../lib/audit.ts';
import { digest, fingerprint, newToken, type Sealer } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { takeWithin } from '../lib/limits.ts';
import { enqueue } from '../lib/outbox.ts';
import { matching } from '../lib/words.ts';

/* Row security shows a request to those who can read the conversation it came from. Everything that changes one goes
   through a function in the database, which checks who may and holds the locks. */

/** Where version `v` stands. Its time runs out at that moment, whether or not the clean-up has written it down. */
const STATE = sql`CASE WHEN v.state = 'pending' AND v.expires_at <= now() THEN 'expired' ELSE v.state END`;
/** `c` is the version that stands for request `d`: the one sent last, or the draft while none was. */
const CURRENT = sql`
  CROSS JOIN LATERAL (SELECT v.*, ${STATE} AS shown FROM review_versions v WHERE v.deliverable_id = d.id ORDER BY v.state = 'draft', v.ordinal DESC LIMIT 1) c`;
const DRAFTING = sql`(c.shown <> 'draft' AND EXISTS (SELECT 1 FROM review_versions x WHERE x.deliverable_id = d.id AND x.state = 'draft'))`;

/** The requests that started from message `m`, for a query that reads messages. */
export const REVIEWS_OF_MESSAGE = sql`
  coalesce((SELECT json_agg(json_build_object('deliverableId', d.id, 'versionId', c.id, 'ordinal', c.ordinal, 'title', c.title, 'state', c.shown) ORDER BY d.id)
    FROM deliverables d ${CURRENT} WHERE d.message_id = m.id), '[]'::json)`;
/** What message `m` reports, if the system wrote it. */
export const NOTICE_OF_MESSAGE = sql`
  CASE WHEN m.kind = 'system' THEN (SELECT json_build_object('deliverableId', x.deliverable_id, 'versionId', v.id, 'ordinal', v.ordinal, 'title', v.title, 'outcome', x.outcome, 'feedback', x.feedback)
    FROM decisions x JOIN review_versions v ON v.id = x.version_id WHERE x.message_id = m.id) END`;

/** The due day counts in full, where the workspace is. */
const overdue = (actor: Actor) => sql`(d.closed_at IS NULL AND d.due_on IS NOT NULL AND c.shown NOT IN ('approved', 'withdrawn')
  AND d.due_on < (now() AT TIME ZONE (SELECT timezone FROM workspaces WHERE id = ${actor.workspaceId}))::date)`;
/** What this person has to do something about: finish a draft, answer a change request, or ask again. */
const needsAction = (actor: Actor) => sql`(d.owner_id = ${actor.userId} AND d.closed_at IS NULL AND (c.shown IN ('draft', 'changes_requested', 'expired') OR ${DRAFTING}))`;

/** Clients prove their mailbox with a code, so without mail there is nothing to ask for. */
export const reviewsReady = (config: Config): boolean => config.MAIL_DRIVER !== 'none';
export function requireMail(config: Config): void {
  if (!reviewsReady(config)) throw new AppError('sharing_disabled', { message: 'This server can’t send email yet, so nothing can go to a client.' });
}

export const reviewStatus = async (db: Db, actor: Actor, config: Config): Promise<ReviewStatus> => ({
  ready: reviewsReady(config),
  ...(await db.one<{ action: number }>(sql`SELECT count(*)::int AS action FROM deliverables d ${CURRENT} WHERE d.workspace_id = ${actor.workspaceId} AND ${needsAction(actor)}`)),
});

/* Clients of the workspace */

export async function listProjects(db: Db, actor: Actor): Promise<ProjectList> {
  const projects = await db.rows<Project>(sql`
    SELECT p.id, p.label, p.archived_at AS "archivedAt", (SELECT count(*)::int FROM deliverables d WHERE d.workspace_id = p.workspace_id AND d.project_id = p.id) AS reviews,
      EXISTS (SELECT 1 FROM client_pages c WHERE c.project_id = p.id) AS page
    FROM projects p WHERE p.workspace_id = ${actor.workspaceId} ORDER BY p.archived_at IS NOT NULL, lower(p.label), p.id`);
  const { limit } = await db.one<{ limit: number }>(sql`SELECT project_limit AS "limit" FROM entitlements WHERE workspace_id = ${actor.workspaceId}`);
  return { projects, active: projects.filter((project) => !project.archivedAt).length, limit };
}

export async function updateProject(db: Db, actor: Actor, id: string, input: z.output<typeof UpdateProjectInput>): Promise<ProjectList> {
  if (input.label !== undefined || input.archived !== undefined) {
    await db.exec(sql`SELECT authz.change_project(${id}, ${input.label ?? null}, ${input.archived ?? null})`);
    await audit(db, actor, input.archived === undefined ? 'project.renamed' : input.archived ? 'project.archived' : 'project.restored', 'project', id);
  }
  return listProjects(db, actor);
}

/* One request */

interface VersionRow extends Omit<ReviewVersion, 'image' | 'decision'> {
  mime: string | null;
  bytes: number;
  width: number;
  height: number;
  outcome: 'approved' | 'changes_requested' | null;
  feedback: string;
  email: string;
  decidedAt: string;
}

export async function readDeliverable(db: Db, actor: Actor, id: string): Promise<Deliverable> {
  const deliverable = await db.maybe<Omit<Deliverable, 'versions'>>(sql`
    SELECT d.id, d.room_id AS "roomId", d.message_id AS "messageId", m.root_id AS "rootId",
      json_build_object('id', p.id, 'label', p.label, 'archived', p.archived_at IS NOT NULL) AS project,
      d.owner_id AS "ownerId", d.created_by AS "createdBy", d.due_on::text AS "dueOn", ${overdue(actor)} AS overdue,
      d.closed_at AS "closedAt", d.created_at AS "createdAt", d.updated_at AS "updatedAt"
    FROM deliverables d ${CURRENT} JOIN messages m ON m.id = d.message_id JOIN projects p ON p.id = d.project_id
    WHERE d.workspace_id = ${actor.workspaceId} AND d.id = ${id}`);
  if (!deliverable) throw new AppError('not_found');
  const versions = await db.rows<VersionRow>(sql`
    SELECT v.id, v.ordinal, ${STATE} AS state, v.revision, v.title, v.caption, a.mime, a.size::float8 AS bytes, a.width, a.height,
      v.reviewer_email AS "reviewerEmail", v.author_id AS "authorId", v.created_at AS "createdAt", v.sent_by AS "sentBy", v.sent_at AS "sentAt", v.expires_at AS "expiresAt",
      CASE ${STATE} WHEN 'expired' THEN v.expires_at ELSE v.ended_at END AS "endedAt", v.reminded_at AS "remindedAt",
      CASE ${STATE} WHEN 'pending' THEN authz.letter_state(v.id) END AS letter, x.outcome, x.feedback, x.email, x.decided_at AS "decidedAt"
    FROM review_versions v LEFT JOIN review_assets a ON a.id = v.asset_id LEFT JOIN decisions x ON x.version_id = v.id
    WHERE v.workspace_id = ${actor.workspaceId} AND v.deliverable_id = ${id} ORDER BY v.ordinal DESC`);
  return {
    ...deliverable,
    versions: versions.map(({ mime, bytes, width, height, outcome, feedback, email, decidedAt, ...version }) => ({
      ...version,
      image: mime ? { mime, bytes, width, height } : null,
      decision: outcome ? { outcome, feedback, email, decidedAt } : null,
    })),
  };
}

/** The request a version belongs to. A version that isn't there, or isn't this person's to see, is the same thing. */
async function requestOf(db: Db, actor: Actor, version: string): Promise<string> {
  const found = await db.maybe<{ id: string }>(sql`SELECT deliverable_id AS id FROM review_versions WHERE workspace_id = ${actor.workspaceId} AND id = ${version}`);
  if (!found) throw new AppError('not_found');
  return found.id;
}

export async function createReview(db: Db, actor: Actor, config: Config, input: z.output<typeof CreateReviewInput>): Promise<Deliverable> {
  requireMail(config);
  const file = input.image?.fileId ?? null;
  const content = digest(JSON.stringify([input.messageId, input.client, input.title, input.caption, file, input.reviewerEmail, input.dueOn]));
  const { id } = await db.one<{ id: string }>(sql`
    SELECT authz.create_review(${uuidv7()}, ${uuidv7()}, ${input.requestId}, ${content}, ${input.messageId}, ${uuidv7()}, ${input.client}, ${input.dueOn}::date,
      ${input.title}, ${input.caption}, ${input.reviewerEmail}, ${file}, ${uuidv7()}) AS id`);
  return readDeliverable(db, actor, id);
}

export async function draftNext(db: Db, actor: Actor, config: Config, id: string): Promise<Deliverable> {
  requireMail(config);
  await db.exec(sql`SELECT authz.draft_review(${id}, ${uuidv7()})`);
  return readDeliverable(db, actor, id);
}

export async function saveDraft(db: Db, actor: Actor, version: string, input: z.output<typeof SaveDraftInput>): Promise<Deliverable> {
  const id = await requestOf(db, actor, version);
  const file = input.image && input.image !== 'keep' ? input.image.fileId : null;
  await db.exec(sql`
    SELECT authz.save_review(${version}, ${input.revision}, ${input.title}, ${input.caption}, ${input.reviewerEmail}, ${input.image === 'keep' ? 'keep' : file ? 'file' : 'none'}, ${file}, ${uuidv7()})`);
  return readDeliverable(db, actor, id);
}

/** Null when nothing else was left of the request. */
export async function discardDraft(db: Db, actor: Actor, version: string): Promise<Deliverable | null> {
  const id = await requestOf(db, actor, version);
  await db.exec(sql`SELECT authz.discard_review(${version})`);
  const left = await db.maybe(sql`SELECT 1 FROM deliverables WHERE workspace_id = ${actor.workspaceId} AND id = ${id}`);
  return left ? readDeliverable(db, actor, id) : null;
}

export async function updateReview(db: Db, actor: Actor, id: string, input: z.output<typeof UpdateReviewInput>): Promise<Deliverable> {
  if (Object.values(input).some((value) => value !== undefined)) {
    await db.exec(sql`
      SELECT authz.change_deliverable(${id}, ${uuidv7()}, ${input.client ?? null}, ${input.ownerId ?? null}, ${input.dueOn !== undefined}, ${input.dueOn ?? null}::date, ${input.closed ?? null})`);
  }
  return readDeliverable(db, actor, id);
}

/* What goes to a client */

export interface SendDeps {
  config: Config;
  sealer: Sealer;
}
/** The letter with the link, and one more later if nobody has answered by then. Only the queue ever holds the link itself. */
async function invite(db: Db, actor: Actor, { config, sealer }: SendDeps, grant: string, locator: string): Promise<void> {
  const letter = { queue: 'review', data: { grantId: grant }, secret: locator, workspaceId: actor.workspaceId } as const;
  await enqueue(db, sealer, { ...letter, kind: 'review.invite', dedupeKey: `review.invite:${grant}` });
  if (!config.REVIEW_REMINDER_HOURS) return;
  await enqueue(db, sealer, { ...letter, kind: 'review.reminder', dedupeKey: `review.reminder:${grant}`, runAt: new Date(Date.now() + config.REVIEW_REMINDER_HOURS * 3_600_000).toISOString() });
}
const versionNumber = (deliverable: Deliverable, id: string) => deliverable.versions.find((version) => version.id === id)?.ordinal ?? 0;

export async function sendReview(db: Db, actor: Actor, deps: SendDeps, version: string, input: z.output<typeof SendReviewInput>): Promise<Deliverable> {
  requireMail(deps.config);
  const id = await requestOf(db, actor, version);
  const grant = uuidv7();
  const locator = newToken();
  const { fresh } = await db.one<{ fresh: boolean }>(sql`
    SELECT authz.send_review(${version}, ${input.revision}, ${input.reviewerEmail}, ${input.key}, ${grant}, ${digest(locator)}, ${deps.config.REVIEW_DAYS}) AS fresh`);
  if (fresh) {
    // Nobody's mailbox is to be filled from here, whatever a plan allows.
    await takeWithin(db, `review-invite:${fingerprint(input.reviewerEmail)}`, 30, 86_400);
    await takeWithin(db, `review-again:${version}`, 1, 60);
    await invite(db, actor, deps, grant, locator);
  }
  const deliverable = await readDeliverable(db, actor, id);
  if (fresh) await audit(db, actor, 'review.sent', 'review', version, { version: versionNumber(deliverable, version) });
  return deliverable;
}

/** The same version to the same mailbox under a new link. For letters that got lost: nobody can tell for certain that one arrived. */
export async function sendAgain(db: Db, actor: Actor, deps: SendDeps, version: string): Promise<Deliverable> {
  requireMail(deps.config);
  const id = await requestOf(db, actor, version);
  const grant = uuidv7();
  const locator = newToken();
  await db.exec(sql`SELECT authz.renew_review(${version}, ${grant}, ${digest(locator)})`);
  await takeWithin(db, `review-again:${version}`, 1, 60);
  await takeWithin(db, `review-again-day:${version}`, 5, 86_400);
  await invite(db, actor, deps, grant, locator);
  const deliverable = await readDeliverable(db, actor, id);
  await audit(db, actor, 'review.resent', 'review', version, { version: versionNumber(deliverable, version) });
  return deliverable;
}

export async function withdrawReview(db: Db, actor: Actor, version: string): Promise<Deliverable> {
  const id = await requestOf(db, actor, version);
  const { fresh } = await db.one<{ fresh: boolean }>(sql`SELECT authz.withdraw_review(${version}) AS fresh`);
  const deliverable = await readDeliverable(db, actor, id);
  if (fresh) await audit(db, actor, 'review.withdrawn', 'review', version, { version: versionNumber(deliverable, version) });
  return deliverable;
}

/* Reading across requests */

export async function listReviews(db: Db, actor: Actor, query: z.output<typeof ReviewQuery>): Promise<ReviewPage> {
  const views: Record<ReviewView, Sql> = {
    all: sql`true`,
    action: needsAction(actor),
    waiting: sql`c.shown = 'pending'`,
    overdue: overdue(actor),
    approved: sql`c.shown = 'approved'`,
    withdrawn: sql`c.shown = 'withdrawn'`,
  };
  const scope = sql`d.workspace_id = ${actor.workspaceId} ${query.project ? sql`AND d.project_id = ${query.project}` : none} ${query.room ? sql`AND d.room_id = ${query.room}` : none}
    ${query.q ? sql`AND ${matching(sql`concat_ws(' ', c.title, c.caption, (SELECT x.label FROM projects x WHERE x.id = d.project_id), (SELECT string_agg(x.feedback, ' ') FROM decisions x JOIN review_versions v ON v.id = x.version_id WHERE v.deliverable_id = d.id))`, query.q)}` : none}`;
  const counts = await db.one<Record<ReviewView, number>>(sql`
    SELECT count(*)::int AS "all", count(*) FILTER (WHERE ${views.action})::int AS action, count(*) FILTER (WHERE ${views.waiting})::int AS waiting,
      count(*) FILTER (WHERE ${views.overdue})::int AS overdue, count(*) FILTER (WHERE ${views.approved})::int AS approved, count(*) FILTER (WHERE ${views.withdrawn})::int AS withdrawn
    FROM deliverables d ${CURRENT} WHERE ${scope}`);
  const reviews = await db.rows<ReviewSummary>(sql`
    SELECT d.id AS "deliverableId", c.id AS "versionId", c.ordinal, c.title, c.shown AS state, d.room_id AS "roomId", d.message_id AS "messageId", m.root_id AS "rootId",
      p.label AS client, d.owner_id AS "ownerId", c.reviewer_email AS "reviewerEmail", d.due_on::text AS "dueOn", ${views.overdue} AS overdue,
      c.sent_at AS "sentAt", c.expires_at AS "expiresAt", c.reminded_at AS "remindedAt", d.updated_at AS "updatedAt", d.closed_at IS NOT NULL AS closed,
      ${DRAFTING} AS drafting, c.asset_id IS NOT NULL AS image
    FROM deliverables d ${CURRENT} JOIN messages m ON m.id = d.message_id JOIN projects p ON p.id = d.project_id
    WHERE ${scope} AND ${views[query.view]}
      ${query.before ? sql`AND (d.updated_at, d.id) < (SELECT b.updated_at, b.id FROM deliverables b WHERE b.id = ${query.before})` : none}
    ORDER BY d.updated_at DESC, d.id DESC LIMIT ${query.limit + 1}`);
  const page = reviews.slice(0, query.limit);
  return { reviews: page, counts, next: reviews.length > query.limit ? page.at(-1)!.deliverableId : null };
}

/** The picture of a version, as it was or will be sent. */
export async function findReviewPicture(db: Db, actor: Actor, version: string): Promise<StoredPicture> {
  const found = await db.maybe<Omit<StoredPicture, 'name' | 'mime'> & { mime: PictureMime; title: string; ordinal: number }>(sql`
    SELECT v.title, v.ordinal, a.mime, a.size::float8 AS size, (a.bytes - a.size)::float8 AS "previewSize", a.digest, a.object_key AS "objectKey", a.preview_key AS "previewKey"
    FROM review_versions v JOIN review_assets a ON a.id = v.asset_id WHERE v.workspace_id = ${actor.workspaceId} AND v.id = ${version}`);
  if (!found) throw new AppError('not_found');
  const { title, ordinal, ...picture } = found;
  return { ...picture, name: pictureName(title, ordinal, picture.mime) };
}
/** Made from what the client sees anyway. The name a file had in the conversation stays there. */
export const pictureName = (title: string, ordinal: number, mime: PictureMime): string =>
  `${title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || 'review'} v${ordinal}.${EXTENSION[mime]}`;

interface ReceiptRow extends Omit<Receipt, 'image'> {
  mime: string | null;
  bytes: number;
  width: number;
  height: number;
  imageSha256: string;
}
export async function readReceipt(db: Db, actor: Actor, version: string): Promise<Receipt> {
  const row = await db.maybe<ReceiptRow>(sql`
    SELECT w.name AS workspace, v.title, v.ordinal, v.caption, v.sent_at AS "sentAt", x.email AS reviewer, x.outcome, x.feedback, x.decided_at AS "decidedAt", encode(x.digest, 'hex') AS sha256,
      a.mime, a.size::float8 AS bytes, a.width, a.height, encode(a.digest, 'hex') AS "imageSha256"
    FROM decisions x JOIN review_versions v ON v.id = x.version_id JOIN workspaces w ON w.id = x.workspace_id LEFT JOIN review_assets a ON a.id = v.asset_id
    WHERE x.workspace_id = ${actor.workspaceId} AND x.version_id = ${version}`);
  if (!row) throw new AppError('not_found');
  const { mime, bytes, width, height, imageSha256, ...receipt } = row;
  return { ...receipt, image: mime ? { mime, bytes, width, height, sha256: imageSha256 } : null };
}
