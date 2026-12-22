import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NEXT, PRIVACY, TODAY } from '../../src/marketing/content/features.ts';
import { RELEASED } from '../../src/marketing/content/released.ts';

const everything = [...TODAY.flatMap((group) => group.items), ...PRIVACY];

describe('what the home page says about today', () => {
  it.each(everything.map((item) => [item.title, item] as const))('“%s” is covered by a test that exists', (_, { proof }) => {
    expect(proof.length).toBeGreaterThan(0);
    for (const { file, test } of proof) {
      const source = readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');
      // The name as it stands in the file, as the title of a test that runs.
      const title = [...source.matchAll(/\b(?:it|test|describe)(\.\w+)?(?:\([^\n]*?\))?\(\s*(['"`])(.*?)\2,/g)].find((match) => match[3] === test);
      expect(title, `“${test}” in ${file}`).toBeDefined();
      expect(title![1] ?? '', `“${test}” in ${file}`).not.toMatch(/skip|todo|fixme/);
    }
  });
  it('says each thing once, and nothing that is still to come', () => {
    const titles = everything.map((item) => item.title);
    expect(new Set(titles).size).toBe(titles.length);
    const said = JSON.stringify(everything.map(({ title, text }) => [title, text]));
    expect(said).not.toMatch(/upload|file|review|approv|reaction|export|call\b|calls\b|video|integration|saved|pin\b|notification sound/i);
    expect(said).not.toMatch(/\b(?:best|fastest|leading|guarantee|unlimited|100 ?%|always available|end-to-end)\b/i);
  });
  it('moves something from “next” to “today” in the same change that releases it', () => {
    const next = NEXT.map((item) => item.title).join(' ');
    expect([/review/i.test(next), /search/i.test(next), /export/i.test(next)]).toEqual([!RELEASED.reviews, !RELEASED.search, !RELEASED.exports]);
  });
});
