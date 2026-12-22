import { PlanPrices, SiteMode } from '@threadbuz/contracts';
import { RELEASED, type Released } from './content/released.ts';

/** Everything that decides what the public pages show. Fixed when they are built, so no address or browser can change it. */
export interface SiteSettings {
  mode: SiteMode;
  /** Used in canonical links, link previews and the sitemap. */
  origin: string;
  /** Built for this machine. Shows drafts, unfinished templates and proposed prices, all labelled. Never released. */
  review: boolean;
  signin: boolean;
  signup: boolean;
  pricing: 'hidden' | 'proposed' | 'confirmed';
  prices: PlanPrices | null;
  indexable: boolean;
  analytics: 'off' | 'test';
  /** Where people can ask for help. An email address or an https page. */
  support: string | null;
  released: Released;
  /** The day of the build, as YYYY-MM-DD. */
  today: string;
}

export class SettingsError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`The public site can’t be built:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.name = 'SettingsError';
    this.problems = problems;
  }
}

type Env = Record<string, string | undefined>;
export interface Given {
  today: string;
  /** For tests of a later release. The environment has no say in what has been finished. */
  released?: Released;
}

export const isLocalOrigin = (origin: string): boolean => {
  const host = URL.parse(origin)?.hostname ?? '';
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
};

/** Two whole US dollar amounts per month, written as `studio=…,agency=…`. */
function readPrices(value: string): PlanPrices | null {
  const amounts = Object.fromEntries(value.split(',').map((part) => part.split('=').map((side) => side.trim())));
  const parsed = PlanPrices.safeParse({ currency: 'USD', interval: 'month', amounts: { trial: 0, studio: Number(amounts.studio), agency: Number(amounts.agency) } });
  return parsed.success && Object.keys(amounts).length === 2 ? parsed.data : null;
}

export function resolveSettings(env: Env, { today, released = RELEASED }: Given): { settings: SiteSettings; notes: string[] } {
  const problems: string[] = [];
  const notes: string[] = [];
  const read = (key: string) => env[key]?.trim() || undefined;
  const flag = (key: string) => {
    const value = read(key) ?? 'false';
    if (value !== 'true' && value !== 'false') problems.push(`${key} is either true or false.`);
    return value === 'true';
  };

  const mode = SiteMode.safeParse(read('SITE_MODE') ?? 'preview').data;
  if (!mode) problems.push('SITE_MODE is preview, pilot or public.');
  const signupOpen = flag('ALLOW_PUBLIC_SIGNUP');
  const confirmed = flag('PRICING_CONFIRMED');
  const indexable = flag('MARKETING_INDEXABLE');

  const origin = read('PUBLIC_SITE_ORIGIN') ?? read('APP_ORIGIN') ?? 'http://localhost:3000';
  const url = URL.parse(origin);
  if (!url || url.origin !== origin || !/^https?:$/.test(url.protocol)) problems.push('PUBLIC_SITE_ORIGIN is an address such as https://example.com, without a path or a final slash.');
  const review = isLocalOrigin(origin);
  if (url && !review && url.protocol !== 'https:') problems.push('PUBLIC_SITE_ORIGIN must use https outside this machine.');

  if (indexable) {
    if (!read('PUBLIC_SITE_ORIGIN')) problems.push('MARKETING_INDEXABLE=true needs PUBLIC_SITE_ORIGIN, the https address you own.');
    else if (review) problems.push('MARKETING_INDEXABLE=true can’t be used with an address on this machine.');
    if (mode === 'preview') problems.push('MARKETING_INDEXABLE=true can’t be used with SITE_MODE=preview.');
  }
  const given = read('PLAN_PRICES');
  const prices = given ? readPrices(given) : null;
  if (given && !prices) problems.push('PLAN_PRICES is written as studio=…,agency=… with whole US dollars per month.');
  if (confirmed && !given) problems.push('PRICING_CONFIRMED=true needs the approved amounts in PLAN_PRICES.');
  if (mode === 'public' && !signupOpen) notes.push('SITE_MODE is public but ALLOW_PUBLIC_SIGNUP is not true, so the pages offer signing in and the demo, not signing up.');

  const analytics = read('MARKETING_ANALYTICS') ?? 'off';
  if (analytics !== 'off' && analytics !== 'test') problems.push('MARKETING_ANALYTICS is off or test.');
  if (analytics === 'test' && !review) problems.push('MARKETING_ANALYTICS=test only works on this machine.');

  const support = read('SUPPORT_CONTACT') ?? null;
  if (support && !/^[^\s@/:]+@[^\s@/:]+\.[a-z]{2,}$/i.test(support) && URL.parse(support)?.protocol !== 'https:') problems.push('SUPPORT_CONTACT is an email address or an https address.');
  if (problems.length || !mode) throw new SettingsError(problems);

  return {
    notes,
    settings: {
      mode,
      origin,
      review,
      signin: mode !== 'preview',
      signup: mode === 'public' && signupOpen,
      pricing: !prices ? 'hidden' : confirmed ? 'confirmed' : review ? 'proposed' : 'hidden',
      prices: confirmed || review ? prices : null,
      indexable,
      analytics: analytics as SiteSettings['analytics'],
      support,
      released,
      today,
    },
  };
}
