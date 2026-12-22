import { describe, expect, it } from 'vitest';
import { resolveSettings, type SettingsError } from '../../src/marketing/settings.ts';
import { LAUNCH, settingsOf, TODAY } from './support.ts';

const problemsOf = (env: Record<string, string>): string[] => {
  try {
    resolveSettings(env, { today: TODAY });
    return [];
  } catch (error) {
    return (error as SettingsError).problems;
  }
};
const HOSTED = 'https://www.example.com';

describe('without any setting', () => {
  it('shows a preview for this machine and offers only the demo', () => {
    expect(settingsOf()).toMatchObject({ mode: 'preview', origin: 'http://localhost:3000', review: true, signin: false, signup: false, pricing: 'hidden', prices: null, indexable: false, analytics: 'off', support: null });
  });
});

describe('access', () => {
  it('opens one door at a time', () => {
    expect(settingsOf({ SITE_MODE: 'pilot' })).toMatchObject({ signin: true, signup: false });
    expect(settingsOf({ SITE_MODE: 'pilot', ALLOW_PUBLIC_SIGNUP: 'true' })).toMatchObject({ signin: true, signup: false });
    expect(settingsOf({ SITE_MODE: 'preview', ALLOW_PUBLIC_SIGNUP: 'true' })).toMatchObject({ signin: false, signup: false });
    expect(settingsOf({ SITE_MODE: 'public', ALLOW_PUBLIC_SIGNUP: 'true' })).toMatchObject({ signin: true, signup: true });
  });
  it('explains a public site that doesn’t accept sign-ups', () => {
    const { settings, notes } = resolveSettings({ SITE_MODE: 'public' }, { today: TODAY });
    expect(settings.signup).toBe(false);
    expect(notes.join()).toContain('ALLOW_PUBLIC_SIGNUP');
  });
  it.each([[{ SITE_MODE: 'live' }], [{ ALLOW_PUBLIC_SIGNUP: 'yes' }], [{ PRICING_CONFIRMED: '1' }], [{ MARKETING_INDEXABLE: 'TRUE' }]])('refuses %o instead of guessing', (env) => {
    expect(problemsOf(env)).toHaveLength(1);
  });
});

describe('prices', () => {
  const PLAN_PRICES = 'studio=11,agency=22';
  it('are a labelled proposal on this machine and stay out of every other build until confirmed', () => {
    expect(settingsOf({ PLAN_PRICES })).toMatchObject({ pricing: 'proposed', prices: { amounts: { trial: 0, studio: 11, agency: 22 } } });
    expect(settingsOf({ PLAN_PRICES, APP_ORIGIN: HOSTED })).toMatchObject({ pricing: 'hidden', prices: null });
    expect(settingsOf({ PLAN_PRICES, APP_ORIGIN: HOSTED, PRICING_CONFIRMED: 'true' })).toMatchObject({ pricing: 'confirmed', prices: { currency: 'USD', interval: 'month' } });
  });
  it('can’t be confirmed without amounts, or be written in another way', () => {
    expect(problemsOf({ PRICING_CONFIRMED: 'true' }).join()).toContain('PLAN_PRICES');
    for (const text of ['11,22', 'studio=11', 'studio=11,agency=0', 'studio=11.5,agency=22', 'studio=11,agency=22,team=33', 'studio=eleven,agency=22', 'studio=-1,agency=22']) expect(problemsOf({ PLAN_PRICES: text }), text).toHaveLength(1);
  });
});

describe('the public address', () => {
  it('comes from its own setting first', () => {
    expect(settingsOf({ APP_ORIGIN: 'https://app.example.com' }).origin).toBe('https://app.example.com');
    expect(settingsOf({ APP_ORIGIN: 'https://app.example.com', PUBLIC_SITE_ORIGIN: HOSTED }).origin).toBe(HOSTED);
  });
  it.each(['example.com', 'https://example.com/', 'https://example.com/site', 'ftp://example.com', 'http://example.com', 'https://user@example.com', 'https://Example.com', 'https://example.com?x=1'])('refuses %s', (origin) => {
    expect(problemsOf({ PUBLIC_SITE_ORIGIN: origin })).not.toEqual([]);
  });
  it.each(['http://localhost:3000', 'http://127.0.0.1:8080', 'http://[::1]:3000', 'http://threadbuz.localhost:3000'])('treats %s as this machine', (origin) => {
    expect(settingsOf({ PUBLIC_SITE_ORIGIN: origin }).review).toBe(true);
  });
  it('treats every other address as a release', () => {
    expect(settingsOf({ PUBLIC_SITE_ORIGIN: 'https://localhost.example.com' }).review).toBe(false);
  });
});

describe('search engines', () => {
  it('may list a launched site with an address its owner set', () => {
    expect(settingsOf(LAUNCH)).toMatchObject({ indexable: true, signup: true, pricing: 'confirmed', support: 'help@example.com' });
  });
  it.each([
    ['no address', { PUBLIC_SITE_ORIGIN: '', APP_ORIGIN: HOSTED }],
    ['an address on this machine', { PUBLIC_SITE_ORIGIN: 'http://localhost:3000' }],
    ['plain http', { PUBLIC_SITE_ORIGIN: 'http://www.example.com' }],
    ['a preview', { SITE_MODE: 'preview' }],
  ])('are kept out with %s', (_, change) => {
    expect(problemsOf({ ...LAUNCH, ...change })).not.toEqual([]);
  });
});

describe('counting and contact', () => {
  it('counts on this machine only', () => {
    expect(settingsOf({ MARKETING_ANALYTICS: 'test' }).analytics).toBe('test');
    expect(problemsOf({ MARKETING_ANALYTICS: 'test', APP_ORIGIN: HOSTED })).toHaveLength(1);
    expect(problemsOf({ MARKETING_ANALYTICS: 'on' })).toHaveLength(1);
  });
  it('takes an email address or a secure page', () => {
    for (const support of ['help@example.com', 'https://example.com/help']) expect(settingsOf({ SUPPORT_CONTACT: support }).support).toBe(support);
    for (const support of ['help', 'http://example.com', 'javascript:alert(1)', 'mailto:help@example.com', 'a b@example.com']) expect(problemsOf({ SUPPORT_CONTACT: support }), support).toHaveLength(1);
  });
});
