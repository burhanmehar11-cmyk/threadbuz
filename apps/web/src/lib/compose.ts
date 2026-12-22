import type { Member } from '@threadbuz/contracts';

export interface Edit {
  text: string;
  start: number;
  end: number;
}

/** Wraps the selection in a marker, or removes the marker when it is already there. */
export function toggleMarker(text: string, start: number, end: number, marker: string): Edit {
  const n = marker.length;
  if (start >= n && text.slice(start - n, start) === marker && text.slice(end, end + n) === marker) {
    return { text: text.slice(0, start - n) + text.slice(start, end) + text.slice(end + n), start: start - n, end: end - n };
  }
  return { text: text.slice(0, start) + marker + text.slice(start, end) + marker + text.slice(end), start: start + n, end: end + n };
}

/** Adds or removes a prefix on every selected line. */
export function togglePrefix(text: string, start: number, end: number, prefix: string): Edit {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const to = text.indexOf('\n', end) < 0 ? text.length : text.indexOf('\n', end);
  const lines = text.slice(from, to).split('\n');
  const remove = lines.every((line) => line.startsWith(prefix));
  const block = lines.map((line) => (remove ? line.slice(prefix.length) : prefix + line)).join('\n');
  const delta = block.length - (to - from);
  const first = remove ? -prefix.length : prefix.length;
  return { text: text.slice(0, from) + block + text.slice(to), start: Math.max(from, start + first), end: end + delta };
}

export interface Trigger {
  kind: 'mention' | 'emoji';
  query: string;
  /** Index of the "@" or ":" character. */
  from: number;
}

/** The "@name" or ":emoji" being typed at the caret, if any. */
export function triggerAt(text: string, caret: number): Trigger | null {
  const before = text.slice(Math.max(0, caret - 40), caret);
  const mention = /(?:^|[\s(])@([^\s@][^@\n]{0,30}|)$/u.exec(before);
  if (mention) return { kind: 'mention', query: mention[1]!, from: caret - mention[1]!.length - 1 };
  const emoji = /(?:^|\s):([a-z_+-][a-z0-9_+-]{1,20})$/i.exec(before);
  if (emoji) return { kind: 'emoji', query: emoji[1]!.toLowerCase(), from: caret - emoji[1]!.length - 1 };
  return null;
}

export const EVERYONE = { userId: null, label: 'channel' } as const;

/** People named with "@Name" in the text. Longest names first, so "Ann Lee" wins over "Ann". */
export function mentionedIds(text: string, members: readonly Member[]): string[] {
  const found = new Set<string>();
  let rest = text;
  for (const member of [...members].sort((a, b) => b.displayName.length - a.displayName.length)) {
    const token = `@${member.displayName}`;
    let at = rest.indexOf(token);
    while (at >= 0) {
      const before = rest[at - 1];
      const after = rest[at + token.length];
      if (!(before && /[\p{L}\p{N}_]/u.test(before)) && !(after && /[\p{L}\p{N}_]/u.test(after))) {
        found.add(member.userId);
        rest = rest.slice(0, at) + ' '.repeat(token.length) + rest.slice(at + token.length);
      }
      at = rest.indexOf(token, at + 1);
    }
  }
  return [...found];
}
