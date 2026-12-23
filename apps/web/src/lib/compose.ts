import type { Member } from '@threadbuz/contracts';
import { parseMessage, type Inline, type MentionTarget } from './richtext.ts';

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
  kind: 'mention' | 'emoji' | 'command';
  query: string;
  /** Index of the "@", ":" or "/" character. */
  from: number;
}

/** The "@name" or ":emoji" being typed at the caret, if any. */
export function triggerAt(text: string, caret: number): Trigger | null {
  const command = /^\/([a-z][a-z0-9-]*|)$/i.exec(text.slice(0, Math.min(caret, 40)));
  if (command) return { kind: 'command', query: command[1]!.toLowerCase(), from: 0 };
  const before = text.slice(Math.max(0, caret - 40), caret);
  const mention = /(?:^|[\s(])@([^\s@][^@\n]{0,30}|)$/u.exec(before);
  if (mention) return { kind: 'mention', query: mention[1]!, from: caret - mention[1]!.length - 1 };
  const emoji = /(?:^|\s):([a-z_+-][a-z0-9_+-]{1,20})$/i.exec(before);
  if (emoji) return { kind: 'emoji', query: emoji[1]!.toLowerCase(), from: caret - emoji[1]!.length - 1 };
  return null;
}

export const EVERYONE = { userId: null, label: 'channel' } as const;

/**
 * Whom a text names, read the way it is shown later: the longest name wins, and an example in code names nobody.
 * Where two people have the same name, both are meant.
 */
export function mentionsIn(text: string, members: readonly Member[]): MentionTarget[] {
  const targets: MentionTarget[] = [...members.map(({ userId, displayName }) => ({ userId, label: displayName })), EVERYONE];
  const labels = new Set<string>();
  const visit = (parts: readonly Inline[]) => {
    for (const part of parts) {
      if (part.type === 'mention') labels.add(part.label);
      else if ('children' in part) visit(part.children);
    }
  };
  for (const block of parseMessage(text, targets)) {
    if (block.type === 'line') visit(block.children);
    else if (block.type !== 'code') (block.type === 'quote' ? block.lines : block.items).forEach(visit);
  }
  return targets.filter((target) => labels.has(target.label));
}
/** The same for a request to the server. */
export function named(text: string, members: readonly Member[]): { mentionIds: string[]; mentionEveryone: boolean } {
  const mentions = mentionsIn(text, members);
  return { mentionIds: mentions.flatMap((mention) => mention.userId ?? []).slice(0, 50), mentionEveryone: mentions.some((mention) => mention.userId === null) };
}
