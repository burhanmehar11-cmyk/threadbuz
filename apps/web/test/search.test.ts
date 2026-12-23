import { describe, expect, it } from 'vitest';
import { fold, pieces } from '../src/lib/search.ts';

const hits = (text: string, q: string) => pieces(text, q).filter((piece) => piece.hit).map((piece) => piece.text);
describe('words that were looked for', () => {
  it('compares them as the server does', () => {
    expect([fold('Zoë'), fold('جُمعہ ۲۰۲۶'), fold('جمعه ٢٠٢٦')]).toEqual(['zoe', 'جمعہ 2026', 'جمعہ 2026']);
  });
  it('marks whole words from their beginning', () => {
    expect(hits('Zoë ships on Friday, not friyay.', 'zoe fri')).toEqual(['Zoë', 'Friday', 'friyay']);
    expect(hits('Everyday', 'day')).toEqual([]);
    expect(hits('See v2.1 🎉', '"v2.1" 🎉')).toEqual(['v2', '1', '🎉']);
  });
  it('shows the place of the first one, and loses no text', () => {
    const long = `${'before '.repeat(100)}needle ${'after '.repeat(100)}`;
    const found = pieces(long, 'needle');
    expect(found.map((piece) => piece.text).join('')).toMatch(/^…(before )+needle (after ?)+…$/);
    expect(pieces('a short one', 'short').map((piece) => piece.text).join('')).toBe('a short one');
  });
});
