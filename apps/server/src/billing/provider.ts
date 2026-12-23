import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Config } from '../config.ts';

/** What a payment provider's message means for a workspace, whatever the provider calls it. */
export interface BillingEvent {
  id: string;
  at: Date;
  /** `ending`: canceled, but paid until the end of the period. `canceled`: over now, also after a full refund. */
  kind: 'active' | 'past_due' | 'ending' | 'canceled' | 'ignored';
  workspaceId: string;
  tier: 'studio' | 'agency' | null;
  until: Date | null;
  customer: string;
  subscription: string;
}
export interface BillingProvider {
  name: string;
  /** Null when the message isn't the provider's, was changed on the way, or is too old. */
  read: (raw: Buffer, signature: string | undefined, now?: number) => BillingEvent | null;
}

/** A message that somebody recorded can't be sent again later than this. */
const TOLERANCE_S = 300;
const signed = (secret: string, time: string, raw: Buffer) => createHmac('sha256', secret).update(`${time}.`).update(raw).digest();
/** What the stand-in provider of the tests puts in its header. */
export const signFixture = (secret: string, raw: string, seconds = Math.floor(Date.now() / 1000)): string => `t=${seconds},v1=${signed(secret, String(seconds), Buffer.from(raw)).toString('hex')}`;

const FixtureEvent = z.object({
  id: z.string().min(1).max(200),
  type: z.string(),
  created: z.iso.datetime(),
  data: z.object({ workspace: z.uuid(), price: z.string().optional(), period_end: z.iso.datetime().optional(), customer: z.string().max(200), subscription: z.string().max(200) }),
});
const KIND: Record<string, BillingEvent['kind']> = {
  'subscription.created': 'active', 'subscription.updated': 'active', 'payment.succeeded': 'active', 'payment.failed': 'past_due',
  'subscription.canceling': 'ending', 'subscription.canceled': 'canceled', 'payment.refunded': 'canceled',
};
/** Which plan a price buys is decided here. A plan's name in a message counts for nothing. */
const TIER: Record<string, 'studio' | 'agency'> = { price_studio_test: 'studio', price_agency_test: 'agency' };

/** Speaks the way payment providers do, without one. Hosted servers refuse to start with it. */
const fixture = (secret: string): BillingProvider => ({
  name: 'fixture',
  read(raw, signature, now = Date.now()) {
    const [, time, given] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(signature ?? '') ?? [];
    if (!time || !given || Math.abs(now / 1000 - Number(time)) > TOLERANCE_S) return null;
    if (!timingSafeEqual(signed(secret, time, raw), Buffer.from(given, 'hex'))) return null;
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      return null;
    }
    const parsed = FixtureEvent.safeParse(body);
    if (!parsed.success) return null;
    const { id, type, created, data } = parsed.data;
    return {
      id, at: new Date(created), kind: KIND[type] ?? 'ignored', workspaceId: data.workspace, tier: TIER[data.price ?? ''] ?? null,
      until: data.period_end ? new Date(data.period_end) : null, customer: data.customer, subscription: data.subscription,
    };
  },
});

/** Null while plans are granted by hand. A real provider is another function like the one above. */
export const createBilling = (config: Config): BillingProvider | null => (config.BILLING_DRIVER === 'fixture' && config.BILLING_WEBHOOK_SECRET ? fixture(config.BILLING_WEBHOOK_SECRET) : null);
