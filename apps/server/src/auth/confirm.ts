import type pg from 'pg';
import { AppError } from '../lib/errors.ts';
import { takeShared } from '../lib/limits.ts';
import type { Identity } from './session.ts';
import type { StaffAuth } from './staff.ts';

const FRESH_MS = 15 * 60_000;
/** Before something that can't be taken back: is it still the person who signed in? */
export function createConfirmation(auth: StaffAuth, authPool: pg.Pool, pool: pg.Pool) {
  return async (me: Identity, password: string | undefined): Promise<void> => {
    const { rows } = await authPool.query<{ password: string | null }>(`SELECT password FROM account WHERE "userId" = $1 AND "providerId" = 'credential'`, [me.userId]);
    const hash = rows[0]?.password;
    if (!hash) {
      if (Date.now() - me.sessionCreatedAt.getTime() > FRESH_MS) throw new AppError('reauth_required');
      return;
    }
    await takeShared(pool, `password:${me.userId}`, 10, 900);
    const { password: passwords } = await auth.$context;
    if (!password || !(await passwords.verify({ hash, password }))) throw new AppError('validation_failed', { fields: { password: 'That isn’t your password.' } });
  };
}
export type Confirmation = ReturnType<typeof createConfirmation>;
