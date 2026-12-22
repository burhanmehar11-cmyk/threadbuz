/**
 * Three releases of the public pages for the browser tests: a review on this machine, an invitation-only host, and a
 * launch with everything open. Amounts, addresses and dates are made up.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { RELEASED } from '../src/marketing/content/released.ts';
import { buildSite, type BuildOptions } from './build.ts';

const TODAY = '2026-12-22';
const PLAN_PRICES = 'studio=11,agency=22';
/** Stands in for the day somebody publishes the articles. */
const published: Plugin = {
  name: 'variants:published',
  enforce: 'pre',
  load(id) {
    const [file, query] = id.split('?');
    if (query !== 'raw' || !file!.includes('/content/articles/')) return null;
    return `export default ${JSON.stringify(readFileSync(file!, 'utf8').replace(/^state: draft\npublished:$/m, `state: published\npublished: ${TODAY}`))}`;
  },
};
export const VARIANTS = {
  local: { env: { PUBLIC_SITE_ORIGIN: 'http://127.0.0.1:3192', MARKETING_ANALYTICS: 'test', PLAN_PRICES } },
  pilot: { env: { PUBLIC_SITE_ORIGIN: 'https://pilot.example.com', SITE_MODE: 'pilot', PLAN_PRICES } },
  launch: {
    env: {
      PUBLIC_SITE_ORIGIN: 'https://www.example.com', SITE_MODE: 'public', ALLOW_PUBLIC_SIGNUP: 'true', MARKETING_INDEXABLE: 'true', PLAN_PRICES, PRICING_CONFIRMED: 'true',
      SUPPORT_CONTACT: 'help@example.com',
    },
    released: { ...RELEASED, reviews: true, entitlements: true },
    plugins: [published],
  },
} satisfies Record<string, Partial<BuildOptions>>;
export type Variant = keyof typeof VARIANTS;

export const variantDir = (name: string): string => fileURLToPath(new URL(`../node_modules/.variants/${name}`, import.meta.url));

if (import.meta.main) {
  await Promise.all(Object.entries(VARIANTS).map(([name, options]) => buildSite({ today: TODAY, out: variantDir(name), ...options })));
  console.log(`${Object.keys(VARIANTS).length} releases built in ${path.dirname(variantDir('x'))}`);
}
