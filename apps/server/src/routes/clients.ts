import { ClientItemInput, ClientPage, ClientPersonInput, Id, OpenClientPageInput, TickInput, UpdateClientPageInput } from '@threadbuz/contracts';
import { z } from 'zod';
import type { Identity } from '../auth/session.ts';
import type { Router } from '../http/route.ts';
import type { Limiter } from '../lib/limits.ts';
import { addPerson, dropItem, inviteAgain, openPage, readPage, removePerson, saveItem, tellClient, tickItem, updatePage } from '../services/clients.ts';
import type { SendDeps } from '../services/reviews.ts';

/** The team's side of a client's page. The client's side is in portal.ts. */
export function clientRoutes(route: Router, { limiter, ...deps }: SendDeps & { limiter: Limiter }): void {
  const byId = z.object({ id: Id });
  const item = byId.extend({ item: Id });
  const person = byId.extend({ person: Id });
  const change = (me: Identity) => limiter.take(`clients:${me.userId}`, 60, 60_000);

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
