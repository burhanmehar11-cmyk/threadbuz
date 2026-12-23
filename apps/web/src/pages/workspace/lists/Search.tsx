import { searchTerms } from '@threadbuz/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { messageOf } from '../../../data/api.ts';
import { searchQuery, type Sought } from '../../../data/lists.ts';
import { usePersonal } from '../../../data/planning.ts';
import { queueQuery } from '../../../data/reviews.ts';
import { excerptOf, pathTo } from '../../../lib/activity.ts';
import { plainPreview } from '../../../lib/richtext.ts';
import { pieces } from '../../../lib/search.ts';
import { roomLabel, useWorkspaceView } from '../../../lib/view.ts';
import { Button, IconButton } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { Bookmark, Icon, Search, X } from '../../../ui/Icon.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { ShortAnswer } from '../Assist.tsx';
import { FoundNotes } from '../Content.tsx';
import { useShell } from '../context.ts';
import { Files } from '../Files.tsx';
import { ReviewRow } from '../reviews/Reviews.tsx';
import { Choices, Failed, Loading, MessageEntry, PageHead } from './parts.tsx';

const KINDS = [{ id: 'messages', label: 'Messages' }, { id: 'notes', label: 'Notes and tasks' }, { id: 'files', label: 'Files' }, { id: 'reviews', label: 'Reviews' }] as const;
type Kind = (typeof KINDS)[number]['id'];
/** Long enough to finish a word. */
const PAUSE_MS = 300;

/** The first moment of a day here, some days later if asked for. */
function dayStart(day: string, later = 0): string | undefined {
  const [year, month, date] = day.split('-').map(Number);
  const start = new Date(year!, month! - 1, date! + later);
  return Number.isNaN(start.getTime()) ? undefined : start.toISOString();
}

/** Everything this person may read, by its words. What is looked for is part of the address, so going back finds it again. */
export function SearchPage() {
  const view = useWorkspaceView();
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? '';
  const q = get('q');
  const kind: Kind = KINDS.find(({ id }) => id === get('type'))?.id ?? 'messages';
  const change = (values: Record<string, string>) =>
    setParams((old) => {
      const next = new URLSearchParams(old);
      for (const [key, value] of Object.entries(values)) if (value) next.set(key, value);
        else next.delete(key);
      return next;
    }, { replace: true });

  const { store } = useShell();
  const toast = useToast();
  const { searches, save } = usePersonal(store);
  const here = params.toString();
  const kept = searches.find(({ query }) => query === here);
  const keep = (next: typeof searches) => void save({ searches: next }).catch((error: unknown) => toast(messageOf(error), { tone: 'error' }));

  const [text, setText] = useState(q);
  const [asked, setAsked] = useState(q);
  if (q !== asked) {
    // Another address, for example after going back.
    setAsked(q);
    if (q !== text.trim()) setText(q);
  }
  useEffect(() => {
    if (text.trim() === q) return;
    const wait = setTimeout(() => change({ q: text.trim() }), PAUSE_MS);
    return () => clearTimeout(wait);
  });

  const rooms = view.rooms.filter((room) => room.joined || room.kind === 'public').sort((a, b) => Number(a.kind === 'dm') - Number(b.kind === 'dm') || roomLabel(view, a).localeCompare(roomLabel(view, b)));
  const people = view.members.filter((member) => member.status !== 'removed').sort((a, b) => a.displayName.localeCompare(b.displayName));
  const [room, from, since, until] = [get('in'), get('from'), get('since'), get('until')];
  const [start, end] = [since && dayStart(since), until && dayStart(until, 1)];
  const sought: Sought = { q, ...(room ? { room } : {}), ...(from ? { from } : {}), ...(start ? { since: start } : {}), ...(end ? { until: end } : {}) };
  const ready = searchTerms(q).length > 0;
  return (
    <>
      <PageHead title="Search" />
      <div className="queue">
        <form
          className="search-form"
          role="search"
          aria-label="Messages, files and reviews"
          onSubmit={(event) => {
            event.preventDefault();
            change({ q: text.trim() });
          }}
        >
          <span className="search-field">
            <Icon as={Search} size={18} />
            <input className="input" type="search" aria-label="Words to look for" placeholder="Words, or “an exact phrase”" maxLength={200} value={text} data-autofocus autoFocus onChange={(event) => setText(event.target.value)} />
          </span>
          <div className="search-filters">
            <select className="select" aria-label="Conversation" value={room} onChange={(event) => change({ in: event.target.value })}>
              <option value="">All conversations</option>
              {rooms.map((item) => <option key={item.id} value={item.id}>{roomLabel(view, item)}</option>)}
            </select>
            {kind === 'reviews' || kind === 'notes' ? null : (
              <select className="select" aria-label="Person" value={from} onChange={(event) => change({ from: event.target.value })}>
                <option value="">Everyone</option>
                {people.map((item) => <option key={item.userId} value={item.userId}>{item.displayName}</option>)}
              </select>
            )}
            {kind === 'messages' ? (
              <>
                <label><span>From</span><input className="input" type="date" value={since} max={until || undefined} onChange={(event) => change({ since: event.target.value })} /></label>
                <label><span>To</span><input className="input" type="date" value={until} min={since || undefined} onChange={(event) => change({ until: event.target.value })} /></label>
              </>
            ) : null}
            {room || from || since || until ? <Button variant="quiet" onClick={() => change({ in: '', from: '', since: '', until: '' })}><Icon as={X} size={15} />Clear filters</Button> : null}
          </div>
        </form>
        <Choices label="Look in" options={KINDS} value={kind} onChoose={(id) => change({ type: id === 'messages' ? '' : id })} />
        {ready || searches.length ? (
          <div className="kept" role="group" aria-label="Kept searches">
            {searches.map((item) => (
              <span key={item.id} className="kept-search">
                <button type="button" className="chip" aria-pressed={item.id === kept?.id} onClick={() => setParams(new URLSearchParams(item.query))}>{item.name}</button>
                <IconButton icon={X} size={13} label={`Forget the search ${item.name}`} onClick={() => keep(searches.filter(({ id }) => id !== item.id))} />
              </span>
            ))}
            {ready && !kept && searches.length < 30 ? <Button variant="quiet" onClick={() => keep([...searches, { id: crypto.randomUUID(), name: [q, room ? `in ${roomLabel(view, view.rooms.find(({ id }) => id === room)!)}` : ''].filter(Boolean).join(' ').slice(0, 60), query: here }])}><Icon as={Bookmark} size={15} />Keep this search</Button> : null}
          </div>
        ) : null}
        {!ready ? (
          <Empty icon={Search} title="What are you looking for?">Every word has to be there, in any order. The beginning of a word is enough. Put a phrase in quotes to find it as it is.</Empty>
        ) : kind === 'notes' ? (
          <FoundNotes q={q} room={room} />
        ) : kind === 'files' ? (
          <Files {...(room ? { roomId: room } : {})} find={{ q, ...(from ? { from } : {}) }} />
        ) : kind === 'reviews' ? (
          <Reviews q={q} roomId={room || undefined} />
        ) : (
          <>
            <ShortAnswer key={JSON.stringify(sought)} sought={sought} />
            <Messages sought={sought} filtered={Boolean(room || from || since || until)} />
          </>
        )}
      </div>
    </>
  );
}

function Messages({ sought, filtered }: { sought: Sought; filtered: boolean }) {
  const { store, go } = useShell();
  const list = useInfiniteQuery({ ...searchQuery(store, sought), placeholderData: (previous) => previous });
  if (list.isPending) return <Loading label="Searching" />;
  if (!list.data) return <Failed icon={Search} title="Couldn’t search" error={list.error} onRetry={() => void list.refetch()} />;
  const messages = list.data.pages.flatMap((page) => page.messages);
  if (!messages.length) return <Empty icon={Search} title="Nothing found">{filtered ? 'No message has these words with these filters.' : 'No message you can read has these words.'}</Empty>;
  return (
    <>
      <p className="sr-only" role="status">{messages.length}{list.hasNextPage ? ' or more' : ''} {messages.length === 1 ? 'message' : 'messages'} found</p>
      <ul className="entries" aria-label="Messages found" aria-busy={list.isPlaceholderData}>
        {messages.map((message) => (
          <MessageEntry
            key={message.id}
            message={message}
            text={pieces(message.notice ? `${excerptOf(message)} ${message.notice.feedback ?? ''}` : plainPreview(message.body, Infinity), sought.q).map((piece, index) => (piece.hit ? <mark key={index}>{piece.text}</mark> : piece.text))}
            note={message.rootId ? 'In a thread' : undefined}
            onOpen={() => go(pathTo(message))}
          />
        ))}
      </ul>
      {list.hasNextPage ? <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show older messages</Button> : null}
    </>
  );
}

function Reviews({ q, roomId }: { q: string; roomId: string | undefined }) {
  const { store } = useShell();
  const list = useInfiniteQuery({ ...queueQuery(store, { view: 'all', roomId, q }), placeholderData: (previous) => previous });
  if (list.isPending) return <Loading label="Searching" />;
  if (!list.data) return <Failed icon={Search} title="Couldn’t search" error={list.error} onRetry={() => void list.refetch()} />;
  const reviews = list.data.pages.flatMap((page) => page.reviews);
  if (!reviews.length) return <Empty icon={Search} title="Nothing found">Reviews are found by their title, caption, client and what the client answered.</Empty>;
  return (
    <>
      <ul className="queue-list" aria-label="Reviews found" aria-busy={list.isPlaceholderData}>{reviews.map((review) => <ReviewRow key={review.deliverableId} review={review} />)}</ul>
      {list.hasNextPage ? <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show older reviews</Button> : null}
    </>
  );
}
