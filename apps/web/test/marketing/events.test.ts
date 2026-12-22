import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserEvent, Destination, EVENT_MAX_BYTES, Placement, RouteKey } from '@threadbuz/contracts';
import { completionText, summarise } from '../../src/marketing/analytics/report.ts';
import { arrivedFrom, reportTo, track } from '../../src/marketing/analytics/track.ts';

const VALID: BrowserEvent[] = [
  { name: 'marketing_view', route: 'home' },
  { name: 'cta_click', route: 'home', placement: 'hero', destination: 'demo' },
  { name: 'demo_start', source: 'home' },
  { name: 'demo_revision', source: 'comparison' },
  { name: 'demo_complete', branch: 'direct' },
  { name: 'plan_estimate', result: 'none' },
  { name: 'checklist_complete', checklist: 'client_approval' },
];

describe('an event', () => {
  it('is one of a fixed list of values', () => {
    for (const event of VALID) expect(BrowserEvent.parse(event)).toEqual(event);
  });
  it.each([
    ['a client’s decision', { name: 'first_client_decision' }],
    ['a created workspace', { name: 'workspace_created' }],
    ['an approval by another name', { name: 'approval', version: 2 }],
    ['an address', { name: 'marketing_view', route: '/pricing?ref=x' }],
    ['a detail nobody asked for', { name: 'demo_complete', branch: 'direct', caption: 'Sola arrives Friday.' }],
    ['an email address', { name: 'marketing_view', route: 'home', email: 'someone@example.com' }],
    ['fields of another event', { name: 'demo_start', branch: 'direct' }],
    ['a missing detail', { name: 'cta_click', route: 'home', placement: 'hero' }],
    ['an unknown place', { name: 'cta_click', route: 'home', placement: 'popup', destination: 'demo' }],
    ['a list', [{ name: 'marketing_view', route: 'home' }]],
  ])('can’t carry %s', (_, event) => {
    expect(BrowserEvent.safeParse(event).success).toBe(false);
  });
  it('always fits the size limit', () => {
    const longest = (values: readonly string[]) => values.toSorted((a, b) => b.length - a.length)[0]!;
    const largest = BrowserEvent.parse({ name: 'cta_click', route: longest(RouteKey.options), placement: longest(Placement.options), destination: longest(Destination.options) });
    expect(JSON.stringify(largest).length).toBeLessThan(EVENT_MAX_BYTES);
  });
});

describe('counting', () => {
  afterEach(() => reportTo(null));
  it('does nothing at all by default', () => {
    const calls = vi.spyOn(globalThis, 'fetch');
    for (const event of VALID) track(event);
    expect(calls).not.toHaveBeenCalled();
    calls.mockRestore();
  });
  it('never breaks a page when it fails', () => {
    reportTo(() => {
      throw new Error('offline');
    });
    expect(() => track(VALID[0]!)).not.toThrow();
  });
  it('remembers the kind of page before this one, on this site only', () => {
    const from = (referrer: string) => arrivedFrom(referrer, 'https://www.example.com');
    expect([from('https://www.example.com/compare/slack?utm=1#x'), from('https://www.example.com/'), from('https://other.example/pricing'), from('not an address'), from('')]).toEqual(['comparison', 'home', 'direct', 'direct', 'direct']);
  });
});

describe('the report', () => {
  const times = (count: number, event: BrowserEvent) => Array.from({ length: count }, () => event);
  it('counts ten starts, two direct and four revised endings as 60%', () => {
    const report = summarise([
      ...times(10, { name: 'demo_start', source: 'home' }), ...times(5, { name: 'demo_revision', source: 'home' }),
      ...times(2, { name: 'demo_complete', branch: 'direct' }), ...times(4, { name: 'demo_complete', branch: 'revised' }),
    ]);
    expect(report).toMatchObject({ starts: 10, revisions: 5, direct: 2, revised: 4, completion: 0.6 });
    expect(completionText(report)).toBe('60%');
  });
  it('has no rate without a start', () => {
    expect(completionText(summarise([]))).toBe('No starts yet');
    expect(completionText(summarise([{ name: 'demo_start', source: 'direct' }]))).toBe('0%');
  });
  it('keeps clicks apart from sign-ups', () => {
    const report = summarise([
      { name: 'cta_click', route: 'home', placement: 'hero', destination: 'start' }, { name: 'cta_click', route: 'pricing', placement: 'pricing', destination: 'demo' },
      { name: 'cta_click', route: 'home', placement: 'hero', destination: 'pricing' }, { name: 'plan_estimate', result: 'studio' },
    ]);
    expect(report).toMatchObject({ workspaceStarts: 1, pricingActions: 2, estimates: 1 });
    expect(Object.keys(report)).not.toContain('signups');
  });
});
