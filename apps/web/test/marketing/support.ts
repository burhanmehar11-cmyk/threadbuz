import { ARTICLES } from '../../src/marketing/content/articles.ts';
import type { Released } from '../../src/marketing/content/released.ts';
import { resolveSettings, type SiteSettings } from '../../src/marketing/settings.ts';

export const TODAY = '2026-12-22';
export const settingsOf = (env: Record<string, string> = {}, given: { today?: string; released?: Released } = {}): SiteSettings => resolveSettings(env, { today: TODAY, ...given }).settings;

/** How a public release would be configured. The amounts are made up for the tests. */
export const LAUNCH = {
  SITE_MODE: 'public', ALLOW_PUBLIC_SIGNUP: 'true', PUBLIC_SITE_ORIGIN: 'https://www.example.com', MARKETING_INDEXABLE: 'true',
  PLAN_PRICES: 'studio=11,agency=22', PRICING_CONFIRMED: 'true', SUPPORT_CONTACT: 'help@example.com',
};
/** The tests decide about the articles themselves, so that publishing or changing a real one never breaks them. */
const withdraw = () => {
  for (const article of Object.values(ARTICLES)) Object.assign(article, { state: 'draft', published: null, updated: null });
};
withdraw();
/** Publishes all articles on one day until the returned function is called. */
export function publishArticles(day: string): () => void {
  for (const article of Object.values(ARTICLES)) Object.assign(article, { state: 'published', published: day });
  return withdraw;
}
