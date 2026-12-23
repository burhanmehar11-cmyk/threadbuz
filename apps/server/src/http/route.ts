import { Id, PAGE_USER, type Role } from '@threadbuz/contracts';
import { sql, withTenant, type Db, type TxOptions } from '@threadbuz/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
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
  /** Called by programs with a token of their own instead of a browser with a session. */
  fromApps?: true;
}
interface Call<P extends Schema, Q extends Schema, B extends Schema> {
  request: FastifyRequest;
  reply: FastifyReply;
  params: Out<P>;
  query: Out<Q>;
  body: Out<B>;
}
interface UserSpec<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType> extends Spec<P, Q, B, R> {
  /** Extends the session of whoever is here. For the one question that never overlaps with a change of the session. */
  renews?: boolean;
}
interface UserCall<P extends Schema, Q extends Schema, B extends Schema> extends Call<P, Q, B> {
  me: Identity;
}
export interface Actor {
  workspaceId: string;
  userId: string;
  role: Role;
  /** Managing waits until this account asks for a second step at sign-in. */
  needsTwoStep?: boolean;
  requestId: string;
}
interface WorkspaceCall<P extends Schema, Q extends Schema, B extends Schema> extends UserCall<P, Q, B> {
  db: Db;
  actor: Actor;
}
interface WorkspaceSpec<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType> extends Spec<P, Q, B, R> {
  /** `snapshot` reads everything at one point in time, so a page and its sequence always agree. */
  tx?: keyof typeof TX;
  /** Runs before the transaction. For rate limits. */
  before?: (me: Identity, workspaceId: string) => void | Promise<void>;
}

const TX = {
  write: {},
  read: { readOnly: true },
  snapshot: { readOnly: true, isolation: 'repeatable read' },
} satisfies Record<string, TxOptions>;
/** One transaction that can see only this workspace, on behalf of the person who asked. */
export type Within = <T>(tx: keyof typeof TX, work: (db: Db, actor: Actor) => Promise<T>) => Promise<T>;

/** What a handler returns that sent its bytes itself. The reply won't do: waiting for it means waiting until it has arrived. */
export const SENT = { sent: true } as const;
export const Bytes = z.custom<typeof SENT>((value) => value === SENT);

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
        // Apps aren't browsers and bring no cookie, so nobody can be tricked into such a request.
        if (method !== 'GET' && !spec.fromApps && request.headers.origin !== config.APP_ORIGIN) throw new AppError('origin_rejected');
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
        if ((result as unknown) === SENT) return reply;
        const checked = spec.response.safeParse(result);
        if (!checked.success) throw new Error(`Response contract mismatch at ${checked.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
        return reply.code(spec.status ?? 200).send(checked.data);
      },
    });
  }

  function user<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType>(
    method: Method,
    url: string,
    spec: UserSpec<P, Q, B, R>,
    run: (call: UserCall<P, Q, B>) => Promise<z.input<R>>,
  ): void {
    open(method, url, spec, async (call) => {
      const me = await sessions.require(call.request.headers, spec.renews ? (cookie) => void call.reply.header('set-cookie', cookie) : undefined);
      // Tabs share cookies. One left open from another account must not act as the person who signed in since.
      const page = call.request.headers[PAGE_USER];
      if (page !== undefined && page !== me.userId) throw new AppError('unauthenticated');
      return run({ ...call, me });
    });
  }

  /**
   * `path` is relative to one workspace. For requests that carry bytes: those can take minutes, so the handler opens a
   * short transaction where it needs one instead of holding one all the time.
   */
  function transfer<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType>(
    method: Method,
    path: string,
    spec: Omit<WorkspaceSpec<P, Q, B, R>, 'tx'>,
    run: (call: UserCall<P, Q, B> & { within: Within }) => Promise<z.input<R>>,
  ): void {
    user(method, `/api/v1/workspaces/:wid${path}`, spec, async (call) => {
      const id = Id.safeParse((call.request.params as { wid?: string }).wid);
      if (!id.success) throw new AppError('not_found');
      const context = { workspaceId: id.data.toLowerCase(), userId: call.me.userId };
      await spec.before?.(call.me, context.workspaceId);
      const within: Within = (tx, work) =>
        withTenant(
          pool,
          context,
          async (db) => {
            const { role, guest, closed } = await db.one<{ role: Role | null; guest: boolean; closed: 'two_step_required' | 'sso_required' | null }>(sql`SELECT authz.my_role() AS role, authz.am_guest() AS guest, authz.door(${call.me.sessionId}, ${call.me.mfaEnabled}) AS closed`);
            if (!role) throw new AppError('not_found');
            if (closed) throw new AppError(closed);
            if (guest && !openToGuests(method, path)) throw new AppError('forbidden');
            const strict = config.REQUIRE_PRIVILEGED_MFA && role !== 'member' && !call.me.mfaEnabled;
            const needsTwoStep = strict && (await db.one<{ own: boolean }>(sql`SELECT authz.has_password() AS own`)).own;
            return work(db, { ...context, role, requestId: call.request.id, ...(needsTwoStep ? { needsTwoStep } : {}) });
          },
          TX[tx],
        );
      return run({ ...call, within });
    });
  }

  /** The same for everything else: the whole handler is one transaction. */
  function workspace<P extends Schema, Q extends Schema, B extends Schema, R extends z.ZodType>(
    method: Method,
    path: string,
    spec: WorkspaceSpec<P, Q, B, R>,
    run: (call: WorkspaceCall<P, Q, B>) => Promise<z.input<R>>,
  ): void {
    transfer(method, path, spec, ({ within, ...call }) => within(spec.tx ?? (method === 'GET' ? 'read' : 'write'), (db, actor) => run({ ...call, db, actor })));
  }
  return { open, user, transfer, workspace };
}
export type Router = ReturnType<typeof createRouter>;

/**
 * What guests from another company may call. Everything that is not named here is closed to them, so a new page is
 * private until somebody decides otherwise. Which rows they get is decided by the database.
 */
const GUEST_PATHS: Record<string, RegExp> = {
  GET: /^\/(bootstrap|me\/lists|members\/:\w+\/avatar|rooms.*|messages.*|calls.*|drafts|scheduled|unread|files.*|saved|threads|inbox|search|alerts|dms|found|tasks|notes.*)$/,
  POST: /^\/(dms|rooms\/:\w+\/(messages|files|call|notes|tasks|bookmarks)|scheduled|calls\/people.*)$/,
  PUT: /^\/(me\/.*|drafts|messages.*|rooms\/:\w+\/read|inbox.*|calls.*|notes\/:id)$/,
  PATCH: /^\/(me|scheduled.*|messages.*|inbox.*|tasks.*|rooms\/:\w+\/preferences)$/,
  DELETE: /^\/(me\/avatar|members\/:id|rooms\/:\w+\/members\/:uid|messages.*|scheduled.*|files.*|calls.*|notes\/:id|tasks\/:id|bookmarks\/:id)$/,
};
export const openToGuests = (method: string, path: string): boolean => GUEST_PATHS[method]?.test(path) ?? false;

export const isManager = (actor: Actor) => actor.role === 'owner' || actor.role === 'admin';
export function requireManager(actor: Actor): void {
  if (!isManager(actor)) throw new AppError('forbidden');
  if (actor.needsTwoStep) throw new AppError('mfa_required');
}
