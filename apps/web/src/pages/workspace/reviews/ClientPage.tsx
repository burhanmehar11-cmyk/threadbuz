import { CLIENT_LIMITS, ClientBrandInput, ClientItemInput, ClientPersonInput, OpenClientPageInput, UpdateClientPageInput, type ClientItem, type ClientItemKind, type ClientPage, type ClientPerson, type ClientStart, type FileRef, type Note, type NoteList, PICTURE_TYPES } from '@threadbuz/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { messageOf } from '../../../data/api.ts';
import { brandQuery, clientPicture, clientQuery, clientsQuery } from '../../../data/reviews.ts';
import { queryClient } from '../../../data/session.ts';
import { fit } from '../../../lib/fit.ts';
import { useForm } from '../../../lib/form.ts';
import { mayShare, reviewStatus } from '../../../lib/reviews.ts';
import { useStore } from '../../../lib/store.ts';
import { calendarDay, when } from '../../../lib/time.ts';
import { roomLabel, useWorkspaceView } from '../../../lib/view.ts';
import { Button, IconButton } from '../../../ui/Button.tsx';
import { Dialog } from '../../../ui/Dialog.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { Field, FormError } from '../../../ui/Field.tsx';
import { ArrowLeft, ClipboardCheck, PenLine, Trash2 } from '../../../ui/Icon.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { useShell } from '../context.ts';

/** The channels that may send something to a client, and that this person is in. */
function RoomChoice({ value }: { value?: string }) {
  const { store } = useShell();
  const { boot } = useStore(store);
  const view = useWorkspaceView();
  const id = useId();
  const rooms = boot!.rooms.filter((room) => room.id === value || (room.kind !== 'dm' && room.joined && !room.archivedAt && room.sharingEnabled));
  return (
    <div className="field">
      <label htmlFor={id}>Channel</label>
      <select id={id} name="roomId" className="select" defaultValue={value} required>{rooms.map((room) => <option key={room.id} value={room.id}>{roomLabel(view, room)}</option>)}</select>
      <p className="hint">{rooms.length ? 'What the client writes arrives there. Everyone who can read this channel sees the page.' : 'You’re in no channel that may share work with clients. Somebody who manages the channel switches that on in its details.'}</p>
    </div>
  );
}

/** Sets up the page of a client, new or known. */
export function OpenPage({ client, onClose }: { client: string; onClose: () => void }) {
  const { store, go } = useShell();
  const form = useForm(OpenClientPageInput, async (value) => {
    const page = await store.api.post<ClientPage>('/clients', value);
    store.reviewsChanged();
    go(`reviews/clients/${page.id}`);
  });
  const known = Object.keys(form.fields).length === 0 && form.failure && messageOf(form.failure);
  return (
    <Dialog title={client ? `A page for ${client}` : 'New client page'} onClose={onClose}>
      <form onSubmit={form.onSubmit()} noValidate>
        <p className="sub">One place for the client: next steps, links, questions, messages and the work you sent them. They see only what you put there.</p>
        <Field label="Client" name="client" defaultValue={client} readOnly={client !== ''} maxLength={80} error={form.fields.client} hint="The client sees this name." data-autofocus />
        <RoomChoice />
        <StartChoice />
        <FormError>{known || form.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={form.busy}>Set up the page</Button></div>
      </form>
    </Dialog>
  );
}

const START: Record<ClientStart, string> = { empty: 'An empty page', project: 'A new project', campaign: 'A campaign', website: 'A new website' };
function StartChoice() {
  const { store } = useShell();
  const id = useId();
  const clients = useQuery(clientsQuery(store)).data?.projects.filter((client) => client.page) ?? [];
  return (
    <div className="field">
      <label htmlFor={id}>Start with</label>
      <select id={id} name="start" className="select" defaultValue="project">
        {Object.entries(START).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        {clients.length ? <optgroup label="The same as for">{clients.map((client) => <option key={client.id} value={client.id}>{client.label}</option>)}</optgroup> : null}
      </select>
      <p className="hint">You get questions and steps that you can change before anybody is let in. From another client come only the team’s questions, steps, links and documents.</p>
    </div>
  );
}

/** Puts a picture where the server can take it from. It is in no message, so nobody else sees it there. */
function useUpload() {
  const { store } = useShell();
  const boot = useStore(store).boot!;
  return async (file: File, roomId?: string): Promise<string> => {
    const room = roomId ?? boot.rooms.find((one) => one.joined && !one.archivedAt)?.id;
    const ref: FileRef = await store.api.upload(`/rooms/${room}/files`, await fit(file, boot.limits.uploadBytes), { id: crypto.randomUUID(), signal: new AbortController().signal, onProgress: () => undefined });
    return ref.id;
  };
}
const chosen = (form: HTMLFormElement): File | null => {
  const file = new FormData(form).get('file');
  return file instanceof File && file.size ? file : null;
};

/** The logo and the colour on the pages of all clients. */
export function Brand({ onClose }: { onClose: () => void }) {
  const { store } = useShell();
  const toast = useToast();
  const upload = useUpload();
  const brand = useQuery(brandQuery(store));
  const [plain, setPlain] = useState<boolean | null>(null);
  const [off, setOff] = useState(false);
  const save = useForm(ClientBrandInput, async (value) => {
    queryClient.setQueryData(brandQuery(store).queryKey, await store.api.put('/client-brand', value));
    toast('Your clients see the new look the next time they open their page.');
    onClose();
  });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const colour = useId();
  if (!brand.data) return null;
  const { tint, logo } = brand.data;
  const usual = plain ?? tint === null;
  return (
    <Dialog title="How client pages look" onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const file = chosen(form);
          const tone = usual ? null : String(new FormData(form).get('tint'));
          const wrong = ClientBrandInput.safeParse({ tint: tone });
          setProblem(null);
          if (!wrong.success || !file) return save.run({ tint: tone, logo: off ? 'none' : 'keep' }, form);
          setBusy(true);
          upload(file).then((id) => save.run({ tint: tone, logo: id }, form), (error: unknown) => setProblem(messageOf(error))).finally(() => setBusy(false));
        }}
      >
        <p className="sub">Your logo and colour are on the pages of all your clients.</p>
        {logo && !off ? <p className="logo-now"><img src={clientPicture(store, logo)} alt="Your logo" /><Button variant="quiet" onClick={() => setOff(true)}>Take it away</Button></p> : null}
        <Field label={logo && !off ? 'Another logo' : 'Logo'} name="file" type="file" accept={PICTURE_TYPES.join(',')} hint="PNG, JPEG or WebP. A wide one on a clear background looks best." />
        <label className="check"><input type="checkbox" checked={!usual} onChange={(event) => setPlain(!event.target.checked)} /><span>Use our own colour</span></label>
        {usual ? null : (
          <div className="field">
            <label htmlFor={colour}>Colour</label>
            <input id={colour} name="tint" type="color" className="colour" defaultValue={tint ?? '#5b35c4'} aria-invalid={save.fields.tint ? true : undefined} />
            {save.fields.tint ? <p className="error" role="alert">{save.fields.tint}</p> : null}
          </div>
        )}
        <FormError>{problem ?? save.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={busy || save.busy}>Save</Button></div>
      </form>
    </Dialog>
  );
}

const PARTS: Record<ClientItemKind, { title: string; add: string; empty: string }> = {
  question: { title: 'Questions', add: 'Ask a question', empty: 'Ask for what you need from them. The answer arrives in the channel.' },
  step: { title: 'Next steps', add: 'Add a step', empty: 'What happens next, and by when.' },
  news: { title: 'News', add: 'Write news', empty: 'How things are going.' },
  link: { title: 'Links', add: 'Add a link', empty: 'Folders, documents and boards they need.' },
  doc: { title: 'Documents', add: 'Add a document', empty: 'Something longer to read, such as a brief or an offer. You can take it from a note.' },
  picture: { title: 'Pictures', add: 'Add a picture', empty: 'The client can send pictures as well.' },
  message: { title: 'Messages', add: 'Write a message', empty: 'Nobody has written yet.' },
};
const ORDER: readonly ClientItemKind[] = ['question', 'step', 'news', 'doc', 'link', 'picture', 'message'];

export function OneClient({ id }: { id: string }) {
  const { store, go } = useShell();
  const boot = useStore(store).boot!;
  const view = useWorkspaceView();
  const toast = useToast();
  const query = useQuery(clientQuery(store, id));
  const [writing, setWriting] = useState<{ kind: ClientItemKind; item: ClientItem | null } | null>(null);
  const [dialog, setDialog] = useState<'settings' | 'person' | ClientPerson | null>(null);
  const keep = (page: ClientPage) => queryClient.setQueryData(clientQuery(store, id).queryKey, page);
  const act = useMutation({
    mutationFn: ({ work }: { work: () => Promise<ClientPage>; done?: string }) => work(),
    onSuccess: (page, { done }) => {
      keep(page);
      setDialog(null);
      if (done) toast(done);
    },
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  const back = <header className="page-head"><IconButton icon={ArrowLeft} label="Clients" onClick={() => go('reviews/clients')} /><h1>{query.data?.label ?? 'Client page'}</h1></header>;
  if (query.isPending) return <>{back}<div className="empty"><span className="spinner" role="status" aria-label="Loading the page" /></div></>;
  if (!query.data) return <>{back}<Empty icon={ClipboardCheck} title="Couldn’t open this page" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{messageOf(query.error)}</Empty></>;
  const page = query.data;
  const allowed = mayShare(boot);
  const { ready } = reviewStatus(boot);
  const room = boot.rooms.find((one) => one.id === page.roomId);
  const at = `/clients/${id}`;
  return (
    <>
      {back}
      <div className="page-body">
        <section className="panel wide" aria-labelledby="page">
          <div className="panel-head"><h2 id="page">What {page.label} sees</h2><span className={`tag ${page.open && !page.archived ? 'ok' : ''}`}>{page.archived ? 'Archived' : page.open ? 'Open' : 'Closed'}</span></div>
          <p className="sub">Only what stands here, and the reviews that went to their own address. What they write arrives in {room ? <button type="button" className="link" onClick={() => go(`c/${room.id}`)}>{roomLabel(view, room)}</button> : 'its channel'}.</p>
          {page.welcome ? <p className="client-words" dir="auto">{page.welcome}</p> : null}
          {ready ? null : <p className="notice">This server can’t send email yet, so nobody can be let in. You can already prepare the page.</p>}
          {allowed ? (
            <div className="button-row">
              <Button variant="primary" disabled={!ready || !page.people.length || !page.open || page.archived} busy={act.isPending} onClick={() => act.mutate({ work: () => store.api.post(`${at}/tell`), done: 'They get a message that there’s something new.' })}>Tell them by email</Button>
              <Button onClick={() => setDialog('settings')}>Settings</Button>
            </div>
          ) : null}
        </section>

        <section className="panel wide" aria-labelledby="people">
          <div className="panel-head"><h2 id="people">Who can open it</h2>{allowed ? <Button disabled={!ready} onClick={() => setDialog('person')}>Add an address</Button> : null}</div>
          {page.people.length ? (
            <ul className="rows">
              {page.people.map((person) => (
                <li key={person.id} className="person">
                  <span className="stack"><b className="truncate">{person.email}</b><small>{person.seenAt ? `Last here ${when(person.seenAt)}` : 'Hasn’t opened it yet'}</small></span>
                  <span className="push" />
                  {allowed ? <Button onClick={() => setDialog(person)}>Manage<span className="sr-only"> {person.email}</span></Button> : null}
                </li>
              ))}
            </ul>
          ) : <p className="sub">Nobody yet. Each address gets a link of its own, and a code every time they open it.</p>}
        </section>

        {ORDER.map((kind) => {
          const items = page.items.filter((item) => item.kind === kind);
          const { title, add, empty } = PARTS[kind];
          return (
            <section key={kind} className="panel wide" aria-labelledby={`part-${kind}`}>
              <div className="panel-head"><h2 id={`part-${kind}`}>{title}</h2>{allowed ? <Button onClick={() => setWriting({ kind, item: null })}>{add}</Button> : null}</div>
              {items.length ? (
                <ul className="rows">
                  {items.map((item) => {
                    const name = item.title || item.body;
                    return (
                      <li key={item.id} className="person">
                        {kind === 'step' ? <input type="checkbox" className="tick" aria-label={`Done: ${name}`} checked={item.done} disabled={!allowed || act.isPending} onChange={(event) => { const done = event.target.checked; act.mutate({ work: () => store.api.patch(`${at}/items/${item.id}`, { done }) }); }} /> : null}
                        <span className="stack client-item">
                          {kind === 'message' ? <small>{item.fromTeam ? 'Your team' : item.by} · {when(item.createdAt)}</small> : null}
                          <b dir="auto">{name}</b>
                          {item.image ? <a className="client-shot" href={clientPicture(store, item.image.id, 'full')} target="_blank" rel="noopener noreferrer"><img src={clientPicture(store, item.image.id)} alt={item.title} width={item.image.width} height={item.image.height} loading="lazy" /></a> : null}
                          {item.title && item.body ? <span className={`client-words ${kind === 'doc' ? 'client-doc' : ''}`} dir="auto">{item.body}</span> : null}
                          {item.choices?.length && item.answer === null ? <small>{item.choices.join(' · ')}</small> : null}
                          {kind === 'picture' && !item.fromTeam ? <small>{item.by} · {when(item.createdAt)}</small> : null}
                          {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer">{item.url}</a> : null}
                          {item.dueOn ? <small>By {calendarDay(item.dueOn)}</small> : null}
                          {kind === 'question' ? item.answer === null ? <small>Waiting for an answer</small> : <><span className="client-words answer-words" dir="auto">{item.answer}</span><small>{item.by}{item.answeredAt ? ` · ${when(item.answeredAt)}` : ''}</small></> : null}
                        </span>
                        <span className="push" />
                        {allowed && (item.fromTeam || kind === 'picture') && item.answer === null ? (
                          <>
                            {kind === 'message' || !item.fromTeam ? null : <IconButton icon={PenLine} label={`Change: ${name}`} onClick={() => setWriting({ kind, item })} />}
                            <IconButton icon={Trash2} label={`Take away: ${name}`} disabled={act.isPending} onClick={() => act.mutate({ work: () => store.api.del(`${at}/items/${item.id}`), done: 'It’s off the page.' })} />
                          </>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="sub">{empty}</p>}
            </section>
          );
        })}
      </div>
      {writing ? <Item at={at} roomId={page.roomId} kind={writing.kind} item={writing.item} onDone={(next) => { keep(next); setWriting(null); }} onClose={() => setWriting(null)} /> : null}
      {dialog === 'settings' ? <PageSettings page={page} at={at} onDone={(next) => { keep(next); setDialog(null); }} onClose={() => setDialog(null)} /> : null}
      {dialog === 'person' ? <AddPerson at={at} onDone={(next, email) => { keep(next); setDialog(null); toast(`${email} gets the link by email.`); }} onClose={() => setDialog(null)} /> : null}
      {dialog && typeof dialog === 'object' ? (
        <Dialog title={dialog.email} onClose={() => setDialog(null)}>
          <p>Send the link again if the message got lost. If you take the address off the page, it closes for them at once.</p>
          <div className="modal-actions">
            <Button variant="danger" busy={act.isPending} onClick={() => act.mutate({ work: () => store.api.del(`${at}/people/${dialog.id}`), done: `${dialog.email} can’t open the page any more.` })}>Take off the page</Button>
            <Button variant="primary" disabled={!ready} busy={act.isPending} onClick={() => act.mutate({ work: () => store.api.post(`${at}/people/${dialog.id}/invite`), done: 'The link is on its way again.' })}>Send the link again</Button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

function Item({ at, roomId, kind, item, onDone, onClose }: { at: string; roomId: string; kind: ClientItemKind; item: ClientItem | null; onDone: (page: ClientPage) => void; onClose: () => void }) {
  const { store } = useShell();
  /** Chosen once, so sending again after a lost answer adds nothing twice. */
  const [id] = useState(() => item?.id ?? crypto.randomUUID());
  const form = useForm(ClientItemInput, async (value) => onDone(await store.api.put<ClientPage>(`${at}/items/${id}`, value)));
  const words = useId();
  const answers = useId();
  const upload = useUpload();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** A note fills the form. What goes to the client is what stands there when it is sent. */
  const [note, setNote] = useState<Note | null>(null);
  const long = kind === 'doc';
  const most = long ? CLIENT_LIMITS.docChars : kind === 'message' ? CLIENT_LIMITS.wordsChars : CLIENT_LIMITS.bodyChars;
  const dated = kind === 'step' || kind === 'question';
  return (
    <Dialog title={item ? 'Change it' : PARTS[kind].add} onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(event.currentTarget));
          const target = event.currentTarget;
          const value = { ...data, kind, ...(dated ? { dueOn: data.dueOn || null } : {}), ...(kind === 'question' ? { choices: String(data.choices).split('\n').filter((line) => line.trim()) } : {}) };
          setProblem(null);
          if (kind !== 'picture') return form.run(value, target);
          const file = chosen(target);
          if (!file && !item) return setProblem('Choose a picture first.');
          if (!file || !String(data.title).trim()) return form.run(value, target);
          setBusy(true);
          upload(file, roomId).then((fileId) => form.run({ ...value, fileId }, target), (error: unknown) => setProblem(messageOf(error))).finally(() => setBusy(false));
        }}
      >
        {long && !item ? <FromNote roomId={roomId} onPick={setNote} /> : null}
        {kind === 'picture' ? <Field label={item ? 'Another picture (optional)' : 'Picture'} name="file" type="file" accept={PICTURE_TYPES.join(',')} /> : null}
        {kind === 'message' ? null : <Field key={`title-${note?.id}`} label={kind === 'question' ? 'Question' : 'Title'} name="title" maxLength={200} defaultValue={note?.title ?? item?.title} error={form.fields.title} data-autofocus />}
        {kind === 'link' ? <Field label="Address" name="url" type="url" inputMode="url" placeholder="https://" defaultValue={item?.url ?? ''} error={form.fields.url} /> : (
          <div className="field">
            <label htmlFor={words}>{long ? 'Text' : kind === 'message' ? 'Message' : 'More about it (optional)'}</label>
            <textarea key={note?.id} id={words} name="body" className={long ? 'textarea client-long' : 'textarea'} maxLength={most} defaultValue={note?.body.slice(0, most) ?? item?.body} aria-invalid={form.fields.body ? true : undefined} {...(kind === 'message' ? { 'data-autofocus': true } : {})} />
            {note && note.body.length > most ? <p className="hint">The note is longer than a document can be, so its end is missing.</p> : null}
            {form.fields.body ? <p className="error">{form.fields.body}</p> : null}
          </div>
        )}
        {dated ? <Field label="By when (optional)" name="dueOn" type="date" defaultValue={item?.dueOn ?? ''} error={form.fields.dueOn} /> : null}
        {kind === 'question' ? <div className="field"><label htmlFor={answers}>Answers to pick from (optional)</label><textarea id={answers} name="choices" className="textarea" rows={3} defaultValue={item?.choices?.join('\n')} aria-invalid={form.fields.choices ? true : undefined} />{form.fields.choices ? <p className="error">{form.fields.choices}</p> : <p className="hint">One on each line. Without any, the client writes their answer.</p>}</div> : null}
        <p className="hint">The client sees this as soon as you save it.</p>
        <FormError>{problem ?? form.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={busy || form.busy}>Put it on the page</Button></div>
      </form>
    </Dialog>
  );
}

/** The notes of the page's channel. Picking one copies it, so later changes to the note stay with the team. */
function FromNote({ roomId, onPick }: { roomId: string; onPick: (note: Note) => void }) {
  const { store } = useShell();
  const id = useId();
  const list = useQuery({ queryKey: ['notes-to-share', store.id, roomId], queryFn: ({ signal }) => store.api.get<NoteList>(`/rooms/${roomId}/notes`, { signal }), staleTime: 0 });
  const read = useMutation({ mutationFn: (note: string) => store.api.get<Note>(`/notes/${note}`), onSuccess: onPick });
  if (!list.data?.notes.length) return null;
  return (
    <div className="field">
      <label htmlFor={id}>Take it from a note (optional)</label>
      <select id={id} className="select" defaultValue="" onChange={(event) => event.target.value && read.mutate(event.target.value)}>
        <option value="">No note</option>
        {list.data.notes.map((note) => <option key={note.id} value={note.id}>{note.title}</option>)}
      </select>
      <p className="hint">You get a copy to look over. The note itself stays with your team.</p>
      <FormError>{read.isError ? messageOf(read.error) : null}</FormError>
    </div>
  );
}

function AddPerson({ at, onDone, onClose }: { at: string; onDone: (page: ClientPage, email: string) => void; onClose: () => void }) {
  const { store } = useShell();
  const form = useForm(ClientPersonInput, async (value) => onDone(await store.api.post<ClientPage>(`${at}/people`, value), value.email));
  return (
    <Dialog title="Who should see this page?" onClose={onClose}>
      <form onSubmit={form.onSubmit()} noValidate>
        <Field label="Their email" name="email" type="email" autoComplete="off" error={form.fields.email} hint="They get a link of their own. It opens only with a code from this mailbox, and they don’t need an account." data-autofocus />
        <FormError>{form.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={form.busy}>Send the link</Button></div>
      </form>
    </Dialog>
  );
}

function PageSettings({ page, at, onDone, onClose }: { page: ClientPage; at: string; onDone: (page: ClientPage) => void; onClose: () => void }) {
  const { store } = useShell();
  const [open, setOpen] = useState(page.open);
  const words = useId();
  // Only what is different, because closing works in cases in which nothing else does.
  const form = useForm(UpdateClientPageInput, async ({ welcome, roomId }) =>
    onDone(await store.api.patch<ClientPage>(at, { ...(welcome === page.welcome ? {} : { welcome }), ...(open === page.open ? {} : { open }), ...(roomId === page.roomId || !roomId ? {} : { roomId }) })));
  return (
    <Dialog title="Settings of this page" onClose={onClose}>
      <form onSubmit={form.onSubmit({ open })} noValidate>
        <div className="field"><label htmlFor={words}>Welcome (optional)</label><textarea id={words} name="welcome" className="textarea" maxLength={2000} defaultValue={page.welcome} data-autofocus /></div>
        <RoomChoice value={page.roomId} />
        <label className="check"><input type="checkbox" checked={open} onChange={(event) => setOpen(event.target.checked)} /><span>The page is open<br /><small>When it’s closed, nobody at the client can see anything on it.</small></span></label>
        <FormError>{form.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={form.busy}>Save</Button></div>
      </form>
    </Dialog>
  );
}
