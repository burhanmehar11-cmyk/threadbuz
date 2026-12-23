import type { Deliverable, ReviewVersion, RoomMembers, UpdateReviewInput } from '@threadbuz/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { isCode, messageOf } from '../../../data/api.ts';
import { keepRequest, requestQuery, versionPicture } from '../../../data/reviews.ts';
import { mayShare, REVIEW_LABEL, REVIEW_TONE } from '../../../lib/reviews.ts';
import { useStore } from '../../../lib/store.ts';
import { calendarDay, fullDate, when } from '../../../lib/time.ts';
import { personOf, roomLabel, useWorkspaceView } from '../../../lib/view.ts';
import { Sheet } from '../../../review/Sheet.tsx';
import { Avatar } from '../../../ui/Avatar.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Dialog } from '../../../ui/Dialog.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { Check, ClipboardCheck, Icon, PenLine } from '../../../ui/Icon.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { useShell } from '../context.ts';
import { ReceiptDialog } from './Receipt.tsx';
import { RequestReview } from './RequestReview.tsx';

/** Where the headings begin, below the title of the page or the dialog around them. */
type Level = 2 | 3;

/** One request with all its versions. The same thing in a dialog over a conversation and on a page of its own. */
export function ReviewDetail({ id, level, onGone }: { id: string; level: Level; onGone: () => void }) {
  const { store, go, open } = useShell();
  const query = useQuery(requestQuery(store, id));
  // A draft that a colleague discards is still in the cache, and must not stay on the screen.
  const gone = isCode(query.error, 'not_found');
  // Known to be out of date when it is opened. Shown for a moment, its buttons would change under somebody's finger.
  const outdated = query.isStale && query.isFetching && !query.isFetchedAfterMount;
  if (query.data && !gone && !outdated) return <Request key={id} request={query.data} level={level} onGone={onGone} />;
  if (query.isPending || outdated) return <div className="empty"><span className="spinner" role="status" aria-label="Loading the review" /></div>;
  return gone ? (
    <Empty icon={ClipboardCheck} title="This review isn’t available" action={<Button onClick={() => { open(null); go('reviews'); }}>All reviews</Button>}>It may have been discarded, or it belongs to a channel you can’t read.</Empty>
  ) : (
    <Empty icon={ClipboardCheck} title="Couldn’t load this review" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{messageOf(query.error)}</Empty>
  );
}

type Asking = { what: 'withdraw' | 'discard'; version: ReviewVersion } | { what: 'receipt'; version: ReviewVersion } | { what: 'write' | 'check' } | { what: 'team' } | null;

function Request({ request, level, onGone }: { request: Deliverable; level: Level; onGone: () => void }) {
  const view = useWorkspaceView();
  const { store, go, open } = useShell();
  const toast = useToast();
  const boot = useStore(store).boot!;
  const [asking, setAsking] = useState<Asking>(null);
  const close = () => setAsking(null);
  const act = useMutation({
    mutationFn: ({ work }: { work: () => Promise<Deliverable>; done?: string; then?: Asking }) => work(),
    onSuccess: (result, { done, then }) => {
      keepRequest(store, result);
      if (done) toast(done);
      setAsking(then ?? null);
    },
    onError: (error) => {
      toast(messageOf(error), { tone: 'error' });
      setAsking(null);
      // What is on the screen was probably out of date.
      store.reviewsChanged();
    },
  });

  const room = view.rooms.find((item) => item.id === request.roomId);
  const status = view.workspaces.find((item) => item.id === view.workspace.id)?.status;
  const present = room?.joined === true && status === 'active';
  const shares = present && !room.archivedAt && mayShare(boot);
  const mine = request.ownerId === view.me.userId;
  const [newest, before] = request.versions as [ReviewVersion, ReviewVersion?];
  const drafting = newest.state === 'draft';
  const open_ = drafting ? [newest, ...(before ? [before] : [])] : [newest];
  const older = request.versions.slice(open_.length);
  const post = (path: string) => store.api.post<Deliverable>(path);
  const change = (input: UpdateReviewInput) => store.api.patch<Deliverable>(`/deliverables/${request.id}`, input);
  const settled = newest.state !== 'draft' && newest.state !== 'pending';
  const owner = personOf(view, request.ownerId);
  const Heading = `h${level}` as const;

  const actionsFor = (version: ReviewVersion): ReactNode => {
    const part = present && (shares || mine || version.authorId === view.me.userId || version.sentBy === view.me.userId);
    const next = shares && version === newest ? <Button variant={version.state === 'approved' ? 'default' : 'primary'} busy={act.isPending} onClick={() => act.mutate({ work: () => post(`/deliverables/${request.id}/versions`), then: { what: 'write' } })}>Prepare version {version.ordinal + 1}</Button> : null;
    const receipt = version.decision ? <Button onClick={() => setAsking({ what: 'receipt', version })}>Receipt</Button> : null;
    if (version.state === 'draft') {
      return (
        <>
          {shares ? <><Button variant="primary" onClick={() => setAsking({ what: 'check' })}>Preview and send</Button><Button onClick={() => setAsking({ what: 'write' })}>Edit</Button></> : null}
          {part ? <Button variant="quiet" onClick={() => setAsking({ what: 'discard', version })}>Discard draft</Button> : null}
        </>
      );
    }
    if (version.state === 'pending') {
      return (
        <>
          {shares ? <Button busy={act.isPending} onClick={() => act.mutate({ work: () => post(`/versions/${version.id}/resend`), done: `A new link is on its way to ${version.reviewerEmail}. The one before stops working.` })}>Send the link again</Button> : null}
          {next ? <Button busy={act.isPending} onClick={() => act.mutate({ work: () => post(`/deliverables/${request.id}/versions`), then: { what: 'write' } })}>Prepare version {version.ordinal + 1}</Button> : null}
          {part ? <Button variant="quiet" onClick={() => setAsking({ what: 'withdraw', version })}>Withdraw</Button> : null}
        </>
      );
    }
    return <>{next}{receipt}</>;
  };

  return (
    <div className="request-detail">
      {open_.map((version) => <Version key={version.id} version={version} heading={Heading} actions={actionsFor(version)} />)}
      <section className="request-team" aria-label="For your team">
        <dl className="facts-list">
          <div><dt>Client</dt><dd>{request.project.label}{request.project.archived ? ' (archived)' : ''}</dd></div>
          <div><dt>Responsible</dt><dd className="who"><Avatar id={request.ownerId} name={owner.displayName} src={owner.avatar} size={22} />{owner.displayName}</dd></div>
          <div><dt>Answer needed by</dt><dd>{request.dueOn ? calendarDay(request.dueOn) : 'No date'}{request.overdue ? <> <span className="tag error">Overdue</span></> : null}</dd></div>
          <div><dt>Started in</dt><dd>{room ? <button type="button" className="link" onClick={() => { open(null); go(`c/${request.roomId}${request.rootId ? `/t/${request.rootId}` : ''}?m=${request.messageId}`); }}>{roomLabel(view, room)}</button> : 'A channel you left'}</dd></div>
        </dl>
        {present && (shares || mine) ? (
          <div className="request-buttons">
            <Button onClick={() => setAsking({ what: 'team' })}>Change</Button>
            {request.closedAt ? <Button busy={act.isPending} onClick={() => act.mutate({ work: () => change({ closed: false }) })}>Open again</Button> : settled ? <Button busy={act.isPending} onClick={() => act.mutate({ work: () => change({ closed: true }), done: 'Done. It no longer waits for anyone.' })}><Icon as={Check} size={16} />Mark as done</Button> : null}
          </div>
        ) : null}
        {request.closedAt ? <p className="sub">Marked as done {when(request.closedAt)}.</p> : null}
      </section>
      {older.length ? (
        <section className="request-history" aria-labelledby={`history-${request.id}`}>
          <Heading id={`history-${request.id}`}>Earlier versions</Heading>
          {older.map((version) => (
            <details key={version.id}>
              <summary><b>Version {version.ordinal}</b><StateTag version={version} /><small>{version.endedAt ? when(version.endedAt) : ''}</small></summary>
              <Version version={version} heading={level === 2 ? 'h3' : 'h4'} actions={actionsFor(version)} inHistory />
            </details>
          ))}
        </section>
      ) : null}

      {room && (asking?.what === 'write' || asking?.what === 'check') ? <RequestReview key={newest.id} room={room} draft={request} start={asking.what} onClose={close} /> : null}
      {asking?.what === 'receipt' ? <ReceiptDialog version={asking.version} onClose={close} /> : null}
      {asking?.what === 'team' ? <TeamFacts request={request} mayRename={shares} onSave={(input) => change(input).then((result) => { keepRequest(store, result); close(); })} onClose={close} /> : null}
      {asking?.what === 'withdraw' ? (
        <Dialog title={`Withdraw version ${asking.version.ordinal}?`} onClose={close}>
          <p>The link stops working at once, and {asking.version.reviewerEmail} can no longer answer. The version stays here as part of the record.</p>
          <div className="modal-actions">
            <Button onClick={close}>Cancel</Button>
            <Button variant="danger" data-autofocus busy={act.isPending} onClick={() => act.mutate({ work: () => post(`/versions/${asking.version.id}/withdraw`), done: 'Withdrawn. The link no longer works.' })}>Withdraw</Button>
          </div>
        </Dialog>
      ) : null}
      {asking?.what === 'discard' ? (
        <Dialog title="Discard this draft?" onClose={close}>
          <p>{request.versions.length > 1 ? 'What was sent before stays as it is.' : 'It was never sent, so nothing of it remains.'}</p>
          <div className="modal-actions">
            <Button onClick={close}>Cancel</Button>
            <Button
              variant="danger"
              data-autofocus
              onClick={() =>
                void store.api.del<{ deliverable: Deliverable | null }>(`/versions/${asking.version.id}`).then(
                  ({ deliverable }) => {
                    close();
                    toast('Draft discarded.');
                    if (deliverable) return keepRequest(store, deliverable);
                    onGone();
                    store.reviewsChanged();
                  },
                  (error: unknown) => toast(messageOf(error), { tone: 'error' }),
                )
              }
            >
              Discard
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}

export const StateTag = ({ version }: { version: Pick<ReviewVersion, 'state'> }) => <span className={`tag ${REVIEW_TONE[version.state]}`}>{REVIEW_LABEL[version.state]}</span>;

/** What the client sees of a version, and beside it what happened to it. */
function Version({ version, heading: Heading, actions, inHistory }: { version: ReviewVersion; heading: 'h2' | 'h3' | 'h4'; actions: ReactNode; inHistory?: boolean }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const name = (userId: string) => (userId === view.me.userId ? 'you' : personOf(view, userId).displayName);
  const { decision, image } = version;
  return (
    <section className="request-version" aria-label={`Version ${version.ordinal}`}>
      <div className="request-work">
        <Sheet picture={image && { src: versionPicture(store, version), width: image.width, height: image.height, alt: `The picture of “${version.title}”, version ${version.ordinal}` }} caption={version.caption} />
      </div>
      <div className="request-side">
        {inHistory ? null : <p className="request-state"><b>Version {version.ordinal}</b><StateTag version={version} /></p>}
        <Heading dir="auto">{version.title}</Heading>
        {decision ? (
          <figure className={`verdict ${REVIEW_TONE[decision.outcome]}`}>
            <figcaption><Icon as={decision.outcome === 'approved' ? Check : PenLine} size={17} /><span>{decision.outcome === 'approved' ? 'Approved' : 'Changes requested'} by <b>{decision.email}</b> <time dateTime={decision.decidedAt} title={fullDate(decision.decidedAt)}>{when(decision.decidedAt)}</time></span></figcaption>
            {decision.feedback ? <blockquote dir="auto">{decision.feedback}</blockquote> : null}
          </figure>
        ) : null}
        <ul className="request-log">
          {version.state === 'draft' ? <li>For {version.reviewerEmail}. Last saved by {name(version.authorId)}. Nothing has been sent.</li> : null}
          {version.sentAt && version.sentBy ? <li>Sent to {version.reviewerEmail} by {name(version.sentBy)}, <time dateTime={version.sentAt} title={fullDate(version.sentAt)}>{when(version.sentAt)}</time></li> : null}
          {version.state === 'pending' ? <Letter version={version} /> : null}
          {version.remindedAt ? <li>Reminded {when(version.remindedAt)}</li> : null}
          {version.state === 'pending' && version.expiresAt ? <li>The link works until {when(version.expiresAt)}</li> : null}
          {version.state === 'expired' && version.endedAt ? <li>Nobody answered before {when(version.endedAt)}</li> : null}
          {version.state === 'withdrawn' && version.endedAt ? <li>Withdrawn {when(version.endedAt)}</li> : null}
          {version.state === 'superseded' && version.endedAt ? <li>Replaced by the next version {when(version.endedAt)}</li> : null}
        </ul>
        <div className="request-buttons">{actions}</div>
      </div>
    </section>
  );
}
/** Whether the letter has left. Nobody can know for certain that it arrived. */
function Letter({ version }: { version: ReviewVersion }) {
  if (!version.letter) return null;
  const text = {
    queued: 'The email is on its way out…',
    failed: 'The email couldn’t be delivered. Check the address, then send the link again or prepare a new version.',
    sent: 'The email has left. If it doesn’t arrive, ask them to look in the spam folder.',
  }[version.letter];
  return <li className={version.letter === 'failed' ? 'error' : undefined}><span role="status">{text}</span></li>;
}

/** What only the team sees: the client’s name, who is responsible, and until when. */
function TeamFacts({ request, mayRename, onSave, onClose }: { request: Deliverable; mayRename: boolean; onSave: (input: UpdateReviewInput) => Promise<void>; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const [client, setClient] = useState(request.project.label);
  const [ownerId, setOwner] = useState(request.ownerId);
  const [dueOn, setDueOn] = useState(request.dueOn ?? '');
  const members = useQuery({ queryKey: ['room-members', store.id, request.roomId], queryFn: ({ signal }) => store.api.get<RoomMembers>(`/rooms/${request.roomId}/members`, { signal }) }).data?.userIds ?? [request.ownerId];
  const people = members.map((userId) => view.memberById.get(userId)).filter((member) => member?.status === 'active').sort((a, b) => a!.displayName.localeCompare(b!.displayName));
  const save = useMutation({
    mutationFn: () =>
      onSave({
        ...(client.trim() !== request.project.label ? { client } : {}),
        ...(ownerId !== request.ownerId ? { ownerId } : {}),
        ...((dueOn || null) !== request.dueOn ? { dueOn: dueOn || null } : {}),
      }),
  });
  return (
    <Dialog title="For your team" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <div className="field">
          <label htmlFor="request-client">Client</label>
          <input id="request-client" className="input" required maxLength={80} value={client} readOnly={!mayRename} onChange={(event) => setClient(event.target.value)} />
          <p className="hint">Moves this request to another client. To change a client’s name everywhere, go to All reviews, Clients.</p>
        </div>
        <div className="field">
          <label htmlFor="request-owner">Responsible</label>
          <select id="request-owner" className="select" value={ownerId} onChange={(event) => setOwner(event.target.value)}>
            {people.some((member) => member!.userId === request.ownerId) ? null : <option value={request.ownerId}>{personOf(view, request.ownerId).displayName}</option>}
            {people.map((member) => <option key={member!.userId} value={member!.userId}>{member!.displayName}</option>)}
          </select>
          <p className="hint">Gets the email when the client answers.</p>
        </div>
        <div className="field">
          <label htmlFor="request-due">Answer needed by</label>
          <input id="request-due" type="date" className="input" value={dueOn} onChange={(event) => setDueOn(event.target.value)} />
        </div>
        {save.error ? <div className="notice error" role="alert">{messageOf(save.error)}</div> : null}
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>Save</Button>
        </div>
      </form>
    </Dialog>
  );
}
