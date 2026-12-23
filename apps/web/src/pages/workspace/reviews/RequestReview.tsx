import { ReviewForm, REVIEW_LIMITS, type Deliverable, type FilePage, type FileRef, type Message, type ProjectList, type ReviewPage, type Room } from '@threadbuz/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Explained, isCode, messageOf } from '../../../data/api.ts';
import type { Attachment } from '../../../data/attachments.ts';
import { clientsQuery, keepRequest, reviewsKey, versionPicture } from '../../../data/reviews.ts';
import { useFileUrl } from '../../../lib/files.ts';
import { useForm } from '../../../lib/form.ts';
import { obstacleTo, type Obstacle } from '../../../lib/reviews.ts';
import { plainText } from '../../../lib/richtext.ts';
import { useStore } from '../../../lib/store.ts';
import { roomLabel, useWorkspaceView } from '../../../lib/view.ts';
import { Sheet } from '../../../review/Sheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Dialog } from '../../../ui/Dialog.tsx';
import { Field, FormError } from '../../../ui/Field.tsx';
import { isSound } from '../../../room/Sound.tsx';
import { CircleAlert, Icon, Images, LockKeyhole, Mail, SendHorizontal, X } from '../../../ui/Icon.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { isManager, useShell } from '../context.ts';

/** `keep` is what the draft already has. Everything else is the id of a file, or nothing. */
type Choice = 'keep' | 'none' | (string & {});

interface RequestReviewProps {
  room: Room;
  /** Where the request comes from. An open draft has its source already. */
  message?: Message;
  draft?: Deliverable;
  /** An open draft can go straight to the last look before it is sent. */
  start?: 'write' | 'check';
  onClose: () => void;
}

/** From a message to a client in two steps: what they get to see, and a last look at exactly that. */
export function RequestReview({ room, message, draft, start = 'write', onClose }: RequestReviewProps) {
  const { store } = useShell();
  const toast = useToast();
  const boot = useStore(store).boot!;
  const [saved, setSaved] = useState(draft ?? null);
  const [step, setStep] = useState(start);
  const obstacle = obstacleTo(boot, room);
  if (obstacle) return <Hindered obstacle={obstacle} room={room} onClose={onClose} />;
  const keep = (deliverable: Deliverable) => {
    setSaved(deliverable);
    keepRequest(store, deliverable);
  };
  const later = () => {
    if (!draft) toast('Kept as a draft. You find it under All reviews.');
    onClose();
  };
  if (saved && step === 'check') return <Check request={saved} onChange={keep} onWrite={() => setStep('write')} onLater={later} onClose={onClose} />;
  return (
    <Write
      room={room}
      message={message ?? null}
      saved={saved}
      onSaved={(deliverable) => {
        keep(deliverable);
        setStep('check');
      }}
      onStale={setSaved}
      onClose={saved ? later : onClose}
    />
  );
}

/** Why nothing can go to a client from here, and who can change that. */
function Hindered({ obstacle, room, onClose }: { obstacle: Obstacle; room: Room; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store, go, open } = useShell();
  const toast = useToast();
  const manages = isManager(view.me.role);
  const label = roomLabel(view, room);
  const text: Record<Obstacle, [title: string, text: ReactNode, action?: ReactNode]> = {
    mail: [
      'Client reviews need email',
      <>
        <p>A client opens a review with a code that is sent to their mailbox. This server can’t send email yet, so nothing can go out.</p>
        <p>{manages ? <>To turn it on, add a mail service to this server’s settings: <code>RESEND_API_KEY</code> and <code>MAIL_FROM</code>. Reviews work as soon as it has started again.</> : 'The person who looks after this server can add a mail service.'}</p>
      </>,
    ],
    workspace: [
      'Sharing with clients is paused',
      <p>{manages ? 'Nothing goes out from this workspace, and links that are out don’t open, until it is turned on again.' : 'An owner or admin of this workspace can turn it on again.'}</p>,
      manages ? <Button variant="primary" onClick={() => { open(null); go('settings/general'); }}>Open settings</Button> : null,
    ],
    channel: [
      `Nothing from ${label} goes to clients`,
      <p>{manages ? 'Sharing with clients is turned off for this channel.' : 'Sharing with clients is turned off for this channel. An owner or admin can turn it on.'}</p>,
      manages ? (
        <Button variant="primary" onClick={() => void store.api.patch(`/rooms/${room.id}`, { sharingEnabled: true }).then(() => store.refreshRooms(), (error: unknown) => toast(messageOf(error), { tone: 'error' }))}>Turn it on for {label}</Button>
      ) : null,
    ],
  };
  const [title, body, action] = text[obstacle];
  return (
    <Dialog title={title} onClose={onClose}>
      {body}
      <div className="modal-actions"><Button onClick={onClose}>Close</Button>{action}</div>
    </Dialog>
  );
}

interface WriteProps {
  room: Room;
  message: Message | null;
  saved: Deliverable | null;
  onSaved: (deliverable: Deliverable) => void;
  /** Somebody else changed the draft. The text typed here stays. */
  onStale: (deliverable: Deliverable) => void;
  onClose: () => void;
}
function Write({ room, message, saved, onSaved, onStale, onClose }: WriteProps) {
  const { store } = useShell();
  const url = useFileUrl();
  const id = useId();
  const version = saved?.versions[0];
  const [title, setTitle] = useState(version?.title ?? '');
  const [caption, setCaption] = useState(version?.caption ?? '');
  const [dueOn, setDueOn] = useState(saved?.dueOn ?? '');
  const [typedClient, setClient] = useState(saved?.project.label ?? null);
  const [typedEmail, setEmail] = useState(version?.reviewerEmail ?? null);
  const own = message?.deletedAt ? [] : (message?.files ?? []).filter((file) => !isSound(file));
  // The next picture is often in the channel already.
  const recent = useQuery({
    queryKey: ['files', store.userId, store.id, room.id, 'recent'],
    queryFn: ({ signal }) => store.api.get<FilePage>(`/files?${new URLSearchParams({ room: room.id, limit: '4' })}`, { signal }),
    enabled: !own.length,
  }).data;
  const pictures: FileRef[] = own.length ? own : (recent?.files ?? []).filter((file) => !isSound(file));
  const [picture, setPicture] = useState<Choice>(version ? (version.image ? 'keep' : 'none') : (own[0]?.id ?? 'none'));
  const [uploads] = useState(() => store.uploads(room.id));
  const added = useStore(uploads).items;
  const [problems, setProblems] = useState<string[]>([]);
  const [leaving, setLeaving] = useState(false);
  /** An answer can get lost on its way. The same content again then finds what it created instead of adding a second draft. */
  const attempt = useRef({ content: '', requestId: '' });
  // Whatever wasn't used is taken off the server again. What a draft uses has its own copy.
  useEffect(() => () => uploads.clear(), [uploads]);

  // Whoever got the last request from this channel usually gets the next one too. It can be changed, and is shown again before anything goes out.
  const last = useQuery({
    queryKey: [...reviewsKey(store), 'last', room.id],
    queryFn: ({ signal }) => store.api.get<ReviewPage>(`/reviews?${new URLSearchParams({ room: room.id, limit: '1' })}`, { signal }),
    enabled: !saved,
  }).data?.reviews[0];
  const clients = useQuery(clientsQuery(store)).data;
  const client = typedClient ?? last?.client ?? '';
  const email = typedEmail ?? last?.reviewerEmail ?? '';

  const chosen = added.find((item) => item.key === picture);
  const form = useForm(ReviewForm, async (value) => {
    const { client: name, dueOn: due, ...content } = value;
    if (!saved || !version) {
      const now = JSON.stringify(value);
      if (attempt.current.content !== now) attempt.current = { content: now, requestId: crypto.randomUUID() };
      return onSaved(await store.api.post<Deliverable>('/deliverables', { ...value, requestId: attempt.current.requestId, messageId: message!.id }));
    }
    try {
      let result = saved;
      if (name !== saved.project.label || due !== saved.dueOn) result = await store.api.patch<Deliverable>(`/deliverables/${saved.id}`, { client: name, dueOn: due });
      if (content.image !== 'keep' || content.title !== version.title || content.caption !== version.caption || content.reviewerEmail !== version.reviewerEmail) {
        result = await store.api.patch<Deliverable>(`/versions/${version.id}`, { ...content, revision: version.revision });
      }
      onSaved(result);
    } catch (error) {
      if (!isCode(error, 'stale_version')) throw error;
      const current = await store.api.get<Deliverable>(`/deliverables/${saved.id}`);
      if (current.versions[0]?.id !== version.id || current.versions[0].state !== 'draft') throw new Explained('This draft was sent or discarded in the meantime. Copy your text before you close this.', { cause: error });
      onStale(current);
      throw new Explained('Somebody else changed this draft in the meantime. If you save again, your text replaces theirs.', { cause: error });
    }
  });
  const image = picture === 'keep' ? ('keep' as const) : picture === 'none' ? null : { fileId: chosen ? (chosen.ref?.id ?? '') : picture };
  const touched = title !== (version?.title ?? '') || caption !== (version?.caption ?? '') || added.length > 0;
  const pick = (next: Choice) => {
    setPicture(next);
    form.change('caption');
  };
  const addPicture = (file: File | undefined) => {
    if (!file) return;
    setProblems(uploads.add([file]));
    const newest = uploads.state.items.at(-1);
    if (newest?.file === file) pick(newest.key);
  };
  const quote = message && !message.deletedAt ? plainText(message.body, message.mentions) : '';

  return (
    <Dialog title={version && version.ordinal > 1 ? `Prepare version ${version.ordinal}` : 'Request a review'} onClose={() => (touched && !leaving ? setLeaving(true) : onClose())} wide>
      <form
        className="request"
        onSubmit={(event) => {
          event.preventDefault();
          form.run({ client, title, caption, reviewerEmail: email, dueOn: dueOn || null, image }, event.currentTarget);
        }}
        onInput={(event) => form.change((event.target as HTMLInputElement).name)}
        noValidate
      >
        <p className="sub request-lead">Your client sees one title, one picture and one caption. Nothing else from this conversation goes along.</p>
        <fieldset className="request-part">
          <legend>What the client sees</legend>
          <Field label="Title" name="title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={REVIEW_LIMITS.titleChars} placeholder="Summer campaign, first post" autoComplete="off" data-autofocus error={form.fields.title} />
          <div className="field" role="radiogroup" aria-labelledby={`${id}-picture`}>
            <span className="label" id={`${id}-picture`}>Picture</span>
            <div className="tiles">
              {version?.image ? <Tile name={`${id}-p`} checked={picture === 'keep'} onPick={() => pick('keep')} label="The picture this version has now"><img src={versionPicture(store, version, 'preview')} alt="" /></Tile> : null}
              {pictures.map((file) => <Tile key={file.id} name={`${id}-p`} checked={picture === file.id} onPick={() => pick(file.id)} label={file.name}><img src={url(file.id, 'preview')} alt="" /></Tile>)}
              {added.map((item) => <Tile key={item.key} name={`${id}-p`} checked={picture === item.key} onPick={() => pick(item.key)} label={item.file.name}><img src={item.url} alt="" /><Progress item={item} /></Tile>)}
              <label className="tile add">
                <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={(event) => { addPicture(event.target.files?.[0]); event.target.value = ''; }} />
                <Icon as={Images} size={20} />Another
              </label>
              <Tile name={`${id}-p`} checked={picture === 'none'} onPick={() => pick('none')} label="No picture"><span className="tile-words"><Icon as={X} size={20} />None</span></Tile>
            </div>
            {chosen?.state === 'failed' ? <p className="error" role="alert">{chosen.error} <button type="button" className="link" onClick={() => uploads.retry(chosen.key)}>Try again</button></p> : null}
            {problems.map((text) => <p key={text} className="error" role="alert">{text}</p>)}
            {form.fields.image ? <p className="error">{form.fields.image}</p> : null}
          </div>
          <div className="field">
            <div className="field-top">
              <label htmlFor={`${id}-caption`}>Caption</label>
              {quote && !caption ? <button type="button" className="link" onClick={() => { setCaption(quote.slice(0, REVIEW_LIMITS.captionChars)); form.change('caption'); }}>Use the message’s text</button> : null}
            </div>
            <textarea id={`${id}-caption`} name="caption" className="textarea" dir="auto" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={REVIEW_LIMITS.captionChars} placeholder="The words that will be published" aria-invalid={form.fields.caption ? true : undefined} aria-describedby={form.fields.caption ? `${id}-caption-note` : undefined} />
            {form.fields.caption ? <p id={`${id}-caption-note`} className="error">{form.fields.caption}</p> : null}
          </div>
        </fieldset>
        <fieldset className="request-part">
          <legend>Who decides</legend>
          <div className="pair">
            <Field label="Client" name="client" value={client} onChange={(event) => setClient(event.target.value)} maxLength={REVIEW_LIMITS.clientChars} list={`${id}-clients`} placeholder="Sola Drinks" autoComplete="off" error={form.fields.client} hint={<ClientHint name={client} clients={clients} />} />
            <Field label="Their email" name="reviewerEmail" type="email" inputMode="email" autoCapitalize="none" spellCheck={false} autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nora@example.com" error={form.fields.reviewerEmail} hint="Only this mailbox can open the review and answer." />
          </div>
          <datalist id={`${id}-clients`}>{clients?.projects.filter((project) => !project.archivedAt).map((project) => <option key={project.id} value={project.label} />)}</datalist>
          <Field label="Answer needed by" name="dueOn" type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} error={form.fields.dueOn} hint="Optional. Only your team sees this date." />
        </fieldset>
        <FormError>{form.error}</FormError>
        {leaving ? (
          <div className="modal-actions stay asking" role="alert">
            <span>{saved ? 'Close without saving your changes?' : 'Discard what you wrote?'}</span>
            <Button ref={(button) => button?.focus()} onClick={() => setLeaving(false)}>Keep writing</Button>
            <Button variant="danger" onClick={onClose}>{saved ? 'Close' : 'Discard'}</Button>
          </div>
        ) : (
          <div className="modal-actions stay">
            <Button onClick={() => (touched ? setLeaving(true) : onClose())}>Cancel</Button>
            <Button type="submit" variant="primary" busy={form.busy} disabled={chosen !== undefined && !chosen.ref}>{chosen?.state === 'uploading' ? 'Uploading…' : 'Preview'}</Button>
          </div>
        )}
      </form>
    </Dialog>
  );
}

function Tile({ name, checked, label, onPick, children }: { name: string; checked: boolean; label: string; onPick: () => void; children: ReactNode }) {
  return (
    <label className="tile" title={label}>
      <input type="radio" name={name} className="sr-only" checked={checked} onChange={onPick} aria-label={label} />
      {children}
    </label>
  );
}
const Progress = ({ item }: { item: Attachment }) => (item.state === 'uploading' ? <progress max={1} value={item.progress} aria-label={`Uploading ${item.file.name}`} /> : null);

/** Whether the name is a client already, or would become one more of those the plan allows. */
function ClientHint({ name, clients }: { name: string; clients: ProjectList | undefined }) {
  const typed = name.trim().toLowerCase();
  const known = clients?.projects.find((project) => project.label.toLowerCase() === typed);
  if (known?.archivedAt) return 'This client is archived. Restore it under All reviews, Clients.';
  if (typed && clients && !known && clients.active >= clients.limit) return `A new client, but all ${clients.limit} active ones of your plan are in use. Archive one under All reviews, Clients.`;
  if (typed && clients && !known) return `A new client, number ${clients.active + 1} of the ${clients.limit} active ones your plan allows. Everyone in the workspace can see the name.`;
  return 'Everyone in the workspace can see this name. The client doesn’t.';
}

/** Exactly what will be on the client's screen, and in front of it the mailbox it goes to. */
function Check({ request, onChange, onWrite, onLater, onClose }: { request: Deliverable; onChange: (deliverable: Deliverable) => void; onWrite: () => void; onLater: () => void; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The same draft again under the same key goes out only once. */
  const last = useRef({ what: '', key: '' });
  const version = request.versions[0]!;
  const send = async () => {
    const what = `${version.id}/${version.revision}`;
    if (last.current.what !== what) last.current = { what, key: crypto.randomUUID() };
    setBusy(true);
    setProblem(null);
    try {
      onChange(await store.api.post<Deliverable>(`/versions/${version.id}/send`, { key: last.current.key, revision: version.revision, reviewerEmail: version.reviewerEmail }));
      toast(`On its way to ${version.reviewerEmail}.`);
      onClose();
    } catch (error) {
      setBusy(false);
      if (!isCode(error, 'stale_version')) return setProblem(messageOf(error));
      const current = await store.api.get<Deliverable>(`/deliverables/${request.id}`).catch(() => null);
      if (current?.versions[0]?.state !== 'draft') return setProblem('This draft was sent or discarded in the meantime.');
      onChange(current);
      setProblem('Somebody else changed this draft. This is how it looks now. Check it again.');
    }
  };
  return (
    <Dialog title="Check it once more" onClose={onLater} wide>
      <div className="check-to"><Icon as={Mail} size={20} /><p>To <b>{version.reviewerEmail}</b><small>They open it with a code from this mailbox. Nobody else can.</small></p></div>
      <div className="as-client" role="group" aria-label="What the client sees">
        <p><b>{view.workspace.name}</b> asks for your decision</p>
        <h3 dir="auto">{version.title}</h3>
        <Sheet picture={version.image && { src: versionPicture(store, version), width: version.image.width, height: version.image.height, alt: `The picture of “${version.title}”` }} caption={version.caption} />
      </div>
      <p className="assure"><Icon as={LockKeyhole} size={17} />This is all of it. Messages, names, comments and file names stay here.</p>
      {problem ? <div className="notice error" role="alert"><Icon as={CircleAlert} />{problem}</div> : null}
      <div className="modal-actions stay">
        <Button variant="quiet" className="first" disabled={busy} onClick={onWrite}>Back to editing</Button>
        <Button disabled={busy} onClick={onLater}>Keep as draft</Button>
        <Button variant="primary" busy={busy} onClick={() => void send()}><Icon as={SendHorizontal} size={16} />Send for review</Button>
      </div>
    </Dialog>
  );
}
