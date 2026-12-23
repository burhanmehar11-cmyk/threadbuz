import { LIMITS, normalizeRoomName, type ImportMessage } from '@threadbuz/contracts';
import type { Packed } from './unzip.ts';

export interface SlackChannel {
  id: string;
  name: string;
  topic: string;
  archived: boolean;
  /** Addresses of the people in it, to find those who are here already. They don't leave this browser. */
  emails: string[];
  days: Packed[];
}
export interface SlackExport {
  channels: SlackChannel[];
  names: ReadonlyMap<string, string>;
  /** Private channels and direct messages in the file. They stay out. */
  leftOut: number;
}
type Json = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const record = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(record) : []);
const parse = async (entry: Packed | undefined): Promise<Json[]> => {
  if (!entry) return [];
  try {
    return list(JSON.parse(await entry.text()));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`${entry.name} in this export can’t be read.`, { cause: error });
    throw error;
  }
};

/** What an export holds, before anything is sent anywhere. */
export async function readExport(entries: readonly Packed[]): Promise<SlackExport> {
  const find = (name: string) => entries.find((entry) => entry.name === name);
  if (!find('channels.json') || !find('users.json')) throw new Error('This doesn’t look like a Slack export. It should contain channels.json and users.json.');
  const users = await parse(find('users.json'));
  const nameOf = (user: Json) => {
    const profile = record(user.profile);
    return (text(profile.display_name) || text(profile.real_name) || text(user.real_name) || text(user.name) || 'Unknown').trim().slice(0, 80) || 'Unknown';
  };
  const emails = new Map(users.map((user) => [text(user.id), text(record(user.profile).email).toLowerCase()]));
  const channels = (await parse(find('channels.json'))).map((channel): SlackChannel => ({
    id: text(channel.id),
    name: text(channel.name),
    topic: text(record(channel.topic).value).slice(0, 250),
    archived: channel.is_archived === true,
    emails: (Array.isArray(channel.members) ? channel.members : []).map((id) => emails.get(text(id)) ?? '').filter(Boolean),
    days: entries.filter((entry) => entry.name.startsWith(`${text(channel.name)}/`) && /\/\d{4}-\d\d-\d\d\.json$/.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name)),
  }));
  let leftOut = 0;
  for (const name of ['groups.json', 'dms.json', 'mpims.json']) leftOut += (await parse(find(name))).length;
  return { channels: channels.filter((channel) => channel.id && channel.name), names: new Map(users.map((user) => [text(user.id), nameOf(user)])), leftOut };
}
export const roomNameOf = (channel: SlackChannel): string => normalizeRoomName(channel.name) || `channel-${channel.id.toLowerCase()}`;

/** Slack's own marks as plain words. Nobody is notified by an old message. */
export function plain(raw: string, names: ReadonlyMap<string, string>): string {
  return raw
    .replace(/<([^<>\n]+)>/g, (_, inner: string) => {
      const [target = '', label] = inner.split('|');
      if (target.startsWith('@')) return `@${label ?? names.get(target.slice(1)) ?? 'somebody'}`;
      if (target.startsWith('#')) return `#${label ?? 'channel'}`;
      if (target.startsWith('!')) return `@${(label ?? target.slice(1).split('^')[0] ?? '').replace(/^@/, '')}`;
      const address = target.replace(/^mailto:/, '');
      return label && label !== address && label !== target ? `${label} (${address})` : address;
    })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** Joining, leaving, renaming and the like say nothing that somebody would look for later. */
const SPOKEN = new Set(['', 'thread_broadcast', 'me_message', 'bot_message', 'file_share', 'file_comment']);
/** One day of one channel. `skipped` counts lines without words. */
export async function readDay(day: Packed, names: ReadonlyMap<string, string>): Promise<{ messages: ImportMessage[]; skipped: number }> {
  const messages: ImportMessage[] = [];
  let skipped = 0;
  for (const item of await parse(day)) {
    const ts = text(item.ts);
    const at = new Date(Number(ts) * 1000);
    const files = list(item.files).map((file) => text(file.name) || text(file.title)).filter(Boolean);
    const words = plain(text(item.text), names).trim();
    const body = [words, ...files.map((name) => `[File not imported: ${name}]`)].filter(Boolean).join('\n');
    if (!/^\d+\.\d+$/.test(ts) || Number.isNaN(at.getTime()) || !SPOKEN.has(text(item.subtype)) || !body) {
      skipped++;
      continue;
    }
    const author = (names.get(text(item.user)) ?? (text(record(item.user_profile).real_name) || text(item.username) || 'Unknown')).trim().slice(0, 80) || 'Unknown';
    const thread = text(item.thread_ts);
    // Somebody may have written more than fits into one message here.
    for (let part = 0, rest = body; rest; part++) {
      const cut = rest.length <= LIMITS.messageChars ? rest.length : Math.max(rest.lastIndexOf('\n', LIMITS.messageChars), rest.lastIndexOf(' ', LIMITS.messageChars), LIMITS.messageChars / 2);
      const piece = rest.slice(0, cut).trim();
      rest = rest.slice(cut).trim();
      if (piece) messages.push({ key: part ? `${ts}#${part}` : ts, thread: thread && thread !== ts ? thread : null, author, text: piece, at: at.toISOString() });
    }
  }
  return { messages: messages.sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true })), skipped };
}
