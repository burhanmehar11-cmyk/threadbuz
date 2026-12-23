import type { IncomingHttpHeaders } from 'node:http';
import { AppError } from '../lib/errors.ts';
import type { StaffAuth } from './staff.ts';

/** Who is asking, taken from the server-side session. Nothing here comes from the request body. */
export interface Identity {
  userId: string;
  email: string;
  name: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  sessionId: string;
  sessionCreatedAt: Date;
}

export interface Sessions {
  /** Null when there is no valid session. Only with `onRenewed`, which receives the cookie, a session in use is extended. */
  find: (headers: IncomingHttpHeaders, onRenewed?: (cookie: string) => void) => Promise<Identity | null>;
  /** A valid session with a confirmed address, otherwise an error the client can act on. */
  require: (headers: IncomingHttpHeaders, onRenewed?: (cookie: string) => void) => Promise<Identity>;
}

export function createSessions(auth: StaffAuth): Sessions {
  const find: Sessions['find'] = async (incoming, onRenewed) => {
    if (!incoming.cookie) return null;
    const { headers, response } = await auth.api.getSession({
      headers: new Headers({ cookie: incoming.cookie }),
      query: onRenewed ? {} : { disableRefresh: true },
      returnHeaders: true,
    });
    // The library also answers with an order to delete the cookie of a session it doesn't know. That stays here: the answer
    // to an old request can arrive after the browser received the cookie of its next session, and would delete that one.
    if (!response) return null;
    if (onRenewed) for (const cookie of headers?.getSetCookie() ?? []) onRenewed(cookie);
    const { user, session } = response;
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      emailVerified: user.emailVerified,
      mfaEnabled: user.twoFactorEnabled === true,
      sessionId: session.id,
      sessionCreatedAt: session.createdAt,
    };
  };
  return {
    find,
    async require(headers, onRenewed) {
      const identity = await find(headers, onRenewed);
      if (!identity) throw new AppError('unauthenticated');
      if (!identity.emailVerified) throw new AppError('unverified');
      return identity;
    },
  };
}
