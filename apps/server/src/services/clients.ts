import type { ClientBrand, ClientBrandInput, ClientItemInput, ClientPage, OpenClientPageInput, UpdateClientPageInput } from '@threadbuz/contracts';
import { sql, uuidv7, type Db } from '@threadbuz/db';
import type { z } from 'zod';
import type { StoredPicture } from '../http/picture.ts';
import type { Actor } from '../http/route.ts';
import { audit } from '../lib/audit.ts';
import { digest, fingerprint, newToken } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { takeWithin } from '../lib/limits.ts';
import { enqueue } from '../lib/outbox.ts';
import { STARTS } from './client-starts.ts';
import { requireMail, type SendDeps } from './reviews.ts';

export async function readPage(db: Db, actor: Actor, id: string): Promise<ClientPage> {
  const page = await db.maybe<ClientPage>(sql`
    SELECT p.id, p.label, p.archived_at IS NOT NULL AS archived, c.room_id AS "roomId", c.welcome, c.is_open AS open,
      (SELECT coalesce(json_agg(json_build_object('id', x.id, 'email', x.email, 'seenAt', x.seen_at, 'createdAt', x.created_at) ORDER BY x.created_at, x.id), '[]')
        FROM client_people x WHERE x.workspace_id = c.workspace_id AND x.project_id = c.project_id AND x.revoked_at IS NULL) AS people,
      (SELECT coalesce(json_agg(json_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'body', i.body, 'url', i.url, 'dueOn', i.due_on, 'done', i.done_at IS NOT NULL, 'choices', i.choices, 'answer', i.answer, 'answeredAt', i.answered_at,
          'by', (SELECT x.email FROM client_people x WHERE x.id = coalesce(i.person_id, i.answered_by)), 'fromTeam', i.author_id IS NOT NULL, 'image', CASE WHEN a.id IS NOT NULL THEN json_build_object('id', a.id, 'width', a.width, 'height', a.height) END, 'createdAt', i.created_at) ORDER BY i.created_at, i.id), '[]')
        FROM client_items i LEFT JOIN client_assets a ON a.id = i.asset_id WHERE i.workspace_id = c.workspace_id AND i.project_id = c.project_id) AS items
    FROM client_pages c JOIN projects p ON p.id = c.project_id WHERE c.workspace_id = ${actor.workspaceId} AND c.project_id = ${id}`);
  if (!page) throw new AppError('not_found');
  return page;
}

async function put(db: Db, id: string, item: string, input: ClientItemInput): Promise<void> {
  const { title, body, url, dueOn, choices, fileId } = { title: '', body: '', url: null, dueOn: null, choices: [] as string[], fileId: null, ...input };
  await db.exec(sql`SELECT authz.put_client_item(${id}, ${item}, ${input.kind}, ${title}, ${body}, ${url}, ${dueOn}::date, ${choices}::text[], ${fileId})`);
}
/** What another client can use as well. Dates, news and everything a client wrote stay where they are. */
function copyOf({ kind, title, body, url, choices }: ClientPage['items'][number]): ClientItemInput[] {
  if (kind === 'step') return [{ kind, title, body, dueOn: null }];
  if (kind === 'question') return [{ kind, title, body, dueOn: null, choices }];
  if (kind === 'doc') return [{ kind, title, body }];
  return kind === 'link' && url ? [{ kind, title, url }] : [];
}

export async function openPage(db: Db, actor: Actor, { client, roomId, start }: z.output<typeof OpenClientPageInput>): Promise<ClientPage> {
  const { id } = await db.one<{ id: string }>(sql`SELECT authz.open_client_page(${uuidv7()}, ${client}, ${roomId}) AS id`);
  // Nobody at the client can see the page yet, so there is time to change what doesn't fit.
  const first = start in STARTS ? STARTS[start as keyof typeof STARTS] : (await readPage(db, actor, start)).items.flatMap((item): ClientItemInput[] => (item.fromTeam ? copyOf(item) : []));
  for (const item of first) await put(db, id, uuidv7(), item);
  await audit(db, actor, 'client.opened', 'client', id);
  return readPage(db, actor, id);
}

export async function updatePage(db: Db, actor: Actor, id: string, { welcome, open, roomId }: z.output<typeof UpdateClientPageInput>): Promise<ClientPage> {
  await db.exec(sql`SELECT authz.change_client_page(${id}, ${welcome ?? null}, ${open ?? null}, ${roomId ?? null})`);
  await audit(db, actor, open === false ? 'client.closed' : 'client.changed', 'client', id);
  return readPage(db, actor, id);
}

export async function saveItem(db: Db, actor: Actor, id: string, item: string, input: ClientItemInput): Promise<ClientPage> {
  await put(db, id, item, input);
  return readPage(db, actor, id);
}
export async function tickItem(db: Db, actor: Actor, id: string, item: string, done: boolean): Promise<ClientPage> {
  await db.exec(sql`SELECT authz.tick_client_item(${id}, ${item}, ${done})`);
  return readPage(db, actor, id);
}
export async function dropItem(db: Db, actor: Actor, id: string, item: string): Promise<ClientPage> {
  await db.exec(sql`SELECT authz.drop_client_item(${id}, ${item})`);
  return readPage(db, actor, id);
}

/** On a page this person can see, or the logo. */
export async function findClientPicture(db: Db, actor: Actor, id: string): Promise<StoredPicture> {
  const picture = await db.maybe<StoredPicture>(sql`
    SELECT name, mime, size::float8 AS size, (bytes - size)::float8 AS "previewSize", digest, object_key AS "objectKey", preview_key AS "previewKey" FROM client_assets WHERE workspace_id = ${actor.workspaceId} AND id = ${id}`);
  if (!picture) throw new AppError('not_found');
  return picture;
}

export const readBrand = async (db: Db, actor: Actor): Promise<ClientBrand> =>
  (await db.maybe<ClientBrand>(sql`SELECT tint, logo_id AS logo FROM client_brands WHERE workspace_id = ${actor.workspaceId}`)) ?? { tint: null, logo: null };
export async function saveBrand(db: Db, actor: Actor, { tint, logo }: z.output<typeof ClientBrandInput>): Promise<ClientBrand> {
  const kept = logo === 'keep' || logo === 'none';
  await db.exec(sql`SELECT authz.set_client_brand(${tint}, ${kept ? logo : 'file'}, ${kept ? null : logo})`);
  await audit(db, actor, 'client.branded', 'workspace', actor.workspaceId);
  return readBrand(db, actor);
}

/* Who opens it */

/** The letter finds the link by itself, so nothing here holds it. */
const write = (db: Db, actor: Actor, { sealer }: SendDeps, kind: 'client.invite' | 'client.news', person: string) =>
  enqueue(db, sealer, { queue: 'review', kind, dedupeKey: `${kind}:${uuidv7()}`, data: { personId: person }, workspaceId: actor.workspaceId });

export async function addPerson(db: Db, actor: Actor, deps: SendDeps, id: string, email: string): Promise<ClientPage> {
  requireMail(deps.config);
  const person = uuidv7();
  const locator = newToken();
  await db.exec(sql`SELECT authz.add_client_person(${id}, ${person}, ${email}, ${digest(locator)}, ${deps.sealer.seal(locator, person)})`);
  // The same count as for reviews: nobody's mailbox is to be filled from here.
  await takeWithin(db, `review-invite:${fingerprint(email)}`, 30, 86_400);
  await write(db, actor, deps, 'client.invite', person);
  await audit(db, actor, 'client.invited', 'client', id);
  return readPage(db, actor, id);
}

export async function inviteAgain(db: Db, actor: Actor, deps: SendDeps, id: string, person: string): Promise<ClientPage> {
  requireMail(deps.config);
  await db.exec(sql`SELECT authz.require_page(${id}, true)`);
  const page = await readPage(db, actor, id);
  if (!page.people.some((one) => one.id === person)) throw new AppError('not_found');
  await takeWithin(db, `client-again:${person}`, 1, 60);
  await takeWithin(db, `client-again-day:${person}`, 5, 86_400);
  await write(db, actor, deps, 'client.invite', person);
  return page;
}

export async function removePerson(db: Db, actor: Actor, id: string, person: string): Promise<ClientPage> {
  await db.exec(sql`SELECT authz.remove_client_person(${id}, ${person})`);
  await audit(db, actor, 'client.removed', 'client', id);
  return readPage(db, actor, id);
}

/** One letter to everyone on the page, when the team says so and never by itself. */
export async function tellClient(db: Db, actor: Actor, deps: SendDeps, id: string): Promise<ClientPage> {
  requireMail(deps.config);
  await db.exec(sql`SELECT authz.require_page(${id}, true)`);
  const page = await readPage(db, actor, id);
  if (!page.people.length || !page.open || page.archived) throw new AppError('conflict', { message: 'Nobody can open this page right now, so there is nobody to tell.' });
  await takeWithin(db, `client-tell:${id}`, 1, 600);
  await takeWithin(db, `client-tell-day:${id}`, 6, 86_400);
  for (const person of page.people) await write(db, actor, deps, 'client.news', person.id);
  await audit(db, actor, 'client.told', 'client', id);
  return page;
}
