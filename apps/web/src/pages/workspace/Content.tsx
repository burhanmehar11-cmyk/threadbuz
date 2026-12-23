import { BookmarkInput, type FoundContent, type Note, type NoteSummary, type Room, type Task } from '@threadbuz/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { isCode, messageOf } from '../../data/api.ts';
import { bookmarksQuery, foundQuery, myTasksQuery, NoteEditor, noteQuery, notesQuery, tasksQuery, versionsQuery } from '../../data/content.ts';
import { listsKey, roomMembersQuery, useUpToDate } from '../../data/lists.ts';
import { wallClock, zoneHere } from '../../data/planning.ts';
import type { WorkspaceStore } from '../../data/workspace.ts';
import { useForm } from '../../lib/form.ts';
import { useStore } from '../../lib/store.ts';
import { calendarDay, when } from '../../lib/time.ts';
import { personOf, roomLabel, useWorkspaceView } from '../../lib/view.ts';
import { RichText } from '../../room/RichText.tsx';
import { Avatar } from '../../ui/Avatar.tsx';
import { Button, IconButton } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Empty } from '../../ui/Empty.tsx';
import { Field } from '../../ui/Field.tsx';
import { ArrowLeft, ChevronRight, CircleCheck, FileText, History, Icon, Link2, MessageSquare, PenLine, Plus, Trash2, X } from '../../ui/Icon.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { isManager, useShell } from './context.ts';
import { Failed, Loading, PageHead, placeOf } from './lists/parts.tsx';

/** Asks again when somebody changed something in a conversation. */
function useContent(queryKey: readonly unknown[], roomId?: string) {
  const { store } = useShell();
  const { contentAt } = useStore(store);
  useUpToDate(queryKey, roomId ? `${contentAt.every}.${contentAt[roomId] ?? 0}` : Object.values(contentAt).join('.'));
}
/** Runs a change, shows what went wrong, and brings every list up to date. */
function useChange() {
  const { store } = useShell();
  const client = useQueryClient();
  const toast = useToast();
  return async <T,>(work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (error) {
      toast(messageOf(error), { tone: 'error' });
      return null;
    } finally {
      await client.invalidateQueries({ queryKey: [...listsKey(store), 'content'] });
    }
  };
}

/* Notes */
export function Notes({ room, noteId, canWrite }: { room: Room; noteId: string | null; canWrite: boolean }) {
  const view = useWorkspaceView();
  const { store, go } = useShell();
  const change = useChange();
  const query = notesQuery(store, room.id);
  const list = useQuery(query);
  useContent(query.queryKey, room.id);
  if (noteId) return <NotePage key={noteId} id={noteId} room={room} canWrite={canWrite} />;
  if (list.isPending) return <Loading label="Loading notes" />;
  if (!list.data) return <Failed icon={FileText} title="Couldn’t load the notes" error={list.error} onRetry={() => void list.refetch()} />;
  const start = () => void change(() => store.api.post<Note>(`/rooms/${room.id}/notes`, { title: 'Untitled note' })).then((note) => note && go(`c/${room.id}?note=${note.id}`));
  const button = canWrite ? <Button variant="primary" onClick={start}><Icon as={Plus} size={16} />New note</Button> : null;
  if (!list.data.notes.length) return <Empty icon={FileText} title="No notes yet" action={button}>A place for what should last longer than a message: agendas, decisions, how something is done. Everyone here can write in it.</Empty>;
  return (
    <div className="queue content-list">
      {button ? <div className="content-bar">{button}</div> : null}
      <ul className="entries" aria-label="Notes">{list.data.notes.map((note) => <NoteRow key={note.id} note={note} text={`${personOf(view, note.updatedBy).displayName} · ${when(note.updatedAt)}`} />)}</ul>
    </div>
  );
}
function NoteRow({ note, text }: { note: NoteSummary; text: string }) {
  const { go } = useShell();
  return (
    <li className="entry">
      <button type="button" className="entry-open" onClick={() => go(`c/${note.roomId}?note=${note.id}`)}>
        <span className="entry-icon"><Icon as={FileText} size={20} /></span>
        <span className="entry-what"><b className="truncate">{note.title}</b><span className="entry-lead">{text}</span></span>
        <Icon as={ChevronRight} size={16} />
      </button>
    </li>
  );
}

const STATUS = { saved: 'Saved', waiting: 'Saving soon…', saving: 'Saving…', offline: 'Not saved yet. Trying again…', conflict: 'Not saved', gone: 'Not saved' } as const;
function NotePage({ id, room, canWrite }: { id: string; room: Room; canWrite: boolean }) {
  const view = useWorkspaceView();
  const { store, go } = useShell();
  const toast = useToast();
  const change = useChange();
  const query = noteQuery(store, id);
  const { data: note, error, refetch } = useQuery(query);
  useContent(query.queryKey, room.id);
  const [writing, setWriting] = useState(false);
  const [dialog, setDialog] = useState<'history' | 'delete' | null>(null);
  const back = () => go(`c/${room.id}?tab=notes`);
  if (error && (!note || isCode(error, 'not_found'))) {
    return isCode(error, 'not_found') ? <Empty icon={FileText} title="This note isn’t here" action={<Button onClick={back}>All notes</Button>}>It was deleted, or it belongs to a conversation you can’t read.</Empty> : <Failed icon={FileText} title="Couldn’t load the note" error={error} onRetry={() => void refetch()} />;
  }
  if (!note) return <Loading label="Loading the note" />;
  return (
    <div className="note">
      <div className="note-bar">
        <Button variant="quiet" onClick={back}><Icon as={ArrowLeft} size={16} />All notes</Button>
        <span className="push" />
        <IconButton icon={Link2} label="Copy a link to this note" onClick={() => void navigator.clipboard.writeText(`${location.origin}/w/${store.id}/c/${room.id}?note=${id}`).then(() => toast('Link copied. It works for people who can see this conversation.'), () => toast('Your browser didn’t allow copying.', { tone: 'error' }))} />
        <IconButton icon={History} label="Earlier versions" onClick={() => setDialog('history')} />
        {canWrite && (note.createdBy === view.me.userId || isManager(view.workspaces.find((item) => item.id === store.id)?.role ?? 'member')) ? <IconButton icon={Trash2} label="Delete this note" onClick={() => setDialog('delete')} /> : null}
        {canWrite && !writing ? <Button variant="primary" onClick={() => setWriting(true)}><Icon as={PenLine} size={16} />Edit</Button> : null}
      </div>
      {writing ? <NoteWriter note={note} onDone={() => { setWriting(false); void change(() => Promise.resolve()); }} /> : (
        <article className="note-text" aria-label={note.title}>
          <h2>{note.title}</h2>
          <p className="sub">{personOf(view, note.updatedBy).displayName} · {when(note.updatedAt)}</p>
          <div className="text" dir="auto">{note.body ? <RichText body={note.body} meId={view.me.userId} /> : <span className="sub">Nothing written yet.</span>}</div>
        </article>
      )}
      {dialog === 'history' ? <NoteHistory note={note} canWrite={canWrite && !writing} onClose={() => setDialog(null)} /> : null}
      {dialog === 'delete' ? (
        <Dialog title="Delete this note?" onClose={() => setDialog(null)}>
          <p>“{note.title}” disappears for everyone, with its earlier versions. It can’t be brought back.</p>
          <div className="modal-actions"><Button onClick={() => setDialog(null)}>Cancel</Button><Button variant="danger" data-autofocus onClick={() => void change(() => store.api.del(`/notes/${id}`)).then((done) => done && back())}>Delete</Button></div>
        </Dialog>
      ) : null}
    </div>
  );
}

function NoteWriter({ note, onDone }: { note: Note; onDone: () => void }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const [editor] = useState(() => new NoteEditor(store.api, note));
  const state = useSyncExternalStore((listener) => editor.subscribe(listener), () => editor.state);
  const status = useId();
  useEffect(() => editor.arrived(note), [editor, note]);
  const dirty = state.status !== 'saved';
  useEffect(() => {
    const leave = () => editor.close();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      editor.close();
    };
  }, [editor]);
  useEffect(() => {
    if (!dirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [dirty]);
  const done = async () => {
    await editor.save();
    if (editor.state.status === 'saved') onDone();
  };
  const other = state.theirs ? personOf(view, state.theirs.updatedBy).displayName : '';
  return (
    <div className="note-writer">
      <input className="input note-title" aria-label="Title" value={state.title} maxLength={200} onChange={(event) => editor.write({ title: event.target.value })} />
      {state.theirs ? (
        <div className="note-conflict" role="alert">
          <p><b>{other} changed the same lines.</b> Your text isn’t saved until you choose.</p>
          <div className="columns">
            <section aria-label={`What ${other} wrote`}><h2>{other}</h2><pre>{state.theirs.body || 'Nothing'}</pre></section>
          </div>
          <div className="button-row">
            <Button variant="primary" onClick={() => editor.settle('both')}>Keep both</Button>
            <Button onClick={() => editor.settle('mine')}>Keep my lines</Button>
            <Button onClick={() => editor.settle('theirs')}>Keep theirs</Button>
          </div>
        </div>
      ) : null}
      <textarea className="input" aria-label="Note" aria-describedby={status} dir="auto" autoFocus value={state.body} maxLength={100_000} placeholder="Write here. **bold**, _italic_, `code`, and lists that begin with a dash." onChange={(event) => editor.write({ body: event.target.value })} />
      <div className="note-foot">
        <span id={status} className={state.problem ? 'error' : 'sub'} role="status">{state.problem ?? STATUS[state.status]}</span>
        <span className="push" />
        {state.status === 'gone' ? <Button onClick={onDone}>Close</Button> : <Button variant="primary" disabled={state.status === 'conflict'} onClick={() => void done()}>Done</Button>}
      </div>
    </div>
  );
}

function NoteHistory({ note, canWrite, onClose }: { note: Note; canWrite: boolean; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const change = useChange();
  const list = useQuery(versionsQuery(store, note.id));
  const [shown, setShown] = useState<number | null>(null);
  const version = useQuery({ queryKey: [...versionsQuery(store, note.id).queryKey, shown], queryFn: ({ signal }) => store.api.get<{ title: string; body: string }>(`/notes/${note.id}/versions/${shown}`, { signal }), enabled: shown !== null });
  return (
    <Dialog title="Earlier versions" wide onClose={onClose}>
      {list.isPending ? <Loading label="Loading versions" /> : !list.data ? <p className="error">{messageOf(list.error)}</p> : (
        <ul className="versions">
          {list.data.versions.map((item) => (
            <li key={item.revision}>
              <button type="button" className="version" aria-expanded={shown === item.revision} onClick={() => setShown(shown === item.revision ? null : item.revision)}><b>{when(item.createdAt)}</b><span className="sub">{personOf(view, item.authorId).displayName}{item.revision === note.revision ? ' · now' : ''}</span></button>
              {shown === item.revision && version.data ? (
                <div className="version-text">
                  <h3>{version.data.title}</h3>
                  <div className="text" dir="auto"><RichText body={version.data.body} meId={view.me.userId} /></div>
                  {canWrite && item.revision !== note.revision ? <Button onClick={() => void change(() => store.api.put(`/notes/${note.id}`, { title: version.data.title, body: version.data.body, revision: note.revision })).then((done) => done && onClose())}>Go back to this version</Button> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/* Tasks */
const today = () => wallClock(new Date(), zoneHere()).slice(0, 10);
const dueText = (day: string) => (day === today() ? 'Today' : day < today() ? `Overdue · ${calendarDay(day)}` : calendarDay(day));
function TaskRow({ task, canWrite, where }: { task: Task; canWrite: boolean; where?: boolean }) {
  const view = useWorkspaceView();
  const { store, go, open } = useShell();
  const change = useChange();
  const owner = task.ownerId ? personOf(view, task.ownerId) : null;
  const { message } = task;
  // Shows at once what was chosen. The list follows.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const done = chosen ?? task.doneAt !== null;
  const finish = (next: boolean) => {
    setChosen(next);
    void change(() => store.api.patch(`/tasks/${task.id}`, { done: next })).then(() => setChosen(null));
  };
  return (
    <li className={`task ${done ? 'done' : ''}`}>
      <input type="checkbox" aria-label={`Done: ${task.title}`} checked={done} disabled={!canWrite} onChange={(event) => finish(event.target.checked)} />
      <button type="button" className="task-title" disabled={!canWrite} onClick={() => open({ kind: 'task', roomId: task.roomId, task })}>{task.title}</button>
      <span className="task-facts">
        {where ? <button type="button" className="link truncate" onClick={() => go(`c/${task.roomId}?tab=tasks`)}>{placeOf(view, task.roomId)}</button> : null}
        {task.dueOn ? <span className={`tag ${!task.doneAt && task.dueOn < today() ? 'warn' : ''}`}>{dueText(task.dueOn)}</span> : null}
        {message ? message.gone ? <span className="sub">Message deleted</span> : <IconButton icon={MessageSquare} size={15} label="Show the message" onClick={() => go(`c/${task.roomId}${message.rootId ? `/t/${message.rootId}` : ''}?m=${message.id}`)} /> : null}
        {owner && !where ? <span title={owner.displayName}><Avatar id={task.ownerId!} name={owner.displayName} src={owner.avatar} size={24} /><span className="sr-only">For {owner.displayName}</span></span> : null}
      </span>
    </li>
  );
}
export function Tasks({ room, canWrite }: { room: Room; canWrite: boolean }) {
  const { store, open } = useShell();
  const change = useChange();
  const query = tasksQuery(store, room.id);
  const list = useQuery(query);
  useContent(query.queryKey, room.id);
  const [showDone, setShowDone] = useState(false);
  const [quick, setQuick] = useState('');
  if (list.isPending) return <Loading label="Loading tasks" />;
  if (!list.data) return <Failed icon={CircleCheck} title="Couldn’t load the tasks" error={list.error} onRetry={() => void list.refetch()} />;
  const { tasks } = list.data;
  const [waiting, done] = [tasks.filter((task) => !task.doneAt), tasks.filter((task) => task.doneAt)];
  const names = [...new Set(waiting.map((task) => task.list))].sort((a, b) => a.localeCompare(b));
  return (
    <div className="queue content-list">
      {canWrite ? (
        <form className="content-bar" onSubmit={(event) => {
          event.preventDefault();
          const title = quick.trim();
          if (title) void change(() => store.api.post(`/rooms/${room.id}/tasks`, { title })).then((made) => made && setQuick(''));
        }}>
          <input className="input" aria-label="New task" placeholder="What is to be done?" maxLength={500} value={quick} onChange={(event) => setQuick(event.target.value)} />
          <Button type="submit" disabled={!quick.trim()}>Add</Button>
          <Button onClick={() => open({ kind: 'task', roomId: room.id, title: quick.trim() })}>More…</Button>
        </form>
      ) : null}
      {!tasks.length ? <Empty icon={CircleCheck} title="No tasks yet">Give each a person and a day. You can also make one from a message, in its menu.</Empty> : null}
      {names.map((name) => (
        <section key={name} className="task-list" aria-label={name || 'Tasks'}>
          {name || names.length > 1 ? <h2>{name || 'Without a list'}</h2> : null}
          <ul>{waiting.filter((task) => task.list === name).map((task) => <TaskRow key={task.id} task={task} canWrite={canWrite} />)}</ul>
        </section>
      ))}
      {done.length ? (
        <section className="task-list" aria-label="Done">
          <Button variant="quiet" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'} what is done ({done.length})</Button>
          {showDone ? <ul>{done.map((task) => <TaskRow key={task.id} task={task} canWrite={canWrite} />)}</ul> : null}
        </section>
      ) : null}
    </div>
  );
}
export function TaskDialog({ room, task, title = '', messageId, onClose }: { room: Room; task?: Task; title?: string; messageId?: string; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const change = useChange();
  const lists = useId();
  const inside = useQuery(roomMembersQuery(store, room)).data?.userIds;
  const existing = useQuery(tasksQuery(store, room.id)).data?.tasks ?? [];
  const [value, setValue] = useState({ title: task?.title ?? title, list: task?.list ?? '', ownerId: task?.ownerId ?? null, dueOn: task?.dueOn ?? null });
  const [busy, setBusy] = useState(false);
  const people = view.members.filter((member) => member.status === 'active' && (room.kind === 'public' || inside?.includes(member.userId)));
  const save = async () => {
    setBusy(true);
    // Only what is different, so it doesn't undo what somebody else changed meanwhile.
    const changed = task ? Object.fromEntries(Object.entries(value).filter(([key, next]) => next !== task[key as keyof typeof value])) : null;
    const made = await change(() => (changed ? store.api.patch(`/tasks/${task!.id}`, changed) : store.api.post(`/rooms/${room.id}/tasks`, { ...value, ...(messageId ? { messageId } : {}) })));
    setBusy(false);
    if (made) onClose();
  };
  return (
    <Dialog title={task ? 'Change the task' : 'New task'} onClose={onClose}>
      <form className="form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <p className="sub">{roomLabel(view, room)}</p>
        <Field label="What is to be done?" value={value.title} maxLength={500} required data-autofocus onChange={(event) => setValue({ ...value, title: event.target.value })} />
        <div className="field"><label htmlFor={`${lists}-owner`}>Who?</label>
          <select id={`${lists}-owner`} className="select" value={value.ownerId ?? ''} onChange={(event) => setValue({ ...value, ownerId: event.target.value || null })}>
            <option value="">Nobody yet</option>
            {people.map((person) => <option key={person.userId} value={person.userId}>{person.displayName}{person.userId === view.me.userId ? ' (you)' : ''}</option>)}
          </select>
        </div>
        <Field label="Until when?" type="date" value={value.dueOn ?? ''} onChange={(event) => setValue({ ...value, dueOn: event.target.value || null })} />
        <Field label="List" hint="Tasks with the same list stand together. Leave it empty if you don’t need one." maxLength={60} list={lists} value={value.list} onChange={(event) => setValue({ ...value, list: event.target.value })} />
        <datalist id={lists}>{[...new Set(existing.map((item) => item.list))].filter(Boolean).map((name) => <option key={name} value={name} />)}</datalist>
        <div className="modal-actions">
          {task ? <Button variant="danger" onClick={() => void change(() => store.api.del(`/tasks/${task.id}`)).then((done) => done && onClose())}>Delete</Button> : null}
          <span className="push" />
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!value.title.trim()}>Save</Button>
        </div>
      </form>
    </Dialog>
  );
}
export function useMyTasks(): Task[] {
  const { store } = useShell();
  const query = myTasksQuery(store);
  const { data } = useQuery(query);
  useContent(query.queryKey);
  return data?.tasks ?? NONE;
}
const NONE: Task[] = [];
/** How many of one's tasks are due today or were before. For the frame, which has no context of its own yet. */
export function useDueTasks(store: WorkspaceStore): number {
  const query = myTasksQuery(store);
  const { data } = useQuery(query);
  const { contentAt } = useStore(store);
  useUpToDate(query.queryKey, Object.values(contentAt).join('.'));
  return data?.tasks.filter((task) => task.dueOn && task.dueOn <= today()).length ?? 0;
}
export function MyTasks() {
  const { store } = useShell();
  const query = useQuery(myTasksQuery(store));
  const tasks = useMyTasks();
  const now = today();
  const groups = [
    { title: 'Overdue', tasks: tasks.filter((task) => task.dueOn && task.dueOn < now) },
    { title: 'Today', tasks: tasks.filter((task) => task.dueOn === now) },
    { title: 'Later', tasks: tasks.filter((task) => task.dueOn && task.dueOn > now) },
    { title: 'Without a day', tasks: tasks.filter((task) => !task.dueOn) },
  ].filter((group) => group.tasks.length);
  return (
    <>
      <PageHead title="My tasks" />
      {query.isPending ? <Loading label="Loading your tasks" /> : !query.data ? <Failed icon={CircleCheck} title="Couldn’t load your tasks" error={query.error} onRetry={() => void query.refetch()} /> : !groups.length ? (
        <Empty icon={CircleCheck} title="Nothing to do">Tasks that are yours gather here, from every conversation.</Empty>
      ) : (
        <div className="queue content-list">{groups.map((group) => <section key={group.title} className="task-list" aria-label={group.title}><h2>{group.title}</h2><ul>{group.tasks.map((task) => <TaskRow key={task.id} task={task} canWrite where />)}</ul></section>)}</div>
      )}
    </>
  );
}

/* Links */
export function Bookmarks({ room }: { room: Room }) {
  const { store } = useShell();
  const query = bookmarksQuery(store, room.id);
  const links = useQuery(query).data?.bookmarks ?? [];
  useContent(query.queryKey, room.id);
  if (!links.length) return null;
  return (
    <nav className="bookmarks" aria-label="Links of this conversation">
      {links.map((link) => <a key={link.id} href={link.url} target="_blank" rel="noopener noreferrer nofollow" title={link.url}><Icon as={Link2} size={14} /><span className="truncate">{link.title}</span></a>)}
    </nav>
  );
}
export function LinksDialog({ room, onClose }: { room: Room; onClose: () => void }) {
  const { store } = useShell();
  const change = useChange();
  const links = useQuery(bookmarksQuery(store, room.id)).data?.bookmarks ?? [];
  const form = useForm(BookmarkInput, async (value) => {
    await store.api.post(`/rooms/${room.id}/bookmarks`, value);
    await change(() => Promise.resolve());
    onClose();
  });
  return (
    <Dialog title="Links of this conversation" onClose={onClose}>
      <p className="sub">They stand at the top for everyone here.</p>
      {links.length ? <ul className="versions">{links.map((link) => <li key={link.id} className="link-row"><b className="truncate">{link.title}</b><small className="sub truncate">{link.url}</small><span className="push" /><IconButton icon={X} size={15} label={`Remove ${link.title}`} onClick={() => void change(() => store.api.del(`/bookmarks/${link.id}`))} /></li>)}</ul> : null}
      <form className="form" noValidate onSubmit={form.onSubmit()}>
        <Field label="Name" name="title" maxLength={80} data-autofocus error={form.fields.title} onChange={() => form.change('title')} />
        <Field label="Address" name="url" type="url" placeholder="https://" error={form.fields.url} onChange={() => form.change('url')} />
        {form.error ? <p className="error" role="alert">{form.error}</p> : null}
        <div className="modal-actions"><Button onClick={onClose}>Close</Button><Button type="submit" variant="primary" busy={form.busy}>Add link</Button></div>
      </form>
    </Dialog>
  );
}

/* Search */
export function FoundNotes({ q, room }: { q: string; room: string }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const found = useQuery({ ...foundQuery(store, q, room), placeholderData: (previous: FoundContent | undefined) => previous });
  useContent(foundQuery(store, q, room).queryKey);
  if (found.isPending) return <Loading label="Searching" />;
  if (!found.data) return <Failed icon={FileText} title="Couldn’t search" error={found.error} onRetry={() => void found.refetch()} />;
  const { notes, tasks } = found.data;
  if (!notes.length && !tasks.length) return <Empty icon={FileText} title="Nothing found">No note and no task you can read has these words.</Empty>;
  return (
    <>
      {notes.length ? <ul className="entries" aria-label="Notes found">{notes.map((note) => <NoteRow key={note.id} note={note} text={`${placeOf(view, note.roomId)} · ${note.excerpt.replace(/\s+/g, ' ').slice(0, 160)}`} />)}</ul> : null}
      {tasks.length ? <section className="task-list" aria-label="Tasks found"><ul>{tasks.map((task) => <TaskRow key={task.id} task={task} canWrite={Boolean(view.rooms.find((item) => item.id === task.roomId && item.joined && !item.archivedAt))} where />)}</ul></section> : null}
    </>
  );
}
