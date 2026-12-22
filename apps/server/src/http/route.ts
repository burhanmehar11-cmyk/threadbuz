import { Id, PAGE_USER, type Role } from '@threadbuz/contracts';
import { sql, withTenant, type Db, type TxOptions } from '@threadbuz/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { z } from 'zod';
import type { Identity, Sessions } from '../auth/session.ts';
import type { Config } from '../config.ts';
import { AppError } from '../lib/errors.ts';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Schema = z.ZodType | undefined;
type Out<S extends Schema> = S extends z.ZodType ? z.output<S> : undefined;

interface Spec<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType> {
  params?: P;
  query?: Q;
  body?: B;
  /** The only fields that leave the server. Anything else a query returned is dropped. */
  response: R;
  status?: number;
  bodyLimit?: number;
}
interface Call<P extends Schema, Q extends Schema, B extends Schema> {
  request: FastifyRequest;
  reply: FastifyReply;
  params: Out<P>;
  query: Out<Q>;
  body: Out<B>;
}
interface UserCall<P extends Schema, Q extends Schema, B extends Schema> extends Call<P, Q, B> {
  me: Identity;
}
export interface Actor {
  workspaceId: string;
  userId: string;
  role: Role;
  requestId: string;
}
interface WorkspaceCall<P extends Schema, Q extends Schema, B extends Schema> extends UserCall<P, Q, B> {
  db: Db;
  actor: Actor;
}
interface WorkspaceSpec<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType> extends Spec<P, Q, B, R> {
  /** `snapshot` reads everything at one point in time, so a page and its sequence always agree. */
  tx?: 'write' | 'read' | 'snapshot';
  /** Runs before the transaction. For rate limits. */
  before?: (me: Identity, workspaceId: string) => void | Promise<void>;
}

const TX: Record<'write' | 'read' | 'snapshot', TxOptions> = {
  write: {},
  read: { readOnly: true },
  snapshot: { readOnly: true, isolation: 'repeatable read' },
};

/** Every endpoint is declared through this, so none can forget the origin check, the session or validation. */
export function createRouter(app: FastifyInstance, { config, pool, sessions }: { config: Config; pool: pg.Pool; sessions: Sessions }) {
  function open<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType>(
    method: Method,
    url: string,
    spec: Spec<P, Q, B, R>,
    run: (call: Call<P, Q, B>) => Promise<z.input<R>>,
  ): void {
    app.route({
      method,
      url,
      ...(spec.bodyLimit ? { bodyLimit: spec.bodyLimit } : {}),
      handler: async (request, reply) => {
        if (method !== 'GET' && request.headers.origin !== config.APP_ORIGIN) throw new AppError('origin_rejected');
        const params = spec.params?.safeParse(request.params);
        // A malformed identifier names nothing, which is the same answer as one that exists elsewhere.
        if (params && !params.success) throw new AppError('not_found');
        const result = await run({
          request,
          reply,
          params: params?.data as Out<P>,
          query: spec.query?.parse(request.query) as Out<Q>,
          body: spec.body?.parse(request.body ?? {}) as Out<B>,
        });
        const checked = spec.response.safeParse(result);
        if (!checked.success) throw new Error(`Response contract mismatch at ${checked.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
        return reply.code(spec.status ?? 200).send(checked.data);
      },
    });
  }

  function user<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType>(
    method: Method,
    url: string,
    spec: Spec<P, Q, B, R>,
    run: (call: UserCall<P, Q, B>) => Promise<z.input<R>>,
  ): void {
    open(method, url, spec, async (call) => {
      const renew = (cookie: string) => void call.reply.header('set-cookie', cookie);
      const me = await sessions.require(call.request.headers, renew);
      // Tabs share cookies. One left open from another account must not act as the person who signed in since.
      const page = call.request.headers[PAGE_USER];
      if (page !== undefined && page !== me.userId) throw new AppError('unauthenticated');
      return run({ ...call, me });
    });
  }

  /** `path` is relative to one workspace. The handler runs inside a transaction that can see only that workspace. */
  function workspace<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType>(
    method: Method,
    path: string,
    spec: WorkspaceSpec<P, Q, B, R>,
    run: (call: WorkspaceCall<P, Q, B>) => Promise<z.input<R>>,
  ): void {
    user(method, `/api/v1/workspaces/:wid${path}`, spec, async (call) => {
      const id = Id.safeParse((call.request.params as { wid?: string }).wid);
      if (!id.success) throw new AppError('not_found');
      const workspaceId = id.data.toLowerCase();
      await spec.before?.(call.me, workspaceId);
      return withTenant(
        pool,
        { workspaceId, userId: call.me.userId },
        async (db) => {
          const { role } = await db.one<{ role: Role | null }>(sql`SELECT authz.my_role() AS role`);
          if (!role) throw new AppError('not_found');
          return run({ ...call, db, actor: { workspaceId, userId: call.me.userId, role, requestId: call.request.id } });
        },
        TX[spec.tx ?? (method === 'GET' ? 'read' : 'write')],
      );
    });
  }
  return { open, user, workspace };
}
export type Router = ReturnType<typeof createRouter>;

export const isManager = (actor: Actor) => actor.role === 'owner' || actor.role === 'admin';
export function requireManager(actor: Actor): void {
  if (!isManager(actor)) throw new AppError('forbidden');
}
