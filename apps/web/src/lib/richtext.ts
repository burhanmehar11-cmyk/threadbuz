/**
 * Bounded message formatting. Input is plain text and output is a tree of known node types, so
 * nothing a person writes can become markup. Work is linear in the length of the message except
 * for marker lookups, which are bounded by the line.
 */
export type Inline =
  | { type: 'text'; text: string }
  | { type: 'bold' | 'italic' | 'strike'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string }
  | { type: 'mention'; userId: string | null; label: string };

export type Block =
  | { type: 'line'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'quote'; lines: Inline[][] }
  | { type: 'list'; items: Inline[][] };

export interface MentionTarget {
  userId: string | null;
  label: string;
}

const MARKERS: readonly (readonly [string, 'bold' | 'italic' | 'strike'])[] = [
  ['**', 'bold'],
  ['*', 'bold'],
  ['_', 'italic'],
  ['~', 'strike'],
];
const WORD = /[\p{L}\p{N}_]/u;
const MAX_DEPTH = 4;

function matchUrl(text: string, at: number): string | null {
  if (!/^https?:\/\//i.test(text.slice(at, at + 8))) return null;
  let end = at;
  while (end < text.length && !/[\s<>"'`]/.test(text[end]!)) end++;
  let url = text.slice(at, end);
  // Trailing punctuation belongs to the sentence, not the address.
  for (;;) {
    const last = url.at(-1)!;
    if (/[.,;:!?*_~]/.test(last)) url = url.slice(0, -1);
    else if (last === ')' && !url.includes('(')) url = url.slice(0, -1);
    else break;
  }
  try {
    const parsed = new URL(url);
    return parsed.hostname && (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? url : null;
  } catch {
    return null;
  }
}

export function parseInline(text: string, mentions: readonly MentionTarget[], depth = 0): Inline[] {
  const out: Inline[] = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push({ type: 'text', text: plain });
    plain = '';
  };
  const targets = depth === 0 ? [...mentions].sort((a, b) => b.label.length - a.label.length) : mentions;
  let i = 0;
  scan: while (i < text.length) {
    const char = text[i]!;
    const before = text[i - 1];
    if (char === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ type: 'code', text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (char === '@' && !(before && WORD.test(before))) {
      for (const target of targets) {
        const after = text[i + 1 + target.label.length];
        if (text.startsWith(target.label, i + 1) && !(after && WORD.test(after))) {
          flush();
          out.push({ type: 'mention', userId: target.userId, label: target.label });
          i += 1 + target.label.length;
          continue scan;
        }
      }
    }
    if ((char === 'h' || char === 'H') && !(before && WORD.test(before))) {
      const url = matchUrl(text, i);
      if (url) {
        flush();
        out.push({ type: 'link', href: url });
        i += url.length;
        continue;
      }
    }
    if (depth < MAX_DEPTH) {
      for (const [marker, type] of MARKERS) {
        if (!text.startsWith(marker, i)) continue;
        const start = i + marker.length;
        // Emphasis hugs its words: "2 * 3 * 4" and snake_case_names stay as written.
        if (!text[start] || /\s/.test(text[start]!) || (before && WORD.test(before))) continue;
        const end = text.indexOf(marker, start + 1);
        if (end < 0 || /\s/.test(text[end - 1]!) || (text[end + marker.length] && WORD.test(text[end + marker.length]!))) continue;
        flush();
        out.push({ type, children: parseInline(text.slice(start, end), targets, depth + 1) });
        i = end + marker.length;
        continue scan;
      }
    }
    plain += char;
    i++;
  }
  flush();
  return out;
}

export function parseMessage(body: string, mentions: readonly MentionTarget[] = []): Block[] {
  const blocks: Block[] = [];
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith('```')) {
      const sameLine = line.length > 6 && line.endsWith('```');
      const end = sameLine ? i : lines.findIndex((other, index) => index > i && other.trimEnd().endsWith('```'));
      if (end >= i) {
        const raw = lines.slice(i, end + 1).join('\n').trimEnd().slice(3, -3);
        blocks.push({ type: 'code', text: raw.replace(/^[a-z0-9+#-]*\n/i, '').replace(/^\n|\n$/g, '') });
        i = end;
        continue;
      }
    }
    if (/^>\s?/.test(line)) {
      const quoted: Inline[][] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) quoted.push(parseInline(lines[i++]!.replace(/^>\s?/, ''), mentions));
      i--;
      blocks.push({ type: 'quote', lines: quoted });
      continue;
    }
    if (/^[•\-*]\s+\S/.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length && /^[•\-*]\s+\S/.test(lines[i]!)) items.push(parseInline(lines[i++]!.replace(/^[•\-*]\s+/, ''), mentions));
      i--;
      blocks.push({ type: 'list', items });
      continue;
    }
    blocks.push({ type: 'line', children: parseInline(line, mentions) });
  }
  return blocks;
}

const words = (parts: readonly Inline[]): string =>
  parts.map((part) => (part.type === 'link' ? part.href : part.type === 'mention' ? `@${part.label}` : 'text' in part ? part.text : words(part.children))).join('');
/** All of a message as somebody reads it, line by line and without the characters that format it. */
export const plainText = (body: string, mentions: readonly MentionTarget[] = []): string =>
  parseMessage(body, mentions)
    .map((block) => (block.type === 'code' ? block.text : block.type === 'line' ? words(block.children) : block.type === 'quote' ? block.lines.map(words).join('\n') : block.items.map((item) => `• ${words(item)}`).join('\n')))
    .join('\n')
    .trim();

/** One line of plain text for previews, notifications and accessible names. */
export function plainPreview(body: string, max = 140): string {
  const text = body.replace(/```/g, '').replace(/(\*\*|[*_~`])(?=\S)|(?<=\S)(\*\*|[*_~`])/g, '').replace(/\s+/g, ' ').trim();
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text;
}

/** One to three emoji and nothing else, shown larger. */
export function isEmojiOnly(body: string): boolean {
  const text = body.trim();
  if (!text || text.length > 40) return false;
  const parts = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((part) => part.segment).filter((part) => part.trim());
  return parts.length <= 3 && parts.every((part) => /\p{Extended_Pictographic}/u.test(part));
}
