import type { Config } from '../config.ts';

export interface Passage {
  id: string;
  who: string;
  text: string;
}
export interface Point {
  text: string;
  /** The passage it comes from. */
  id: string;
}
/** Whoever makes the short answer. It gets only what the person who asks may read, and keeps nothing. */
export interface Assistant {
  /** Millionths of a dollar for a thousand characters. Counted before anything is sent. */
  costPerThousand: number;
  answer: (question: readonly string[], passages: readonly Passage[], signal: AbortSignal) => Promise<Point[]>;
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Words that tend to stand beside what was settled. */
const SETTLED = /\b(decided|agreed|approved|final|deadline|due|launch|deliver|by (mon|tues|wednes|thurs|fri|satur|sun)day)\b|\d{1,2}[:.]\d{2}|\d/i;

/** Works on this server without any model: picks the sentences that say most about what was looked for, in the words of whoever wrote them. */
export const local: Assistant = {
  costPerThousand: 0,
  answer(question, passages) {
    const wanted = question.flatMap(words);
    const ranked = passages.flatMap(({ id, text }, age) =>
      text.split(/(?<=[.!?…])\s+|\n+/).map((sentence) => {
        const has = words(sentence);
        const hits = wanted.filter((word) => has.some((one) => one.startsWith(word))).length;
        return { id, text: sentence.trim(), score: has.length < 3 ? 0 : hits * 3 + (SETTLED.test(sentence) ? 2 : 0) - age * 0.1 - Math.max(0, has.length - 30) * 0.1, hits };
      }),
    );
    const best = new Map<string, (typeof ranked)[number]>();
    for (const one of ranked) if (one.hits && one.score > (best.get(one.id)?.score ?? 0)) best.set(one.id, one);
    return Promise.resolve([...best.values()].sort((a, b) => b.score - a.score).slice(0, 3).map(({ id, text }) => ({ id, text: text.slice(0, 400) })));
  },
};

/** Only a stand-in exists. A paid service would be one more entry here, after the owner's decision. */
export const assistantFor = (config: Pick<Config, 'ASSIST_DRIVER'>): Assistant | null => (config.ASSIST_DRIVER === 'local' ? local : null);
