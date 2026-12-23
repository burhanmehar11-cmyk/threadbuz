import {
  CreateReviewInput,
  Deliverable,
  Id,
  ProjectList,
  Receipt,
  ReviewPage,
  ReviewQuery,
  SaveDraftInput,
  SendReviewInput,
  UpdateProjectInput,
  UpdateReviewInput,
} from '@threadbuz/contracts';
import { z } from 'zod';
import type { Identity } from '../auth/session.ts';
import type { Config } from '../config.ts';
import type { FileStore } from '../files/store.ts';
import { sendPicture } from '../http/picture.ts';
import { Bytes, type Router } from '../http/route.ts';
import type { Sealer } from '../lib/crypto.ts';
import type { Limiter } from '../lib/limits.ts';
import {
  createReview,
  discardDraft,
  draftNext,
  findReviewPicture,
  listProjects,
  listReviews,
  readDeliverable,
  readReceipt,
  saveDraft,
  sendAgain,
  sendReview,
  updateProject,
  updateReview,
  withdrawReview,
} from '../services/reviews.ts';

/** The team's side of client reviews. The client's side is in portal.ts and shares nothing with this. */
export function reviewRoutes(route: Router, { config, sealer, limiter, files }: { config: Config; sealer: Sealer; limiter: Limiter; files: FileStore }): void {
  const byId = z.object({ id: Id });
  const change = (me: Identity) => limiter.take(`reviews:${me.userId}`, 60, 60_000);

  route.workspace('GET', '/projects', { response: ProjectList, tx: 'snapshot' }, ({ db, actor }) => listProjects(db, actor));
  route.workspace('PATCH', '/projects/:id', { params: byId, body: UpdateProjectInput, response: ProjectList, before: change }, ({ db, actor, params, body }) => updateProject(db, actor, params.id, body));

  route.workspace('GET', '/reviews', { query: ReviewQuery, response: ReviewPage, tx: 'snapshot' }, ({ db, actor, query }) => listReviews(db, actor, query));
  route.workspace('POST', '/deliverables', { body: CreateReviewInput, response: Deliverable, status: 201, before: change }, ({ db, actor, body }) => createReview(db, actor, config, body));
  route.workspace('GET', '/deliverables/:id', { params: byId, response: Deliverable, tx: 'snapshot' }, ({ db, actor, params }) => readDeliverable(db, actor, params.id));
  route.workspace('PATCH', '/deliverables/:id', { params: byId, body: UpdateReviewInput, response: Deliverable, before: change }, ({ db, actor, params, body }) => updateReview(db, actor, params.id, body));
  route.workspace('POST', '/deliverables/:id/versions', { params: byId, response: Deliverable, before: change }, ({ db, actor, params }) => draftNext(db, actor, config, params.id));

  route.workspace('PATCH', '/versions/:id', { params: byId, body: SaveDraftInput, response: Deliverable, before: change }, ({ db, actor, params, body }) => saveDraft(db, actor, params.id, body));
  route.workspace('DELETE', '/versions/:id', { params: byId, response: z.object({ deliverable: Deliverable.nullable() }), before: change }, async ({ db, actor, params }) => ({ deliverable: await discardDraft(db, actor, params.id) }));
  route.workspace('POST', '/versions/:id/send', { params: byId, body: SendReviewInput, response: Deliverable, before: change }, ({ db, actor, params, body }) => sendReview(db, actor, { config, sealer }, params.id, body));
  route.workspace('POST', '/versions/:id/resend', { params: byId, response: Deliverable, before: change }, ({ db, actor, params }) => sendAgain(db, actor, { config, sealer }, params.id));
  route.workspace('POST', '/versions/:id/withdraw', { params: byId, response: Deliverable, before: change }, ({ db, actor, params }) => withdrawReview(db, actor, params.id));
  route.workspace('GET', '/versions/:id/receipt', { params: byId, response: Receipt }, ({ db, actor, params }) => readReceipt(db, actor, params.id));
  route.transfer(
    'GET',
    '/versions/:id/asset',
    { params: byId, query: z.object({ size: z.enum(['full', 'preview']).default('full'), save: z.literal('1').optional() }), response: Bytes },
    async ({ request, reply, params, query, within }) =>
      sendPicture(request, reply, files, await within('read', (db, actor) => findReviewPicture(db, actor, params.id)), { preview: query.size === 'preview', save: query.save === '1' }),
  );
}
