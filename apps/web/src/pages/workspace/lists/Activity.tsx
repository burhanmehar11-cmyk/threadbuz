import type { InboxChange, InboxItem, InboxType } from '@threadbuz/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { messageOf } from '../../../data/api.ts';
import { inboxQuery, listsKey, moveEntry, useUpToDate } from '../../../data/lists.ts';
import { queueQuery } from '../../../data/reviews.ts';
import { activityOf, excerptOf, listed, pathTo } from '../../../lib/activity.ts';
import { decisionLine, reviewStatus } from '../../../lib/reviews.ts';
import { useStore } from '../../../lib/store.ts';
import { authorOf, personOf, useWorkspaceView, type WorkspaceView } from '../../../lib/view.ts';
import { Avatar } from '../../../ui/Avatar.tsx';
import { Button, IconButton } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { AtSign, Bell, BellOff, Check, CheckCheck, Icon, MailOpen, MessageSquare, Smile, X } from '../../../ui/Icon.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { useShell } from '../context.ts';
import { ReviewRow } from '../reviews/Reviews.tsx';
import { Choices, Decision, Entry, Failed, Loading, PageHead, placeOf } from './parts.tsx';

type Filter = InboxType | 'all';
const FILTERS: readonly { id: Filter; label: string; empty: string }[] = [
  { id: 'all', label: 'All', empty: 'When somebody names you, answers in one of your threads or reacts to what you wrote, it appears here. So does every decision of a client.' },
  { id: 'mention', label: 'Mentions', empty: 'Messages with your name in them appear here.' },
  { id: 'reply', label: 'Threads', empty: 'Replies in threads you take part in appear here.' },
  { id: 'reaction', label: 'Reactions', empty: 'Reactions to what you write appear here.' },
  { id: 'reminder', label: 'Reminders', empty: 'Messages you asked to be reminded of appear here when it is time.' },
  { id: 'decision', label: 'Decisions', empty: 'What clients approve or want changed appears here.' },
];
const KIND: Record<Exclude<InboxType, 'decision'>, LucideIcon> = { mention: AtSign, reply: MessageSquare, reaction: Smile, reminder: Bell };
/** Shorter than this is passing through, not looking. */
const LOOK_MS = 1000;

function sentence(view: WorkspaceView, item: InboxItem): ReactNode {
  const { message, root, type } = item;
  const who = <b>{listed(item.actorIds.map((id) => personOf(view, id).displayName))}</b>;
  const place = <b>{placeOf(view, message.roomId)}</b>;
  if (type === 'reminder') return <><b>Reminder</b>: a message in {place}</>;
  if (message.notice) return <><b>{decisionLine(message.notice)}</b> in {place}</>;
  if (type === 'reaction') {
    const emoji = message.reactions.filter(({ userIds }) => userIds.some((id) => item.actorIds.includes(id))).map((reaction) => reaction.emoji);
    return <>{who} reacted {emoji.join(' ')} to your message in {place}</>;
  }
  if (type === 'reply') return <>{who} replied {root?.senderId === view.me.userId ? 'to you' : 'in a thread'} in {place}</>;
  const personally = message.mentions.some((mention) => mention.userId === view.me.userId);
  return <>{who} mentioned {personally ? 'you' : 'everyone'} in {root ? 'a thread in ' : ''}{place}</>;
}

/** What concerns this person, the most urgent first: requests that wait for them, then what is new, then the rest. */
export function Activity() {
  const view = useWorkspaceView();
  const { store, go } = useShell();
  const toast = useToast();
  const client = useQueryClient();
  const { boot, listsAt } = useStore(store);
  const [params, setParams] = useSearchParams();
  const filter = FILTERS.find(({ id }) => id === params.get('show')) ?? FILTERS[0]!;
  const type = filter.id === 'all' ? undefined : filter.id;
  const news = useInfiniteQuery(inboxQuery(store, 'unread', type));
  const past = useInfiniteQuery(inboxQuery(store, 'read', type));
  const counts = activityOf(boot!);
  useUpToDate([...listsKey(store), '/inbox'], `${listsAt} ${counts.unread} ${counts.reactions} ${counts.threads}`);

  const fresh = news.data?.pages.flatMap((page) => page.items) ?? [];
  const earlier = past.data?.pages.flatMap((page) => page.items) ?? [];

  // One after the other, so taking something back can't overtake it.
  const turn = useRef(Promise.resolve());
  const ask = (work: () => Promise<unknown>) => {
    turn.current = turn.current.then(work).then(
      () => store.activityChanged(),
      (error: unknown) => {
        toast(messageOf(error), { tone: 'error' });
        store.activityChanged();
      },
    );
  };
  const change = (item: InboxItem, input: InboxChange) => {
    moveEntry(client, store, item, input.cleared ? null : (input.read ?? !item.unread) ? 'read' : 'unread');
    ask(() => store.api.patch(`/inbox/${item.id}`, input));
  };
  const clear = (item: InboxItem) => {
    change(item, { cleared: true });
    toast('Removed from your activity.', { action: { label: 'Undo', run: () => change(item, { cleared: false }) } });
  };
  const readAll = () => {
    const upTo = fresh[0]!.id;
    for (const item of fresh) moveEntry(client, store, item, 'read');
    ask(() => store.api.put('/inbox/read', { upTo, ...(type ? { type } : {}) }));
  };

  // A reaction asks for nothing. Having seen it is enough, and it stays in its place as long as somebody looks at it.
  const reaction = useRef<string | undefined>(undefined);
  useEffect(() => {
    reaction.current = fresh.find((item) => item.type === 'reaction')?.id;
  });
  useEffect(() => {
    const since = Date.now();
    return () => {
      const upTo = reaction.current;
      if (upTo && Date.now() - since > LOOK_MS) store.api.put('/inbox/read', { upTo, type: 'reaction' }).then(() => store.activityChanged(), () => undefined);
    };
  }, [store]);

  const entry = (item: InboxItem) => {
    const { message, root, actorIds } = item;
    const [first] = item.type === 'reminder' ? [message.senderId] : actorIds;
    const person = first ? personOf(view, first) : null;
    const several = item.type === 'reply' && actorIds.length > 1;
    return (
      <Entry
        key={item.id}
        picture={
          message.notice || !person || item.type === 'decision' ? (
            <Decision outcome={message.notice?.outcome ?? 'approved'} />
          ) : (
            <span className="entry-who">
              <Avatar id={first!} name={person.displayName} src={person.avatar} size={36} />
              <i className={`entry-kind ${item.type}`}><Icon as={KIND[item.type]} size={11} /></i>
            </span>
          )
        }
        lead={
          <>
            {sentence(view, item)}
            {item.type === 'reply' && item.count > 1 ? <small> · {item.count} replies</small> : null}
            {item.muted ? <span className="entry-muted" title="You muted this conversation"><Icon as={BellOff} size={13} /><span className="sr-only">, muted</span></span> : null}
          </>
        }
        at={item.createdAt}
        text={message.notice ? (message.notice.feedback ?? '') : `${several ? `${authorOf(view, message).displayName}: ` : ''}${excerptOf(message)}`}
        note={root && !message.notice ? <span className="truncate" dir="auto">Thread: {excerptOf(root, 90)}</span> : undefined}
        unread={item.unread}
        onOpen={() => {
          if (item.unread) change(item, { read: true });
          go(pathTo(message));
        }}
        tools={
          <>
            {item.unread ? <IconButton icon={Check} label="Mark as read" onClick={() => change(item, { read: true })} /> : <IconButton icon={MailOpen} label="Mark as unread" onClick={() => change(item, { read: false })} />}
            <IconButton icon={X} label="Remove from activity" onClick={() => clear(item)} />
          </>
        }
      />
    );
  };

  const requests = filter.id === 'all' ? reviewStatus(boot!).action : 0;
  const nothing = !fresh.length && !earlier.length && !requests;
  return (
    <>
      <PageHead title="Activity">{fresh.length ? <Button variant="quiet" onClick={readAll}><Icon as={CheckCheck} size={16} />Mark all as read</Button> : null}</PageHead>
      <div className="queue">
        <Choices label="Show" options={FILTERS} value={filter.id} onChoose={(id) => setParams(id === 'all' ? {} : { show: id }, { replace: true })} />
        {requests ? <Requests count={requests} /> : null}
        {news.isPending || past.isPending ? (
          <Loading label="Loading activity" />
        ) : !news.data || !past.data ? (
          <Failed icon={Bell} title="Couldn’t load your activity" error={news.error ?? past.error} onRetry={() => void Promise.all([news.refetch(), past.refetch()])} />
        ) : nothing ? (
          <Empty icon={Bell} title="Nothing here yet">{filter.empty}</Empty>
        ) : (
          <>
            {fresh.length ? (
              <section aria-labelledby="new">
                <h2 id="new" className="list-title">New</h2>
                <ul className="entries">{fresh.map(entry)}</ul>
                {news.hasNextPage ? <Button busy={news.isFetchingNextPage} onClick={() => void news.fetchNextPage()}>Show more</Button> : null}
              </section>
            ) : (
              <p className="caught-up"><Icon as={CheckCheck} size={17} />{requests ? 'Nothing else is new.' : 'You’re all caught up.'}</p>
            )}
            {earlier.length ? (
              <section aria-labelledby="earlier">
                <h2 id="earlier" className="list-title">Earlier</h2>
                <ul className="entries">{earlier.map(entry)}</ul>
                {past.hasNextPage ? <Button busy={past.isFetchingNextPage} onClick={() => void past.fetchNextPage()}>Show older</Button> : null}
              </section>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}

const REQUESTS_SHOWN = 3;
/** Drafts, change requests and links that ran out. They wait until somebody does something about them. */
function Requests({ count }: { count: number }) {
  const { store, go } = useShell();
  const reviews = useInfiniteQuery(queueQuery(store, { view: 'action' })).data?.pages[0]?.reviews ?? [];
  if (!reviews.length) return null;
  return (
    <section aria-labelledby="waiting">
      <h2 id="waiting" className="list-title">Waiting for you</h2>
      <ul className="queue-list">{reviews.slice(0, REQUESTS_SHOWN).map((review) => <ReviewRow key={review.deliverableId} review={review} />)}</ul>
      {count > REQUESTS_SHOWN ? <button type="button" className="link list-more" onClick={() => go('reviews?view=action')}>Show all {count}</button> : null}
    </section>
  );
}
