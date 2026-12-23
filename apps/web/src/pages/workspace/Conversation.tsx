import type { Message, Room, RoomMembers } from '@threadbuz/contracts';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Explained, isCode, messageOf } from '../../data/api.ts';
import type { Feed } from '../../data/feed.ts';
import type { Typist } from '../../data/workspace.ts';
import { draftKey } from '../../lib/drafts.ts';
import { mayShare, reviewsOf } from '../../lib/reviews.ts';
import { useStore } from '../../lib/store.ts';
import { personOf, roomLabel, roomTitle, useWorkspaceView, type MessageActions, type TimelineMessage, type WorkspaceView } from '../../lib/view.ts';
import { Composer, type ComposerHandle, type Outgoing } from '../../room/Composer.tsx';
import { DropArea } from '../../room/DropArea.tsx';
import { MessageEditor } from '../../room/MessageEditor.tsx';
import { RoomHeader, RoomTabs, type RoomTab } from '../../room/RoomHeader.tsx';
import { ThreadPane } from '../../room/ThreadPane.tsx';
import { Timeline } from '../../room/Timeline.tsx';
import { Button } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Empty } from '../../ui/Empty.tsx';
import { MessageSquare, Pin } from '../../ui/Icon.tsx';
import type { Anchor } from '../../ui/Menu.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { useShell } from './context.ts';
import { Files } from './Files.tsx';
import { ReviewList } from './reviews/Reviews.tsx';
import { RoomMenu } from './RoomMenu.tsx';

export interface Target {
  id: string;
  nonce: string;
}

/** Why nothing can be written here, if so. */
export function lockReason(view: WorkspaceView, room: Room): 'join' | 'archived' | 'read_only' | 'left' | null {
  if (view.workspaces.find((item) => item.id === view.workspace.id)?.status === 'read_only') return 'read_only';
  if (room.archivedAt) return 'archived';
  if (!room.joined) return 'join';
  if (room.kind === 'dm' && view.memberById.get(room.peerId ?? '')?.status !== 'active') return 'left';
  return null;
}

/** Actions, editing and deleting, shared by the conversation and its threads. */
function useMessages(room: Room, feed: Feed, rootId: string | null) {
  const view = useWorkspaceView();
  const { store, go, open } = useShell();
  const toast = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TimelineMessage | null>(null);
  const outbox = useStore(store.outbox);
  const shares = mayShare(useStore(store).boot!);
  const meId = view.me.userId;
  const unsent = useMemo(() => (outbox.items.length ? store.outbox.view(room.id, rootId, meId) : []), [outbox.items, store, room.id, rootId, meId]);

  const actions = useMemo<MessageActions>(
    () => ({
      openThread: (message) => go(`c/${room.id}/t/${message.id}`),
      copyLink: (message) => {
        const path = message.rootId ? `c/${room.id}/t/${message.rootId}` : `c/${room.id}`;
        void navigator.clipboard.writeText(`${location.origin}/w/${store.id}/${path}?m=${message.id}`).then(() => toast('Link copied. It works for people who can see this conversation.'), () => toast('Your browser didn’t allow copying.', { tone: 'error' }));
      },
      edit: (message) => setEditingId(message.id),
      remove: setRemoving,
      openProfile: (userId) => open({ kind: 'profile', userId }),
      retry: (message) => store.outbox.retry(message.id),
      discard: (message) => store.outbox.discard(message.id),
      openImage: ({ files, senderId, createdAt }, fileId) => open({ kind: 'pictures', shots: files.map((file) => ({ file, senderId, at: createdAt })), start: files.findIndex((file) => file.id === fileId) }),
      openReview: (id) => open({ kind: 'review', id }),
      ...(shares ? { requestReview: (message) => open({ kind: 'request-review', message }) } : {}),
    }),
    [go, open, room.id, shares, store, toast],
  );
  const send = (outgoing: Outgoing) => {
    store.outbox.add({ roomId: room.id, rootId, ...outgoing });
    // Writing always continues at the end of the conversation.
    if (!rootId && feed.state.hasNewer) void feed.load();
  };
  const editable = (messages: readonly Message[]) => messages.findLast((message) => message.senderId === meId && !message.deletedAt && message.kind === 'user');
  const editing = (messages: readonly TimelineMessage[]) => {
    const message = messages.find((item) => item.id === editingId);
    if (!message) return null;
    return {
      id: message.id,
      editor: (
        <MessageEditor
          key={message.id}
          message={message}
          members={view.members}
          allowEveryone={room.kind !== 'dm'}
          onClose={() => setEditingId(null)}
          onSave={async (body, mentionIds, revision) => {
            try {
              store.apply(await store.api.patch<Message>(`/messages/${message.id}`, { body, mentionIds, revision }));
            } catch (error) {
              if (isCode(error, 'stale_version')) throw new Explained('This message was changed somewhere else. Copy your text, then cancel to see the current version.', { cause: error });
              throw error;
            }
          }}
        />
      ),
    };
  };
  const dialog = removing ? (
    <Dialog title="Delete this message?" onClose={() => setRemoving(null)}>
      <p>It disappears for everyone and can’t be brought back.{removing.replyCount && reviewsOf(removing).length ? ' Replies and client reviews stay.' : removing.replyCount ? ' Replies stay.' : reviewsOf(removing).length ? ' Client reviews stay.' : ''}</p>
      <div className="modal-actions">
        <Button onClick={() => setRemoving(null)}>Cancel</Button>
        <Button
          variant="danger"
          data-autofocus
          onClick={() => {
            const { id } = removing;
            setRemoving(null);
            store.api.del<Message>(`/messages/${id}`).then((message) => store.apply(message), (error: unknown) => toast(messageOf(error), { tone: 'error' }));
          }}
        >
          Delete
        </Button>
      </div>
    </Dialog>
  ) : null;
  return { actions, unsent, send, editing, editLast: (messages: readonly Message[]) => setEditingId(editable(messages)?.id ?? null), dialog };
}

function typingText(view: WorkspaceView, typists: readonly Typist[]): string {
  const names = typists.map((item) => personOf(view, item.userId).displayName);
  if (!names.length) return '';
  if (names.length > 2) return 'Several people are typing…';
  return `${names.join(' and ')} ${names.length > 1 ? 'are' : 'is'} typing…`;
}
function Typing({ roomId, rootId }: { roomId: string; rootId: string | null }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const { typing } = useStore(store);
  const text = typingText(view, typing.filter((item) => item.roomId === roomId && item.rootId === rootId));
  return text ? <span className="typing">{text}</span> : null;
}

function Locked({ room, reason }: { room: Room; reason: NonNullable<ReturnType<typeof lockReason>> }) {
  const { store } = useShell();
  const view = useWorkspaceView();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (reason === 'archived') return <span>This channel is archived. You can still read it.</span>;
  if (reason === 'read_only') return <span>This workspace is read-only. Its owner can change that.</span>;
  if (reason === 'left') return <span>{roomTitle(view, room)} is no longer in this workspace.</span>;
  return (
    <>
      <span>You’re looking at <b>{roomLabel(view, room)}</b>. Join to write and get updates.</span>
      <span className="push" />
      <Button
        variant="primary"
        busy={busy}
        onClick={() => {
          setBusy(true);
          store.api
            .put(`/rooms/${room.id}/members/${view.me.userId}`)
            .then(() => store.refreshRooms(), (error: unknown) => toast(messageOf(error), { tone: 'error' }))
            .finally(() => setBusy(false));
        }}
      >
        Join channel
      </Button>
    </>
  );
}

export function Conversation({ room, target, inThread }: { room: Room; target: Target | null; inThread: boolean }) {
  const view = useWorkspaceView();
  const { store, go, open } = useShell();
  const toast = useToast();
  const feed = store.feed(room.id);
  const state = useStore(feed);
  const [tab, setTab] = useState<RoomTab>('messages');
  // A link to a message also works from another tab of the same conversation.
  const [followed, setFollowed] = useState(target?.nonce);
  if (target && target.nonce !== followed) {
    setFollowed(target.nonce);
    setTab('messages');
  }
  const [menu, setMenu] = useState<Anchor | null>(null);
  const composer = useRef<ComposerHandle>(null);
  const { actions, unsent, send, editing, editLast, dialog } = useMessages(room, feed, null);
  const locked = lockReason(view, room);
  const label = roomLabel(view, room);

  // Follows the room id only: the target is applied when the page opens or a link is followed.
  const targetId = target?.id;
  useEffect(() => {
    store.show(room.id);
    return () => store.show(null);
  }, [store, room.id]);
  useEffect(() => {
    feed.open(targetId).catch(() => toast('That message isn’t available any more.', { tone: 'error' }));
  }, [feed, targetId, target?.nonce, toast]);

  // The line stays where reading stopped until the person leaves and comes back.
  const [unreadAfter, setUnreadAfter] = useState(() => (room.joined && room.unread > 0 ? room.lastReadSeq : null));
  useEffect(() => {
    const leave = () => setUnreadAfter(store.room(room.id)?.lastReadSeq ?? null);
    const hidden = () => document.visibilityState === 'hidden' && leave();
    window.addEventListener('blur', leave);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', leave);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [store, room.id]);
  const onSeen = useCallback((seq: string) => store.markRead(room.id, seq), [store, room.id]);

  const members = useQuery({
    queryKey: ['room-members', store.id, room.id, room.memberCount],
    queryFn: ({ signal }) => store.api.get<RoomMembers>(`/rooms/${room.id}/members`, { signal }),
    placeholderData: (previous) => previous,
  });
  const messages = useMemo<TimelineMessage[]>(() => (unsent.length && !state.hasNewer ? [...state.messages, ...unsent] : state.messages), [state.messages, state.hasNewer, unsent]);
  const status = state.status === 'gone' ? 'error' : state.status;

  return (
    <>
      <RoomHeader
        room={room}
        memberIds={members.data?.userIds ?? []}
        {...(room.joined ? { onStar: () => void store.setPreferences(room.id, { starred: !room.starred }).catch((error: unknown) => toast(messageOf(error), { tone: 'error' })) } : {})}
        onDetails={() => open({ kind: 'details', roomId: room.id, tab: 'about' })}
        onMembers={() => open({ kind: 'details', roomId: room.id, tab: 'members' })}
        onSearch={() => open({ kind: 'switcher' })}
        onMenu={(element) => setMenu({ element })}
      />
      <RoomTabs room={room} tab={tab} onTab={setTab} />
      {tab === 'messages' ? (
        <DropArea label={label} disabled={locked !== null} onFiles={(files) => composer.current?.addFiles(files)}>
          <Timeline
            label={`Messages in ${label}`}
            state={status}
            messages={messages}
            hasOlder={state.hasOlder}
            loadingOlder={state.loadingOlder}
            onLoadOlder={() => void feed.loadOlder()}
            hasNewer={state.hasNewer}
            loadingNewer={state.loadingNewer}
            onLoadNewer={() => void feed.loadNewer()}
            moreFailed={state.moreFailed}
            onJumpToLatest={() => {
              go(`c/${room.id}`, { replace: true });
              void feed.load();
            }}
            onRetry={() => void feed.load()}
            unreadAfter={unreadAfter}
            target={target}
            canPost={locked === null}
            canRequestReview={room.kind !== 'dm' && locked === null}
            intro={<Intro room={room} label={label} empty={!messages.length} />}
            editing={editing(messages)}
            actions={actions}
            onSeen={onSeen}
          />
          <Composer
            ref={composer}
            attachments={store.attachments(room.id)}
            draftKey={draftKey({ userId: view.me.userId, workspaceId: store.id }, room.id)}
            label={`Message ${label}`}
            placeholder={`Message ${label}`}
            members={view.members}
            allowEveryone={room.kind !== 'dm'}
            autoFocus={!inThread}
            locked={locked ? <Locked room={room} reason={locked} /> : undefined}
            onSend={send}
            onTyping={() => store.typing(room.id, null)}
            onEditLast={() => editLast(state.messages)}
            footer={<Typing roomId={room.id} rootId={null} />}
          />
        </DropArea>
      ) : tab === 'files' ? (
        <Files roomId={room.id} />
      ) : tab === 'reviews' ? (
        <ReviewList roomId={room.id} />
      ) : (
        <Empty icon={Pin} title="Nothing pinned">Pinned messages will be listed here.</Empty>
      )}
      {menu ? <RoomMenu room={room} anchor={menu} onClose={() => setMenu(null)} /> : null}
      {dialog}
    </>
  );
}

function Intro({ room, label, empty }: { room: Room; label: string; empty: boolean }) {
  const view = useWorkspaceView();
  const { open } = useShell();
  if (room.kind === 'dm') {
    return (
      <div className="room-intro">
        <h2>{label}</h2>
        <p>{room.peerId === view.me.userId ? 'Your own space for notes and links.' : `Only you and ${label} can read this conversation.`}</p>
      </div>
    );
  }
  return (
    <div className="room-intro">
      <h2>{label}</h2>
      <p>
        {empty ? 'Send the first message.' : 'This is where the channel begins.'}{' '}
        {room.kind === 'private' ? 'Only people added here can find and read it.' : 'Everyone in the workspace can find and read it.'}
      </p>
      {room.joined && !room.archivedAt ? (
        <div className="intro-actions">
          <Button onClick={() => open({ kind: 'details', roomId: room.id, tab: 'members' })}>Add people</Button>
          {room.topic ? null : <Button onClick={() => open({ kind: 'details', roomId: room.id, tab: 'about' })}>Set a topic</Button>}
        </div>
      ) : null}
    </div>
  );
}

export function Thread({ room, rootId, target }: { room: Room; rootId: string; target: Target | null }) {
  const view = useWorkspaceView();
  const { store, go } = useShell();
  const feed = store.feed(room.id);
  const composer = useRef<ComposerHandle>(null);
  const { thread } = useStore(feed);
  const { actions, unsent, send, editing, editLast, dialog } = useMessages(room, feed, rootId);
  const locked = lockReason(view, room);
  const current = thread?.rootId === rootId ? thread : null;
  useEffect(() => {
    void feed.openThread(rootId);
    return () => feed.closeThread();
  }, [feed, rootId]);

  const messages = useMemo<TimelineMessage[]>(() => (current?.root ? [current.root, ...current.messages, ...unsent] : []), [current, unsent]);
  const status = current?.status ?? 'loading';
  return (
    <ThreadPane roomLabel={roomLabel(view, room)} onClose={() => go(`c/${room.id}`)}>
      {status === 'gone' ? (
        <Empty icon={MessageSquare} title="This thread isn’t available">It may have been removed, or the link is incomplete.</Empty>
      ) : (
        <DropArea label="this thread" disabled={locked !== null} onFiles={(files) => composer.current?.addFiles(files)}>
          <Timeline
            inThread
            label="Thread"
            state={status}
            messages={messages}
            hasOlder={current?.hasOlder ?? false}
            loadingOlder={current?.loadingOlder ?? false}
            onLoadOlder={() => void feed.loadOlderReplies()}
            onRetry={() => void feed.openThread(rootId)}
            target={target}
            canPost={locked === null}
            canRequestReview={room.kind !== 'dm' && locked === null}
            replyTotal={Math.max(current?.root?.replyCount ?? 0, current?.messages.filter((message) => !message.deletedAt).length ?? 0) + unsent.length}
            editing={editing(messages)}
            actions={actions}
          />
          <Composer
            ref={composer}
            attachments={store.attachments(room.id, rootId)}
            draftKey={draftKey({ userId: view.me.userId, workspaceId: store.id }, room.id, rootId)}
            label="Reply"
            placeholder="Reply…"
            members={view.members}
            allowEveryone={room.kind !== 'dm'}
            compactBar
            autoFocus
            locked={locked ? <Locked room={room} reason={locked} /> : undefined}
            onSend={send}
            onTyping={() => store.typing(room.id, rootId)}
            onEditLast={() => editLast(current?.messages ?? [])}
            footer={<Typing roomId={room.id} rootId={rootId} />}
          />
        </DropArea>
      )}
      {dialog}
    </ThreadPane>
  );
}
