import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Config } from '../config.ts';
import { AppError } from '../lib/errors.ts';
import { createBilling } from './provider.ts';

/**
 * Where a payment provider reports. Nobody is signed in here: the signature over the exact bytes is what counts. Coming
 * back from a payment page changes nothing, only this does.
 */
export async function billingRoutes(app: FastifyInstance, { config, pool }: { config: Config; pool: pg.Pool }): Promise<void> {
  const provider = createBilling(config);
  if (!provider) return;
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 65_536 }, (_request, body, done) => done(null, body));
    scope.post('/api/billing/webhook', async (request) => {
      const header = request.headers['x-billing-signature'];
      const event = Buffer.isBuffer(request.body) ? provider.read(request.body, typeof header === 'string' ? header : undefined) : null;
      if (!event) throw new AppError('bad_request');
      if (event.kind === 'ignored') return { outcome: 'ignored' };
      const { rows } = await pool.query<{ outcome: string }>('SELECT authz.apply_billing($1, $2, $3, $4, $5, $6, $7, $8, $9) AS outcome', [
        provider.name, event.id, event.kind, event.at, event.workspaceId, event.tier, event.until, event.customer, event.subscription,
      ]);
      const { outcome } = rows[0]!;
      if (outcome === 'unknown') request.log.warn({ provider: provider.name, kind: event.kind }, 'a payment message belongs to no workspace');
      // Anything but an error tells the provider to stop repeating it. What wasn't understood is kept for the operator.
      return { outcome };
    });
  });
}
