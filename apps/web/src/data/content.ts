import { mergeText, type BookmarkList, type FoundContent, type Note, type NoteList, type NoteVersions, type TaskList } from '@threadbuz/contracts';
import { queryOptions } from '@tanstack/react-query';
import { Store } from '../lib/store.ts';
import { isCode, messageOf, type Api } from './api.ts';
import { listsKey } from './lists.ts';
import type { WorkspaceStore } from './workspace.ts';

const inRoom = <T>(store: WorkspaceStore, roomId: string, what: string) =>
  queryOptions({ queryKey: [...listsKey(store), 'content', what, roomId], queryFn: ({ signal }) => store.api.get<T>(`/rooms/${roomId}/${what}`, { signal }), staleTime: 0 });
export const notesQuery = (store: WorkspaceStore, roomId: string) => inRoom<NoteList>(store, roomId, 'notes');
export const tasksQuery = (store: WorkspaceStore, roomId: string) => inRoom<TaskList>(store, roomId, 'tasks');
export const bookmarksQuery = (store: WorkspaceStore, roomId: string) => ({ ...inRoom<BookmarkList>(store, roomId, 'bookmarks'), staleTime: 30_000, retry: false });
export const myTasksQuery = (store: WorkspaceStore) => queryOptions({ queryKey: [...listsKey(store), 'content', 'mine'], queryFn: ({ signal }) => store.api.get<TaskList>('/tasks', { signal }), retry: false });
export const noteQuery = (store: WorkspaceStore, id: string) => queryOptions({ queryKey: [...listsKey(store), 'content', 'note', id], queryFn: ({ signal }) => store.api.get<Note>(`/notes/${id}`, { signal }), staleTime: 0 });
export const versionsQuery = (store: WorkspaceStore, id: string) => queryOptions({ queryKey: [...listsKey(store), 'content', 'versions', id], queryFn: ({ signal }) => store.api.get<NoteVersions>(`/notes/${id}/versions`, { signal }), staleTime: 0 });
export const foundQuery = (store: WorkspaceStore, q: string, room: string) =>
  queryOptions({ queryKey: [...listsKey(store), 'content', 'found', q, room], queryFn: ({ signal }) => store.api.get<FoundContent>(`/found?${new URLSearchParams({ q, ...(room ? { room } : {}) }).toString()}`, { signal }), staleTime: 0 });

const PAUSE_MS = 1200;
const RETRY_MS = 5000;
export interface NoteState {
  title: string;
  body: string;
  status: 'saved' | 'waiting' | 'saving' | 'offline' | 'conflict' | 'gone';
  /** Said by the server when it refuses the text itself. */
  problem: string | null;
  /** What somebody else made of the same lines. */
  theirs: Note | null;
}
/**
 * One person's work on a note. It is saved as they write. When somebody else saved in between, both changes are joined
 * line by line. Only if both changed the same lines does the writer have to say what counts.
 */
export class NoteEditor extends Store<NoteState> {
  readonly #api: Api;
  /** What this text is based on. */
  #base: Note;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #saving: Promise<void> | null = null;
  #closed = false;

  constructor(api: Api, note: Note) {
    super({ title: note.title, body: note.body, status: 'saved', problem: null, theirs: null });
    this.#api = api;
    this.#base = note;
  }
  get #changed(): boolean {
    return this.state.title.trim() !== this.#base.title || this.state.body !== this.#base.body;
  }
  write(change: { title?: string; body?: string }): void {
    this.set({ ...change, problem: null, ...(this.state.status === 'conflict' || this.state.status === 'gone' ? {} : { status: 'waiting' }) });
    this.#later(PAUSE_MS);
  }
  /** Somebody else saved this note. */
  arrived(note: Note): void {
    if (note.revision <= this.#base.revision || this.#saving || this.state.status === 'conflict') return;
    if (this.#join(note) && this.#changed) this.#later(PAUSE_MS);
  }
  async save(): Promise<void> {
    clearTimeout(this.#timer);
    if (this.#saving) await this.#saving;
    if (!this.#changed || this.state.status === 'conflict' || this.state.status === 'gone') return;
    this.#saving = this.#save().finally(() => (this.#saving = null));
    return this.#saving;
  }
  /** Settles lines that both changed. */
  settle(prefer: 'mine' | 'theirs' | 'both'): void {
    const { theirs, title, body } = this.state;
    if (!theirs) return;
    const joined = { title: prefer === 'theirs' ? theirs.title : mergeText(this.#base.title, title.trim(), theirs.title, 'mine').text, body: mergeText(this.#base.body, body, theirs.body, prefer).text };
    this.#base = theirs;
    this.set({ ...joined, theirs: null, status: this.#same(joined) ? 'saved' : 'waiting' });
    this.#later(0);
  }
  /** Saves what is left. */
  close(): void {
    this.#closed = true;
    void this.save();
  }

  #same = (text: { title: string; body: string }) => text.title.trim() === this.#base.title && text.body === this.#base.body;
  #later(ms: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.save(), ms);
  }
  /** True if both changes fit together. */
  #join(note: Note): boolean {
    const { title, body } = this.state;
    const text = mergeText(this.#base.body, body, note.body);
    if (!text.clean) {
      this.set({ status: 'conflict', theirs: note });
      return false;
    }
    const joined = { title: mergeText(this.#base.title, title.trim(), note.title, 'mine').text, body: text.text };
    this.#base = note;
    this.set({ ...joined, status: this.#same(joined) ? 'saved' : 'waiting' });
    return true;
  }
  async #save(): Promise<void> {
    for (let round = 0; round < 5; round++) {
      const sent = { title: this.state.title.trim(), body: this.state.body };
      if (!sent.title) return this.set({ status: 'waiting', problem: 'Give it a title.' });
      this.set({ status: 'saving' });
      try {
        this.#base = await this.#api.put<Note>(`/notes/${this.#base.id}`, { ...sent, revision: this.#base.revision }, { keepalive: this.#closed && sent.body.length < 15_000 });
        // More may have been written while this was on its way.
        this.set({ status: this.#changed ? 'waiting' : 'saved' });
        if (this.#changed) this.#later(PAUSE_MS);
        return;
      } catch (error) {
        if (isCode(error, 'stale_version')) {
          const newest = await this.#api.get<Note>(`/notes/${this.#base.id}`).catch(() => null);
          if (newest && this.#join(newest)) {
            if (this.#changed) continue;
            return;
          }
          if (newest) return;
        }
        if (isCode(error, 'not_found', 'forbidden')) return this.set({ status: 'gone', problem: 'This note can’t be changed any more. Copy what you wrote if you need it.' });
        if (isCode(error, 'validation_failed')) return this.set({ status: 'waiting', problem: messageOf(error) });
        this.set({ status: 'offline' });
        if (!this.#closed) this.#later(RETRY_MS);
        return;
      }
    }
    this.#later(RETRY_MS);
  }
}
