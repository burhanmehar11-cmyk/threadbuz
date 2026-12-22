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
  /** Null when there is no valid session. `onCookie` receives renewed cookies for a sliding session. */
  find: (headers: IncomingHttpHeaders, onCookie?: (cookie: string) => void) => Promise<Identity | null>;
  /** A valid session with a confirmed address, otherwise an error the client can act on. */
  require: (headers: IncomingHttpHeaders, onCookie?: (cookie: string) => void) => Promise<Identity>;
}

export function createSessions(auth: StaffAuth): Sessions {
  const find: Sessions['find'] = async (incoming, onCookie) => {
    if (!incoming.cookie) return null;
    const { headers, response } = await auth.api.getSession({
      headers: new Headers({ cookie: incoming.cookie }),
      // A socket cannot store a new cookie, so it must not cause one to be issued.
      query: onCookie ? {} : { disableRefresh: true },
      returnHeaders: true,
    });
    if (onCookie) for (const cookie of headers?.getSetCookie() ?? []) onCookie(cookie);
    if (!response) return null;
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
    async require(headers, onCookie) {
      const identity = await find(headers, onCookie);
      if (!identity) throw new AppError('unauthenticated');
      if (!identity.emailVerified) throw new AppError('unverified');
      return identity;
    },
  };
}
