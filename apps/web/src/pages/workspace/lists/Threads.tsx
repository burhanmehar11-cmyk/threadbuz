import type { Message, ThreadList, ThreadSummary } from '@threadbuz/contracts';
import { compareSeq } from '@threadbuz/contracts';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { messageOf } from '../../../data/api.ts';
import { listsKey, threadsQuery, useUpToDate } from '../../../data/lists.ts';
import { fromOthers } from '../../../data/timeline.ts';
import { activityOf, excerptOf } from '../../../lib/activity.ts';
import { useStore } from '../../../lib/store.ts';
import { fullDate, when } from '../../../lib/time.ts';
import { personOf, roomLabel, useWorkspaceView } from '../../../lib/view.ts';
import { RoomIcon } from '../../../shell/Sidebar.tsx';
import { Button, IconButton } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { BellOff, MessageSquareText } from '../../../ui/Icon.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { useShell } from '../context.ts';
import { Failed, Loading, PageHead, Portrait } from './parts.tsx';

/** The threads somebody takes part in, the one with the latest reply first. */
export function Threads() {
  const { store } = useShell();
  const toast = useToast();
  const client = useQueryClient();
  const { boot, listsAt } = useStore(store);
  const query = threadsQuery(store);
  const list = useInfiniteQuery(query);
  const counts = activityOf(boot!);
  useUpToDate([...listsKey(store), '/threads'], `${listsAt} ${counts.unread} ${counts.threads}`);
  const threads = list.data?.pages.flatMap((page) => page.threads) ?? [];

  const follow = async (rootId: string, following: boolean) => {
    try {
      await store.api.put(`/messages/${rootId}/thread/following`, { following });
    } catch (error) {
      toast(messageOf(error), { tone: 'error' });
    }
    store.activityChanged();
  };
  const leave = ({ root }: ThreadSummary) => {
    client.setQueryData<InfiniteData<ThreadList>>(query.queryKey, (data) => data && { ...data, pages: data.pages.map((page) => ({ ...page, threads: page.threads.filter((thread) => thread.root.id !== root.id) })) });
    const left = follow(root.id, false);
    toast('You won’t hear about new replies there.', { action: { label: 'Undo', run: () => void left.then(() => follow(root.id, true)) } });
  };

  return (
    <>
      <PageHead title="Threads" />
      {list.isPending ? (
        <Loading label="Loading threads" />
      ) : !list.data ? (
        <Failed icon={MessageSquareText} title="Couldn’t load your threads" error={list.error} onRetry={() => void list.refetch()} />
      ) : !threads.length ? (
        <Empty icon={MessageSquareText} title="No threads yet">Threads you start, answer or are named in are kept here. Reply to a message to begin one.</Empty>
      ) : (
        <div className="queue">
          <ul className="thread-cards">{threads.map((thread) => <Card key={thread.root.id} thread={thread} onLeave={() => leave(thread)} />)}</ul>
          {list.hasNextPage ? <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show older threads</Button> : null}
        </div>
      )}
    </>
  );
}

function Card({ thread, onLeave }: { thread: ThreadSummary; onLeave: () => void }) {
  const view = useWorkspaceView();
  const { go } = useShell();
  const { root, replies, unread, lastReadSeq } = thread;
  const room = view.rooms.find((item) => item.id === root.roomId);
  const hidden = root.replyCount - replies.length;
  return (
    <li className="thread-card">
      <div className="thread-place">
        {room ? <RoomIcon room={room} size={15} /> : null}
        <span className="truncate">{room ? roomLabel(view, room).replace(/^#/, '') : 'A conversation'}</span>
        {unread ? <span className="tag accent">{unread > 99 ? '99+' : unread} new</span> : null}
        <span className="push" />
        <IconButton icon={BellOff} label="Stop following this thread" onClick={onLeave} />
      </div>
      <button type="button" className="thread-open" onClick={() => go(`c/${root.roomId}/t/${root.id}`)}>
        <Line message={root} size={36} />
        <span className="thread-replies">
          {hidden > 0 ? <small>{hidden} earlier {hidden === 1 ? 'reply' : 'replies'}</small> : null}
          {replies.map((reply) => <Line key={reply.id} message={reply} size={26} unread={fromOthers(reply, view.me.userId) && compareSeq(reply.seq, lastReadSeq) > 0} />)}
        </span>
      </button>
    </li>
  );
}

function Line({ message, size, unread }: { message: Message; size: number; unread?: boolean }) {
  const view = useWorkspaceView();
  return (
    <span className={`thread-line ${unread ? 'unread' : ''}`}>
      <Portrait message={message} size={size} />
      <span className="entry-what">
        <span className="thread-by">
          {unread ? <span className="sr-only">New: </span> : null}
          <b>{message.notice ? 'Client review' : personOf(view, message.senderId).displayName}</b> <time dateTime={message.createdAt} title={fullDate(message.createdAt)}>{when(message.createdAt)}</time>
        </span>
        <span className="entry-text" dir="auto">{excerptOf(message, 400)}</span>
      </span>
    </span>
  );
}
