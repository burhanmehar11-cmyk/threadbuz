import { Id, Timestamp } from './common.ts';
import { Day } from './reviews.ts';
import { z } from './zod.ts';

const Title = z.string().trim().min(1, 'Give it a title.').max(200);
const Body = z.string().max(100_000, 'This note is too long. Split it into two.');
export const NoteSummary = z.object({ id: Id, roomId: Id, title: z.string(), revision: z.number().int(), createdBy: Id, updatedBy: Id, updatedAt: Timestamp });
export type NoteSummary = z.infer<typeof NoteSummary>;
export const Note = NoteSummary.extend({ body: z.string() });
export type Note = z.infer<typeof Note>;
export const NoteList = z.object({ notes: z.array(NoteSummary) });
export type NoteList = z.infer<typeof NoteList>;
export const CreateNoteInput = z.object({ title: Title, body: Body.default('') });
/** `revision` is the one the change was made on. If there is a newer one, the server refuses and the browser joins both. */
export const UpdateNoteInput = z.object({ title: Title, body: Body, revision: z.number().int().positive() });
export const NoteVersion = z.object({ revision: z.number().int(), title: z.string(), authorId: Id, createdAt: Timestamp });
export const NoteVersions = z.object({ versions: z.array(NoteVersion) });
export type NoteVersions = z.infer<typeof NoteVersions>;

export const Task = z.object({
  id: Id, roomId: Id, list: z.string(), title: z.string(), ownerId: Id.nullable(), dueOn: z.string().nullable(), createdBy: Id, createdAt: Timestamp, doneAt: Timestamp.nullable(), doneBy: Id.nullable(),
  /** The message it came from. `gone` once that was deleted. */
  message: z.object({ id: Id, rootId: Id.nullable(), gone: z.boolean() }).nullable(),
});
export type Task = z.infer<typeof Task>;
export const TaskList = z.object({ tasks: z.array(Task) });
export type TaskList = z.infer<typeof TaskList>;
const TaskTitle = z.string().trim().min(1, 'Say what is to be done.').max(500);
const ListName = z.string().trim().max(60);
export const CreateTaskInput = z.object({ title: TaskTitle, list: ListName.default(''), ownerId: Id.nullable().default(null), dueOn: Day.nullable().default(null), messageId: Id.nullable().default(null) });
export type CreateTaskInput = z.input<typeof CreateTaskInput>;
/** Only what changed. Two people who change different things about a task never undo each other. */
export const UpdateTaskInput = z.object({ title: TaskTitle, list: ListName, ownerId: Id.nullable(), dueOn: Day.nullable(), done: z.boolean() }).partial();
export type UpdateTaskInput = z.input<typeof UpdateTaskInput>;

export const Bookmark = z.object({ id: Id, title: z.string(), url: z.string(), createdBy: Id });
export type Bookmark = z.infer<typeof Bookmark>;
export const BookmarkList = z.object({ bookmarks: z.array(Bookmark) });
export type BookmarkList = z.infer<typeof BookmarkList>;
export const BookmarkInput = z.object({ title: z.string().trim().min(1, 'Give it a name.').max(80), url: z.url({ protocol: /^https?$/, error: 'Use an address that begins with https://.' }).max(2000) });

export const FoundContent = z.object({ notes: z.array(NoteSummary.extend({ excerpt: z.string() })), tasks: z.array(Task) });
export type FoundContent = z.infer<typeof FoundContent>;

/* Joining two changes of one text */
type Hunk = { from: number; to: number; lines: string[] };
const MOST_CELLS = 4_000_000;
/** What was replaced, by lines of the old text. Null if the texts are too different to compare in good time. */
function changes(old: readonly string[], next: readonly string[]): Hunk[] | null {
  let [start, a, b] = [0, old.length, next.length];
  while (start < a && start < b && old[start] === next[start]) start++;
  while (a > start && b > start && old[a - 1] === next[b - 1]) [a, b] = [a - 1, b - 1];
  const [n, m] = [a - start, b - start];
  if (n * m > MOST_CELLS) return null;
  // The length of the longest common part of the two ends, from every pair of lines.
  const common = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) common[i]![j] = old[start + i] === next[start + j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  const hunks: Hunk[] = [];
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && old[start + i] === next[start + j]) {
      [i, j] = [i + 1, j + 1];
      continue;
    }
    const hunk: Hunk = { from: start + i, to: start + i, lines: [] };
    while ((i < n || j < m) && !(i < n && j < m && old[start + i] === next[start + j])) {
      if (j >= m || (i < n && common[i + 1]![j]! >= common[i]![j + 1]!)) hunk.to = start + ++i;
      else hunk.lines.push(next[start + j++]!);
    }
    hunks.push(hunk);
  }
  return hunks;
}
/**
 * Puts together what two people made of the same text. `clean` is false when both changed the same lines. Then the
 * result holds what `prefer` says: one of the two, or both after each other.
 */
export function mergeText(base: string, mine: string, theirs: string, prefer: 'mine' | 'theirs' | 'both' = 'both'): { text: string; clean: boolean } {
  if (mine === theirs || theirs === base) return { text: mine, clean: true };
  if (mine === base) return { text: theirs, clean: true };
  const lines = base.split('\n');
  const [a, b] = [changes(lines, mine.split('\n')), changes(lines, theirs.split('\n'))];
  if (!a || !b) return { text: prefer === 'theirs' ? theirs : prefer === 'mine' ? mine : `${theirs}\n\n${mine}`, clean: false };
  const result: string[] = [];
  let [at, clean] = [0, true];
  while (a.length || b.length) {
    const from = Math.min(a[0]?.from ?? Infinity, b[0]?.from ?? Infinity);
    let to = from;
    const [ours, others]: [Hunk[], Hunk[]] = [[], []];
    // Everything that touches the same lines belongs together. New lines at one place count as such a touch too.
    for (let grew = true; grew; ) {
      grew = false;
      for (const [left, taken, opposite] of [[a, ours, others], [b, others, ours]] as const) {
        while (left[0] && (left[0].from < to || (left[0].from === from && !taken.length && (!opposite.length || left[0].from === opposite[0]!.from)))) {
          const hunk = left.shift()!;
          taken.push(hunk);
          to = Math.max(to, hunk.to);
          grew = true;
        }
      }
    }
    result.push(...lines.slice(at, from));
    /** One side's version of these lines. */
    const version = (hunks: readonly Hunk[]) => {
      const out: string[] = [];
      let position = from;
      for (const hunk of hunks) {
        out.push(...lines.slice(position, hunk.from), ...hunk.lines);
        position = hunk.to;
      }
      return [...out, ...lines.slice(position, to)];
    };
    const [my, their] = [version(ours), version(others)];
    if (!others.length || my.join('\n') === their.join('\n')) result.push(...my);
    else if (!ours.length) result.push(...their);
    // Both only added something here. Nothing is lost by keeping both.
    else if (from === to) result.push(...their, ...my);
    else {
      clean = false;
      result.push(...(prefer === 'mine' ? my : prefer === 'theirs' ? their : [...their, ...my]));
    }
    at = to;
  }
  return { text: [...result, ...lines.slice(at)].join('\n'), clean };
}
