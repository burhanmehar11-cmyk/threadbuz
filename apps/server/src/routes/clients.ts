import { ClientBrand, ClientBrandInput, ClientItemInput, ClientPage, ClientPersonInput, Id, OpenClientPageInput, TickInput, UpdateClientPageInput } from '@threadbuz/contracts';
import { z } from 'zod';
import type { Identity } from '../auth/session.ts';
import type { FileStore } from '../files/store.ts';
import { sendPicture } from '../http/picture.ts';
import { Bytes, type Router } from '../http/route.ts';
import type { Limiter } from '../lib/limits.ts';
import { addPerson, dropItem, findClientPicture, inviteAgain, openPage, readBrand, readPage, removePerson, saveBrand, saveItem, tellClient, tickItem, updatePage } from '../services/clients.ts';
import type { SendDeps } from '../services/reviews.ts';

/** The team's side of a client's page. The client's side is in portal.ts. */
export function clientRoutes(route: Router, { limiter, files, ...deps }: SendDeps & { limiter: Limiter; files: FileStore }): void {
  const byId = z.object({ id: Id });
  const item = byId.extend({ item: Id });
  const person = byId.extend({ person: Id });
  const change = (me: Identity) => limiter.take(`clients:${me.userId}`, 60, 60_000);

  route.workspace('GET', '/client-brand', { response: ClientBrand }, ({ db, actor }) => readBrand(db, actor));
  route.workspace('PUT', '/client-brand', { body: ClientBrandInput, response: ClientBrand, before: change }, ({ db, actor, body }) => saveBrand(db, actor, body));
  route.transfer('GET', '/client-pictures/:id', { params: byId, query: z.object({ size: z.enum(['full', 'preview']).default('full') }), response: Bytes }, async ({ request, reply, params, query, within }) =>
    sendPicture(request, reply, files, await within('read', (db, actor) => findClientPicture(db, actor, params.id)), { preview: query.size === 'preview' }));

  route.workspace('POST', '/clients', { body: OpenClientPageInput, response: ClientPage, status: 201, before: change }, ({ db, actor, body }) => openPage(db, actor, body));
  route.workspace('GET', '/clients/:id', { params: byId, response: ClientPage, tx: 'snapshot' }, ({ db, actor, params }) => readPage(db, actor, params.id));
  route.workspace('PATCH', '/clients/:id', { params: byId, body: UpdateClientPageInput, response: ClientPage, before: change }, ({ db, actor, params, body }) => updatePage(db, actor, params.id, body));
  route.workspace('PUT', '/clients/:id/items/:item', { params: item, body: ClientItemInput, response: ClientPage, before: change }, ({ db, actor, params, body }) => saveItem(db, actor, params.id, params.item, body));
  route.workspace('PATCH', '/clients/:id/items/:item', { params: item, body: TickInput, response: ClientPage, before: change }, ({ db, actor, params, body }) => tickItem(db, actor, params.id, params.item, body.done));
  route.workspace('DELETE', '/clients/:id/items/:item', { params: item, response: ClientPage, before: change }, ({ db, actor, params }) => dropItem(db, actor, params.id, params.item));
  route.workspace('POST', '/clients/:id/people', { params: byId, body: ClientPersonInput, response: ClientPage, status: 201, before: change }, ({ db, actor, params, body }) => addPerson(db, actor, deps, params.id, body.email));
  route.workspace('POST', '/clients/:id/people/:person/invite', { params: person, response: ClientPage, before: change }, ({ db, actor, params }) => inviteAgain(db, actor, deps, params.id, params.person));
  route.workspace('DELETE', '/clients/:id/people/:person', { params: person, response: ClientPage, before: change }, ({ db, actor, params }) => removePerson(db, actor, params.id, params.person));
  route.workspace('POST', '/clients/:id/tell', { params: byId, response: ClientPage, before: change }, ({ db, actor, params }) => tellClient(db, actor, deps, params.id));
}
