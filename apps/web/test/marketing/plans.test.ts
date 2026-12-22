import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { PLANS } from '@threadbuz/contracts';
import { fitPlans, planRows, summary } from '../../src/marketing/content/plans.ts';
import { planFor, readNeeds } from '../../src/marketing/plan-fit.ts';
import { settingsOf } from './support.ts';

describe('which plan fits', () => {
  const fit = (staff: number, projects: number, reviews: number) => planFor({ staff, projects, reviews }, PLANS)?.id ?? null;
  it.each([
    [5, 5, 100, 'studio'], [6, 5, 100, 'agency'], [5, 6, 100, 'agency'], [5, 5, 101, 'agency'], [15, 20, 400, 'agency'],
    [16, 20, 400, null], [15, 21, 400, null], [15, 20, 401, null], [999_999, 1, 0, null],
    // Small enough for the trial. Its reviews are a total, so it is never the answer to a monthly question.
    [1, 1, 0, 'studio'], [3, 1, 10, 'studio'],
  ])('%i staff, %i projects and %i reviews: %s', (staff, projects, reviews, plan) => {
    expect(fit(staff, projects, reviews)).toBe(plan);
  });
  it('reads whole numbers only', () => {
    expect(readNeeds({ staff: ' 5 ', projects: '05', reviews: '0' })).toEqual({ needs: { staff: 5, projects: 5, reviews: 0 } });
    for (const text of ['', ' ', '-1', '1.5', '1,5', '1e3', 'five', '0x5', '٥', '1000000', '1 000', 'Infinity', 'NaN']) {
      expect(readNeeds({ staff: text, projects: text, reviews: text }), text).toEqual({ wrong: ['staff', 'projects', 'reviews'] });
    }
    expect(readNeeds({ staff: '0', projects: '0', reviews: '0' })).toEqual({ wrong: ['staff', 'projects'] });
  });
  it('names the storage next to each plan, because it is not part of the estimate', () => {
    expect(fitPlans().map(({ id, storage }) => [id, storage])).toEqual([['trial', '250 MB'], ['studio', '10 GB'], ['agency', '50 GB']]);
  });
});

/** The product plan and the amounts stay on the owner's machine, so a fresh copy of the repository skips that comparison. */
const PLAN = new URL('../../../../Slack-Alternative-Claude-Code-Plan.md', import.meta.url);
const LOCAL = new URL('../../../../.env', import.meta.url);

describe('the plans', () => {
  it('allow what the database enforces', () => {
    const sql = readFileSync(new URL('../../../../packages/db/migrations/0002_workspaces_and_chat.sql', import.meta.url), 'utf8');
    const enforced = [...sql.matchAll(/\('(trial|studio|agency)', (\d+), (\d+), (\d+)::bigint, (\d+)\)/g)].map(([, id, ...limits]) => [id, ...limits.map(Number)]);
    expect(PLANS.map((plan) => [plan.id, plan.seats, plan.projects, plan.storageBytes, plan.reviews])).toEqual(enforced);
    expect(sql).toContain(`interval '${PLANS[0]!.days} days'`);
    expect(PLANS.map((plan) => [plan.reviewsPer, plan.days])).toEqual([['total', 14], ['month', null], ['month', null]]);
  });
  it.runIf(existsSync(PLAN))('say what the product plan says, with the amounts of this machine', () => {
    const PLAN_PRICES = existsSync(LOCAL) ? (parseEnv(readFileSync(LOCAL, 'utf8')).PLAN_PRICES ?? '') : '';
    const rows = [...readFileSync(PLAN, 'utf8').matchAll(/^\| (Trial|Studio|Agency)[^|]*\| (\$\d+) \| (\d+) \/ (\d+) \| ([^|]+) \| ([^|]+) \|$/gm)].map((row) => row.slice(1).map((cell) => cell.trim()));
    expect(rows).toHaveLength(3);
    expect(planRows(settingsOf({ PLAN_PRICES }))!.map(({ name, price, limits }) => [name, price.split(' ')[0], ...limits.map(([, value]) => value)])).toEqual(rows);
  });
  it('appear with their amounts, or not at all', () => {
    const hosted = { APP_ORIGIN: 'https://www.example.com', PLAN_PRICES: 'studio=11,agency=22' };
    expect(planRows(settingsOf(hosted))).toBeNull();
    expect(summary(settingsOf(hosted))).toBeNull();
    const confirmed = settingsOf({ ...hosted, PRICING_CONFIRMED: 'true' });
    expect(planRows(confirmed)!.map((plan) => plan.price)).toEqual(['$0 for 14 days', '$11 per month', '$22 per month']);
    expect(planRows(confirmed)!.map((plan) => plan.limits.map(([, value]) => value))).toEqual([['3', '1', '250 MB', '10 total'], ['5', '5', '10 GB', '100 per month'], ['15', '20', '50 GB', '400 per month']]);
    expect(summary(confirmed)).toBe('Start with a 14-day trial. Studio is $11 a month and Agency is $22 a month per workspace.');
  });
});
