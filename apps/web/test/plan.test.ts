import type { PlanState } from '@threadbuz/contracts';
import { describe, expect, it } from 'vitest';
import { amount, planNotice, span } from '../src/lib/plan.ts';

const now = Date.parse('2026-12-23T12:00:00Z');
const plan = (more: Partial<PlanState>): PlanState => ({ tier: 'trial', state: 'trialing', until: '2027-01-20T12:00:00Z', graceUntil: null, ending: false, ...more });

describe('what the top of the page says about the plan', () => {
  it('stays quiet until something is near, and tells only those who can act', () => {
    expect(planNotice(null, true, now)).toBeNull();
    expect(planNotice(plan({}), true, now)).toBeNull();
    expect(planNotice(plan({ until: '2026-12-26T12:00:00Z' }), true, now)).toMatch(/^The trial ends in 3 days/);
    expect(planNotice(plan({ until: '2026-12-26T12:00:00Z' }), false, now)).toBeNull();
    expect(planNotice(plan({ tier: 'studio', state: 'active', until: '2026-12-24T10:00:00Z' }), true, now)).toBeNull();
    expect(planNotice(plan({ tier: 'studio', state: 'active', until: '2026-12-24T10:00:00Z', ending: true }), true, now)).toMatch(/^Your plan ends within a day/);
    expect(planNotice(plan({ state: 'past_due', graceUntil: '2026-12-30T12:00:00Z' }), true, now)).toContain('Dec 30, 2026');
    for (const manager of [true, false]) expect(planNotice(plan({ state: 'read_only' }), manager, now)).toContain('read-only');
  });
  it('shows amounts as plans count them', () => {
    expect([0, 1000, 250_000_000, 10_000_000_000, 1_550_000_000].map(amount)).toEqual(['0 MB', 'under 0.1 MB', '250 MB', '10 GB', '1.6 GB']);
    expect([null, 0.2, 1, 30, 72].map(span)).toEqual(['–', 'under an hour', '1 hour', '30 hours', '3 days']);
  });
});
