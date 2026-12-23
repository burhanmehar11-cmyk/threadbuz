import { searchTerms } from '@threadbuz/contracts';

const LETTERS: Record<string, string> = { ي: 'ی', ى: 'ی', ك: 'ک', ه: 'ہ' };
/** The form in which the server compares words: no accents, one case, one way to write a letter or a digit. */
export const fold = (text: string): string =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}|[\u0640\u200b-\u200f]/gu, '')
    .replace(/[يىكه]/g, (letter) => LETTERS[letter]!)
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0));

const WORD = /[\p{L}\p{M}\p{N}]+|\p{Extended_Pictographic}/gu;
export interface Piece {
  text: string;
  hit: boolean;
}
/** A text in pieces, with the words somebody looked for. Long texts start shortly before the first of them. */
export function pieces(text: string, q: string, max = 260): Piece[] {
  const wanted = searchTerms(q).flatMap((term) => [...term.matchAll(WORD)].map(([word]) => fold(word))).filter(Boolean);
  const hits = [...text.matchAll(WORD)].filter(([word]) => wanted.some((start) => fold(word).startsWith(start)));
  const first = hits[0]?.index ?? 0;
  const from = first > max / 2 ? text.lastIndexOf(' ', first - 50) + 1 : 0;
  const to = text.length > from + max ? Math.max(text.lastIndexOf(' ', from + max), from + max / 2) : text.length;
  const found: Piece[] = from ? [{ text: '…', hit: false }] : [];
  let at = from;
  for (const { 0: word, index } of hits) {
    if (index + word.length > to) break;
    if (index > at) found.push({ text: text.slice(at, index), hit: false });
    found.push({ text: word, hit: true });
    at = index + word.length;
  }
  if (at < to) found.push({ text: text.slice(at, to), hit: false });
  if (to < text.length) found.push({ text: '…', hit: false });
  return found;
}
