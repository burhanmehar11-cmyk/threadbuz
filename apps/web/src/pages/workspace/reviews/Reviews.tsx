import type { Project, ReviewSummary, ReviewView } from '@threadbuz/contracts';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { messageOf } from '../../../data/api.ts';
import { clientsQuery, queueQuery, versionPicture } from '../../../data/reviews.ts';
import { mayShare, reviewStatus } from '../../../lib/reviews.ts';
import { useStore } from '../../../lib/store.ts';
import { calendarDay, fullDate, when } from '../../../lib/time.ts';
import { personOf, roomLabel, useWorkspaceView } from '../../../lib/view.ts';
import { Avatar } from '../../../ui/Avatar.tsx';
import { Button, IconButton } from '../../../ui/Button.tsx';
import { Dialog } from '../../../ui/Dialog.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { FormError } from '../../../ui/Field.tsx';
import { ArrowLeft, ClipboardCheck, Ellipsis, FileText, Icon } from '../../../ui/Icon.tsx';
import { Menu, type Anchor } from '../../../ui/Menu.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { isManager, useShell } from '../context.ts';
import { Brand, OpenPage } from './ClientPage.tsx';
import { ReviewDetail, StateTag } from './ReviewDetail.tsx';

const VIEWS: readonly [ReviewView, label: string, empty: string][] = [
  ['all', 'All', ''],
  ['action', 'Needs you', 'Nothing waits for you. Drafts, change requests and links that ran out appear here.'],
  ['waiting', 'Waiting on client', 'No client has an open request right now.'],
  ['overdue', 'Overdue', 'Every answer is in time.'],
  ['approved', 'Approved', 'No approvals yet.'],
  ['withdrawn', 'Withdrawn', 'Nothing was withdrawn.'],
];

/** Everything that went to clients, or is about to. */
export function Reviews({ tab }: { tab: 'requests' | 'clients' }) {
  const { go } = useShell();
  return (
    <>
      <header className="page-head"><h1>All reviews</h1></header>
      <nav className="tabs" aria-label="Reviews">
        {([['requests', 'Requests', 'reviews'], ['clients', 'Clients', 'reviews/clients']] as const).map(([id, label, path]) => (
          <button key={id} type="button" className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => go(path)}>{label}</button>
        ))}
      </nav>
      {tab === 'clients' ? <Clients /> : <ReviewList />}
    </>
  );
}

/** One request on a page of its own, where the letter about a decision leads. */
export function OneReview({ id }: { id: string }) {
  const { go } = useShell();
  return (
    <>
      <header className="page-head"><IconButton icon={ArrowLeft} label="All reviews" onClick={() => go('reviews')} /><h1>Client review</h1></header>
      <div className="page-body"><ReviewDetail id={id} level={2} onGone={() => go('reviews', { replace: true })} /></div>
    </>
  );
}

/** The queue, of the whole workspace or of one channel. */
export function ReviewList({ roomId }: { roomId?: string }) {
  const { store } = useShell();
  const boot = useStore(store).boot!;
  const [params, setParams] = useSearchParams();
  const [own, setOwn] = useState<ReviewView>('all');
  // On its own page the choice is part of the address, so going back from a request finds it again.
  const asked = VIEWS.find(([id]) => id === params.get('view'))?.[0] ?? 'all';
  const view = roomId ? own : asked;
  const choose = (next: ReviewView) => (roomId ? setOwn(next) : setParams(next === 'all' ? {} : { view: next }, { replace: true }));
  const list = useInfiniteQuery({ ...queueQuery(store, { view, roomId }), placeholderData: (previous) => previous });
  const counts = list.data?.pages[0]?.counts;
  const reviews = list.data?.pages.flatMap((page) => page.reviews) ?? [];

  if (list.isPending) return <div className="empty"><span className="spinner" role="status" aria-label="Loading reviews" /></div>;
  if (!counts) return <Empty icon={ClipboardCheck} title="Couldn’t load the reviews" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{messageOf(list.error)}</Empty>;
  if (!counts.all) return <NoReviews ready={reviewStatus(boot).ready} allowed={mayShare(boot)} manages={isManager(boot.me.role)} here={roomId !== undefined} />;
  return (
    <div className="queue">
      <div className="chips" role="group" aria-label="Show">
        {VIEWS.filter(([id]) => counts[id] || id === view || id === 'all').map(([id, label]) => (
          <button key={id} type="button" className="chip" aria-pressed={id === view} onClick={() => choose(id)}>{label} <span>{counts[id]}</span></button>
        ))}
      </div>
      {reviews.length ? (
        <ul className="queue-list" aria-busy={list.isPlaceholderData}>
          {reviews.map((review) => <ReviewRow key={review.deliverableId} review={review} here={roomId !== undefined} />)}
        </ul>
      ) : (
        <Empty icon={ClipboardCheck} title="Nothing here">{VIEWS.find(([id]) => id === view)![2]}</Empty>
      )}
      {list.hasNextPage ? <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show older reviews</Button> : null}
    </div>
  );
}

function NoReviews({ ready, allowed, manages, here }: { ready: boolean; allowed: boolean; manages: boolean; here: boolean }) {
  return (
    <Empty icon={ClipboardCheck} title={here ? 'No reviews in this channel yet' : 'No client reviews yet'}>
      {!ready
        ? `Clients open a review with a code from their mailbox, and this server can’t send email yet.${manages ? ' Add a mail service to its settings to turn reviews on.' : ''}`
        : allowed
          ? 'Open the menu of a message with the work in it and choose “Request review”. Your client gets one picture and one caption, and answers without an account.'
          : 'When a colleague asks a client to approve something, you can follow it here. An owner or admin can allow you to ask clients as well.'}
    </Empty>
  );
}

export function ReviewRow({ review, here = false }: { review: ReviewSummary; here?: boolean }) {
  const view = useWorkspaceView();
  const { store, go } = useShell();
  const room = here ? undefined : view.rooms.find((item) => item.id === review.roomId);
  const owner = personOf(view, review.ownerId);
  return (
    <li>
      <button type="button" className="queue-row" onClick={() => go(`reviews/${review.deliverableId}`)}>
        <span className="queue-pic">{review.image ? <img src={versionPicture(store, { id: review.versionId, revision: 0 }, 'preview')} alt="" loading="lazy" decoding="async" /> : <Icon as={FileText} size={22} />}</span>
        <span className="queue-what">
          <b className="truncate" dir="auto">{review.title}</b>
          <small className="truncate">{review.client} · v{review.ordinal}{room ? ` · ${roomLabel(view, room)}` : ''} · {review.reviewerEmail}</small>
        </span>
        <span className="queue-state">
          <StateTag version={review} />
          {review.drafting ? <span className="tag">Next in preparation</span> : null}
          {review.closed ? <span className="tag">Done</span> : null}
          {review.overdue ? <span className="tag error">Overdue</span> : null}
        </span>
        <small className="queue-when" title={fullDate(review.updatedAt)}>{review.dueOn && review.state !== 'approved' && !review.closed ? <span>Due {calendarDay(review.dueOn)}</span> : null}<span>{review.remindedAt && review.state === 'pending' ? `Reminded ${when(review.remindedAt)}` : when(review.updatedAt)}</span></small>
        <span className="queue-owner" title={`${owner.displayName} is responsible`}><Avatar id={review.ownerId} name={owner.displayName} src={owner.avatar} size={28} /><span className="sr-only">{owner.displayName} is responsible</span></span>
      </button>
    </li>
  );
}

/** Each active client is one of the active projects a plan allows. */
function Clients() {
  const { store, go } = useShell();
  const toast = useToast();
  const boot = useStore(store).boot!;
  const list = useQuery(clientsQuery(store));
  /** Whose page is being set up. An empty name is a new client. */
  const [branding, setBranding] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ anchor: Anchor; client: Project } | null>(null);
  const [renaming, setRenaming] = useState<Project | null>(null);
  const change = useMutation({
    mutationFn: ({ client, ...input }: { client: Project; label?: string; archived?: boolean }) => store.api.patch(`/projects/${client.id}`, input),
    onSuccess: () => {
      setRenaming(null);
      store.reviewsChanged();
    },
  });
  const archive = (client: Project, archived: boolean) =>
    change.mutate({ client, archived }, { onSuccess: () => toast(archived ? `${client.label} is archived.` : `${client.label} is active again.`), onError: (error) => toast(messageOf(error), { tone: 'error' }) });

  if (list.isPending) return <div className="empty"><span className="spinner" role="status" aria-label="Loading clients" /></div>;
  if (!list.data) return <Empty icon={ClipboardCheck} title="Couldn’t load the clients" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{messageOf(list.error)}</Empty>;
  const { projects, active, limit } = list.data;
  const allowed = mayShare(boot);
  const setup = opening === null ? null : <OpenPage client={opening} onClose={() => setOpening(null)} />;
  if (!projects.length) return <><Empty icon={ClipboardCheck} title="No clients yet" action={allowed ? <Button variant="primary" onClick={() => setOpening('')}>New client page</Button> : undefined}>A client is added with the first request that goes to them, or with a page of their own.</Empty>{setup}</>;
  return (
    <div className="page-body">
      <section className="panel wide" aria-labelledby="clients">
        <div className="panel-head"><h2 id="clients">Clients</h2><span className="tag">{active} of {limit} active</span>{isManager(boot.me.role) ? <Button onClick={() => setBranding(true)}>Logo and colour</Button> : null}{allowed ? <Button onClick={() => setOpening('')}>New client page</Button> : null}</div>
        <p className="sub">Each active client counts as one active project of your plan. Archive a client to make room. What they already have open stays open, and nothing is lost.</p>
        <ul className="rows">
          {projects.map((client) => (
            <li key={client.id} className="person">
              <span className="stack"><b className="truncate" dir="auto">{client.label}</b><small>{client.reviews} {client.reviews === 1 ? 'request' : 'requests'}{client.archivedAt ? ` · Archived ${when(client.archivedAt)}` : ''}</small></span>
              <span className="push" />
              {client.page ? <Button onClick={() => go(`reviews/clients/${client.id}`)}><span className="sr-only">{client.label}: </span>Client page</Button> : null}
              {client.archivedAt ? <span className="tag">Archived</span> : null}
              {allowed ? <IconButton icon={Ellipsis} label={`Actions for ${client.label}`} aria-haspopup="menu" onClick={(event) => setMenu({ anchor: { element: event.currentTarget }, client })} /> : null}
            </li>
          ))}
        </ul>
      </section>
      {menu ? (
        <Menu
          anchor={menu.anchor}
          label={`Actions for ${menu.client.label}`}
          items={[
            ...(menu.client.page || menu.client.archivedAt ? [] : [{ label: 'Set up a client page', onSelect: () => setOpening(menu.client.label) }]),
            { label: 'Rename', onSelect: () => { change.reset(); setRenaming(menu.client); } },
            menu.client.archivedAt ? { label: 'Restore', onSelect: () => archive(menu.client, false) } : { label: 'Archive', onSelect: () => archive(menu.client, true) },
          ]}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {setup}
      {branding ? <Brand onClose={() => setBranding(false)} /> : null}
      {renaming ? (
        <Dialog title={`Rename ${renaming.label}`} onClose={() => setRenaming(null)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              change.mutate({ client: renaming, label: String(new FormData(event.currentTarget).get('label')) });
            }}
          >
            <div className="field">
              <label htmlFor="client-label">Name</label>
              <input id="client-label" name="label" className="input" required maxLength={80} defaultValue={renaming.label} data-autofocus />
              <p className="hint">{renaming.page ? 'The client sees this name on their page.' : 'Clients only see this name on a page of their own.'}</p>
            </div>
            <FormError>{change.error ? messageOf(change.error) : null}</FormError>
            <div className="modal-actions"><Button onClick={() => setRenaming(null)}>Cancel</Button><Button type="submit" variant="primary" busy={change.isPending}>Rename</Button></div>
          </form>
        </Dialog>
      ) : null}
    </div>
  );
}
