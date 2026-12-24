import { ClientItemInput, ClientPersonInput, OpenClientPageInput, UpdateClientPageInput, type ClientItem, type ClientItemKind, type ClientPage, type ClientPerson } from '@threadbuz/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { messageOf } from '../../../data/api.ts';
import { clientQuery } from '../../../data/reviews.ts';
import { queryClient } from '../../../data/session.ts';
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
        <FormError>{known || form.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={form.busy}>Set up the page</Button></div>
      </form>
    </Dialog>
  );
}

const PARTS: Record<ClientItemKind, { title: string; add: string; empty: string }> = {
  question: { title: 'Questions', add: 'Ask a question', empty: 'Ask for what you need from them. The answer arrives in the channel.' },
  step: { title: 'Next steps', add: 'Add a step', empty: 'What happens next, and by when.' },
  news: { title: 'News', add: 'Write news', empty: 'How things are going.' },
  link: { title: 'Links', add: 'Add a link', empty: 'Folders, documents and boards they need.' },
  message: { title: 'Messages', add: 'Write a message', empty: 'Nobody has written yet.' },
};
const ORDER: readonly ClientItemKind[] = ['question', 'step', 'news', 'link', 'message'];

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
                          {item.title && item.body ? <span className="client-words" dir="auto">{item.body}</span> : null}
                          {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer">{item.url}</a> : null}
                          {item.dueOn ? <small>By {calendarDay(item.dueOn)}</small> : null}
                          {kind === 'question' ? item.answer === null ? <small>Waiting for an answer</small> : <><span className="client-words answer-words" dir="auto">{item.answer}</span><small>{item.by}{item.answeredAt ? ` · ${when(item.answeredAt)}` : ''}</small></> : null}
                        </span>
                        <span className="push" />
                        {allowed && item.fromTeam && item.answer === null ? (
                          <>
                            {kind === 'message' ? null : <IconButton icon={PenLine} label={`Change: ${name}`} onClick={() => setWriting({ kind, item })} />}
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
      {writing ? <Item at={at} kind={writing.kind} item={writing.item} onDone={(next) => { keep(next); setWriting(null); }} onClose={() => setWriting(null)} /> : null}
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

function Item({ at, kind, item, onDone, onClose }: { at: string; kind: ClientItemKind; item: ClientItem | null; onDone: (page: ClientPage) => void; onClose: () => void }) {
  const { store } = useShell();
  /** Chosen once, so sending again after a lost answer adds nothing twice. */
  const [id] = useState(() => item?.id ?? crypto.randomUUID());
  const form = useForm(ClientItemInput, async (value) => onDone(await store.api.put<ClientPage>(`${at}/items/${id}`, value)));
  const words = useId();
  const dated = kind === 'step' || kind === 'question';
  return (
    <Dialog title={item ? 'Change it' : PARTS[kind].add} onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(event.currentTarget));
          form.run({ ...data, kind, ...(dated ? { dueOn: data.dueOn || null } : {}) }, event.currentTarget);
        }}
      >
        {kind === 'message' ? null : <Field label={kind === 'question' ? 'Question' : 'Title'} name="title" maxLength={200} defaultValue={item?.title} error={form.fields.title} data-autofocus />}
        {kind === 'link' ? <Field label="Address" name="url" type="url" inputMode="url" placeholder="https://" defaultValue={item?.url ?? ''} error={form.fields.url} /> : (
          <div className="field">
            <label htmlFor={words}>{kind === 'message' ? 'Message' : 'More about it (optional)'}</label>
            <textarea id={words} name="body" className="textarea" maxLength={kind === 'message' ? 2000 : 4000} defaultValue={item?.body} aria-invalid={form.fields.body ? true : undefined} {...(kind === 'message' ? { 'data-autofocus': true } : {})} />
            {form.fields.body ? <p className="error">{form.fields.body}</p> : null}
          </div>
        )}
        {dated ? <Field label="By when (optional)" name="dueOn" type="date" defaultValue={item?.dueOn ?? ''} error={form.fields.dueOn} /> : null}
        <p className="hint">The client sees this as soon as you save it.</p>
        <FormError>{form.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={form.busy}>Put it on the page</Button></div>
      </form>
    </Dialog>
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
