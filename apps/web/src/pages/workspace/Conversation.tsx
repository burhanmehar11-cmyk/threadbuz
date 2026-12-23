import type { Message, Room } from '@threadbuz/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Explained, isCode, messageOf } from '../../data/api.ts';
import type { Feed } from '../../data/feed.ts';
import { roomMembersKey, roomMembersQuery } from '../../data/lists.ts';
import type { Typist } from '../../data/workspace.ts';
import { listed } from '../../lib/activity.ts';
import { mentionsIn } from '../../lib/compose.ts';
import { draftKey } from '../../lib/drafts.ts';
import { mayShare, reviewsOf } from '../../lib/reviews.ts';
import { plainPreview } from '../../lib/richtext.ts';
import { callApp, roomAppsQuery } from '../../data/apps.ts';
import { useStore } from '../../lib/store.ts';
import { isGroup, peersOf, personOf, roomLabel, roomTitle, useWorkspaceView, type MessageActions, type TimelineMessage, type WorkspaceView } from '../../lib/view.ts';
import { Composer, type ComposerHandle, type Outgoing } from '../../room/Composer.tsx';
import { DropArea } from '../../room/DropArea.tsx';
import { MessageEditor } from '../../room/MessageEditor.tsx';
import { RoomHeader, RoomTabs, tabsFor, type RoomTab } from '../../room/RoomHeader.tsx';
import { isSound } from '../../room/Sound.tsx';
import { ThreadPane } from '../../room/ThreadPane.tsx';
import { Timeline } from '../../room/Timeline.tsx';
import { Button } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Empty } from '../../ui/Empty.tsx';
import { MessageSquare } from '../../ui/Icon.tsx';
import type { Anchor } from '../../ui/Menu.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { CallButton } from './Calls.tsx';
import { Bookmarks, Notes, Tasks } from './Content.tsx';
import { useShell } from './context.ts';
import { Files } from './Files.tsx';
import { Pins } from './lists/Pins.tsx';
import { Steps } from './Plan.tsx';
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
  if (room.kind === 'dm' && !peersOf(room).some((id) => view.memberById.get(id)?.status === 'active')) return 'left';
  return null;
}

/** Runs when the person turns to another tab, window or app. */
function useLeaving(leave: () => void): void {
  useEffect(() => {
    const hidden = () => document.visibilityState === 'hidden' && leave();
    window.addEventListener('blur', leave);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', leave);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [leave]);
}

/** Whoever is named but not in the channel would never know. */
function useOutsiders(room: Room) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const toast = useToast();
  const client = useQueryClient();
  const inside = useQuery(roomMembersQuery(store, room)).data?.userIds;
  return (named: readonly string[]) => {
    if (room.kind === 'dm' || !inside) return;
    const people = named.filter((id) => !inside.includes(id) && view.memberById.get(id)?.status === 'active');
    if (!people.length) return;
    const [who, where] = [listed(people.map((id) => personOf(view, id).displayName)), roomLabel(view, room)];
    const add = async () => {
      try {
        for (const id of people) await store.api.put(`/rooms/${room.id}/members/${id}`);
        toast(`${who} ${people.length > 1 ? 'were' : 'was'} added to ${where}.`);
      } catch (error) {
        toast(messageOf(error), { tone: 'error' });
      }
      void store.refreshRooms();
      void client.invalidateQueries({ queryKey: roomMembersKey(store, room.id) });
    };
    toast(`${who} ${people.length > 1 ? 'aren’t' : 'isn’t'} in ${where} and won’t be notified.`, { action: { label: 'Add to channel', run: () => void add() } });
  };
}

/** Actions, editing and deleting, shared by the conversation and its threads. */
function useMessages(room: Room, feed: Feed, rootId: string | null, onUnread?: (after: string) => void) {
  const view = useWorkspaceView();
  const { store, go, open } = useShell();
  const toast = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TimelineMessage | null>(null);
  const outbox = useStore(store.outbox);
  const shares = mayShare(useStore(store).boot!);
  const { members } = view;
  const meId = view.me.userId;
  const missed = useOutsiders(room);
  const unsent = useMemo(
    () => (outbox.items.length ? store.outbox.view(room.id, rootId, meId).map((message) => ({ ...message, mentions: mentionsIn(message.body, members) })) : []),
    [outbox.items, store, room.id, rootId, meId, members],
  );

  const actions = useMemo<MessageActions>(() => {
    const failed = (error: unknown) => toast(messageOf(error), { tone: 'error' });
    return {
      react: (message, emoji) => void store.marks.react(message, emoji).catch(failed),
      toggleSaved: (message) => void store.marks.save(message, message.saved ? null : 'open').catch(failed),
      togglePinned: (message) => void store.marks.pin(message, !message.pinned).catch(failed),
      ...(room.joined && onUnread
        ? {
            markUnread: (message: Message) => {
              store.markUnread(room.id, message.seq);
              onUnread((BigInt(message.seq) - 1n).toString());
              toast('Marked as unread in this browser.');
            },
          }
        : {}),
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
      openImage: ({ files, senderId, createdAt }, fileId) => open({ kind: 'pictures', shots: files.filter((file) => !isSound(file)).map((file) => ({ file, senderId, at: createdAt })), start: files.filter((file) => !isSound(file)).findIndex((file) => file.id === fileId) }),
      remind: (message) => open({ kind: 'when', plan: { kind: 'remind', message } }),
      makeTask: (message) => open({ kind: 'task', roomId: room.id, messageId: message.id, title: plainPreview(message.body, 200) }),
      share: (message) => open({ kind: 'share', message }),
      openReview: (id) => open({ kind: 'review', id }),
      ...(shares ? { requestReview: (message) => open({ kind: 'request-review', message }) } : {}),
    };
  }, [go, onUnread, open, room.id, room.joined, shares, store, toast]);
  const send = (outgoing: Outgoing) => {
    store.outbox.add({ roomId: room.id, rootId, ...outgoing });
    missed(outgoing.mentionIds);
    // Writing always continues at the end of the conversation.
    if (!rootId && feed.state.hasNewer) void feed.load();
  };
  // Only the app sees the words after a command. Its answer is an ordinary message for everyone here.
  const command = (call: { command: string; text: string }, text: string) => {
    void callApp(store, room.id, call).then(({ app }) => toast(`${app} got your command.`), (error: unknown) => {
      toast(messageOf(error), { tone: 'error', action: { label: 'Copy text', run: () => void navigator.clipboard.writeText(text) } });
    });
  };
  const later = (outgoing: Outgoing, done: () => void) => open({ kind: 'when', plan: { kind: 'send', roomId: room.id, rootId, outgoing, done } });
  const editable = (messages: readonly Message[]) => messages.findLast((message) => message.senderId === meId && !message.deletedAt && message.kind === 'user' && !message.importedFrom);
  const editing = (messages: readonly TimelineMessage[]) => {
    const message = messages.find((item) => item.id === editingId);
    if (!message) return null;
    return {
      id: message.id,
      editor: (
        <MessageEditor
          key={message.id}
          message={message}
          members={members}
          allowEveryone={room.kind !== 'dm'}
          onClose={() => setEditingId(null)}
          onSave={async (change) => {
            try {
              store.apply(await store.api.patch<Message>(`/messages/${message.id}`, change));
              missed(change.mentionIds.filter((id) => !message.mentions.some(({ userId }) => userId === id)));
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
  return { actions, unsent, send, command, later, editing, editLast: (messages: readonly Message[]) => setEditingId(editable(messages)?.id ?? null), dialog };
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
  if (reason === 'left') return <span>{roomTitle(view, room)} {isGroup(room) ? 'are' : 'is'} no longer in this workspace.</span>;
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
  // Notes and tasks have addresses of their own.
  const [params] = useSearchParams();
  const noteId = params.get('note');
  const asked = noteId ?? params.get('tab');
  const [opened, setOpened] = useState<string | null>(null);
  if (asked !== opened) {
    setOpened(asked);
    const next = noteId ? 'notes' : tabsFor(room, Boolean(view.me.company)).find((id) => id === asked);
    if (next) setTab(next);
  }
  const showTab = (next: RoomTab) => {
    setTab(next);
    if (asked) go(`c/${room.id}`, { replace: true });
  };
  // A link to a message also works from another tab of the same conversation.
  const [followed, setFollowed] = useState(target?.nonce);
  if (target && target.nonce !== followed) {
    setFollowed(target.nonce);
    setTab('messages');
  }
  const [menu, setMenu] = useState<Anchor | null>(null);
  const composer = useRef<ComposerHandle>(null);
  // Where the line "New" stands: before what somebody has not read yet, or has put aside.
  const [unreadAfter, setUnreadAfter] = useState(() => store.state.aside[room.id] ?? (room.joined && room.unread > 0 ? store.room(room.id)!.lastReadSeq : null));
  const { actions, unsent, send, command, later, editing, editLast, dialog } = useMessages(room, feed, null, setUnreadAfter);
  // Guests write to people here. Commands are for the team.
  const { data: here } = useQuery({ ...roomAppsQuery(store, room.id), enabled: room.kind !== 'dm' && room.joined && !view.me.company });
  const apps = here?.apps;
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
  useLeaving(useCallback(() => setUnreadAfter(store.state.aside[room.id] ?? store.room(room.id)?.lastReadSeq ?? null), [store, room.id]));
  const onSeen = useCallback((seq: string) => store.markRead(room.id, seq), [store, room.id]);

  const members = useQuery({ ...roomMembersQuery(store, room), placeholderData: (previous) => previous });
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
        onSearch={() => go(`search?in=${room.id}`)}
        onMenu={(element) => setMenu({ element })}
        call={<CallButton room={room} />}
      />
      <RoomTabs room={room} tab={tab} onTab={showTab} />
      <Bookmarks room={room} />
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
            apps={apps}
            onCommand={command}
            locked={locked ? <Locked room={room} reason={locked} /> : undefined}
            onSend={send}
            onLater={later}
            onTyping={() => store.typing(room.id, null)}
            onEditLast={() => editLast(state.messages)}
            footer={<Typing roomId={room.id} rootId={null} />}
          />
        </DropArea>
      ) : tab === 'notes' ? (
        <Notes room={room} noteId={noteId} canWrite={locked === null} />
      ) : tab === 'tasks' ? (
        <Tasks room={room} canWrite={locked === null} />
      ) : tab === 'files' ? (
        <Files roomId={room.id} />
      ) : tab === 'reviews' ? (
        <ReviewList roomId={room.id} />
      ) : (
        <Pins room={room} canPost={locked === null} onUnpin={actions.togglePinned!} />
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
        <p>{room.peerId === view.me.userId ? 'Your own space for notes and links.' : isGroup(room) ? `Only the ${room.memberCount} of you can read this conversation. Nobody can be added later.` : `Only you and ${label} can read this conversation.`}</p>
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
      {room.isDefault ? <Steps begun={!empty} /> : null}
    </div>
  );
}

export function Thread({ room, rootId, target }: { room: Room; rootId: string; target: Target | null }) {
  const view = useWorkspaceView();
  const { store, go } = useShell();
  const toast = useToast();
  const feed = store.feed(room.id);
  const composer = useRef<ComposerHandle>(null);
  const { thread } = useStore(feed);
  const { actions, unsent, send, later, editing, editLast, dialog } = useMessages(room, feed, rootId);
  const locked = lockReason(view, room);
  const current = thread?.rootId === rootId ? thread : null;
  useEffect(() => {
    void feed.openThread(rootId);
    return () => feed.closeThread();
  }, [feed, rootId]);
  const onSeen = useCallback((seq: string) => store.markThreadRead(room.id, rootId, seq), [store, room.id, rootId]);
  useLeaving(useCallback(() => feed.leaveThread(), [feed]));
  const follow = (following: boolean) => {
    feed.setThread(rootId, { following });
    store.api.put(`/messages/${rootId}/thread/following`, { following }).then(
      () => toast(following ? 'You’ll hear about new replies here.' : 'You won’t hear about new replies here.'),
      (error: unknown) => {
        feed.setThread(rootId, { following: !following });
        toast(messageOf(error), { tone: 'error' });
      },
    );
  };

  const messages = useMemo<TimelineMessage[]>(() => (current?.root ? [current.root, ...current.messages, ...unsent] : []), [current, unsent]);
  const status = current?.status ?? 'loading';
  return (
    <ThreadPane roomLabel={roomLabel(view, room)} following={current?.following ?? false} {...(room.joined && status === 'ready' ? { onFollow: follow } : {})} onClose={() => go(`c/${room.id}`)}>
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
            unreadAfter={current?.unreadAfter ?? null}
            onSeen={onSeen}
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
            onLater={later}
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
