import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Member, Message, Room } from '@threadbuz/contracts';
import '../styles/index.css';
import { Attachments } from '../data/attachments.ts';
import { FileUrlContext } from '../lib/files.ts';
import { setPrefs, usePrefs } from '../lib/prefs.ts';
import { roomLabel, WorkspaceViewContext, type MessageActions, type TimelineMessage, type WorkspaceView } from '../lib/view.ts';
import { Composer, type Outgoing } from '../room/Composer.tsx';
import { Lightbox, type Shot } from '../room/Lightbox.tsx';
import { RoomHeader, RoomTabs, type RoomTab } from '../room/RoomHeader.tsx';
import { ThreadPane } from '../room/ThreadPane.tsx';
import { Timeline } from '../room/Timeline.tsx';
import { HelpDialog } from '../shell/HelpDialog.tsx';
import { Rail } from '../shell/Rail.tsx';
import { Shell, toggleSidebar } from '../shell/Shell.tsx';
import { Sidebar } from '../shell/Sidebar.tsx';
import { TopBar } from '../shell/TopBar.tsx';
import { Empty } from '../ui/Empty.tsx';
import { ClipboardCheck, File, MessageSquareText, Moon, Pin, Sun } from '../ui/Icon.tsx';
import { Menu, type Anchor } from '../ui/Menu.tsx';
import { ToastProvider, useToast } from '../ui/Toast.tsx';
import * as fixtures from './fixtures.ts';

/**
 * Interface preview on fixture data. ?state=seeded (default), empty, loading, error, offline.
 * It talks to no server and is excluded from builds.
 */
const params = new URLSearchParams(location.search);
const state = params.get('state') ?? 'seeded';
const fileUrl = () => fixtures.solaUrl;
/** Stores nothing. The pictures stay in this tab. */
const attachments = () => new Attachments({
  upload: async (file, { id, onProgress }) => {
    for (let step = 1; step <= 8; step++) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      onProgress(step / 8);
    }
    return { id, name: file.name, mime: file.type, bytes: file.size, width: null, height: null };
  },
  discard: () => undefined,
  limit: () => 10_485_760,
});
const waiting = { room: attachments(), thread: attachments() };

function Preview({ people }: { people: Member[] }) {
  const toast = useToast();
  const prefs = usePrefs();
  const empty = state === 'empty';
  const [rooms, setRooms] = useState<Room[]>(() => (empty ? fixtures.rooms().filter((room) => room.name === 'general').map((room) => ({ ...room, memberCount: 1 })) : fixtures.rooms()));
  const [selected, setSelected] = useState(empty ? rooms[0]!.id : fixtures.ROOM_SOLA);
  const seeded = useMemo(() => fixtures.timeline(), []);
  const [roots, setRoots] = useState<TimelineMessage[]>(empty ? [] : seeded.roots);
  const [replies, setReplies] = useState<TimelineMessage[]>(seeded.replies);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [tab, setTab] = useState<RoomTab>('messages');
  const [drawer, setDrawer] = useState(false);
  const [help, setHelp] = useState(false);
  const [shots, setShots] = useState<Shot[] | null>(null);
  const [menu, setMenu] = useState<Anchor | null>(null);

  const visible = empty ? people.filter((person) => person.userId === fixtures.PEOPLE.me) : people;
  const view: WorkspaceView = {
    workspace: fixtures.WORKSPACE,
    workspaces: [{ ...fixtures.WORKSPACE, slug: 'northstar', role: 'owner', status: 'active' }],
    me: people.find((person) => person.userId === fixtures.PEOPLE.me)!,
    members: visible,
    memberById: new Map(people.map((person) => [person.userId, person])),
    rooms,
    presenceOf: (id) => (id === fixtures.PEOPLE.leo ? 'away' : 'online'),
    connection: state === 'offline' || state === 'trouble' ? state : 'online',
  };
  const room = rooms.find((item) => item.id === selected)!;
  const thread = roots.find((message) => message.id === threadId);
  const patch = (target: TimelineMessage, change: (message: TimelineMessage) => TimelineMessage) => {
    const apply = (list: TimelineMessage[]) => list.map((item) => (item.id === target.id ? change(item) : item));
    setRoots(apply);
    setReplies(apply);
  };
  const actions: MessageActions = {
    react: (message, emoji) => patch(message, (item) => {
      const found = item.reactions.find((reaction) => reaction.emoji === emoji);
      const count = (found?.count ?? 0) + (found?.mine ? -1 : 1);
      const rest = item.reactions.filter((reaction) => reaction.emoji !== emoji);
      return { ...item, reactions: count > 0 ? [...rest, { emoji, count, mine: !found?.mine, userIds: [] }] : rest };
    }),
    openThread: (message) => setThreadId(message.id),
    toggleSaved: (message) => patch(message, (item) => ({ ...item, saved: !item.saved })),
    togglePinned: (message) => patch(message, (item) => ({ ...item, pinned: !item.pinned })),
    copyLink: () => toast('Link copied'),
    markUnread: () => toast('Marked unread'),
    edit: () => toast('Editing arrives with live messages'),
    remove: (message) => patch(message, (item) => ({ ...item, body: '', files: [], reactions: [], deletedAt: new Date().toISOString() })),
    requestReview: () => toast('Client reviews need a server'),
    openReview: () => undefined,
    openImage: ({ files, senderId, createdAt }) => setShots(files.map((file) => ({ file, senderId, at: createdAt }))),
    openProfile: (id) => toast(view.memberById.get(id)?.displayName ?? ''),
    retry: () => undefined,
    discard: () => undefined,
  };
  const send = (rootId: string | null) => (outgoing: Outgoing) => {
    const next: Message = fixtures.message(view.me.userId, outgoing.body, (Date.now() - new Date().setHours(9, 0, 0, 0)) / 60_000, { rootId, files: outgoing.files });
    if (rootId) {
      setReplies((list) => [...list, next]);
      setRoots((list) => list.map((item) => (item.id === rootId ? { ...item, replyCount: item.replyCount + 1, lastReplyAt: next.createdAt } : item)));
    } else setRoots((list) => [...list, next]);
  };

  const shown = room.id === fixtures.ROOM_SOLA || empty ? roots : [];
  const timelineState = state === 'loading' ? 'loading' : state === 'error' ? 'error' : 'ready';
  return (
    <WorkspaceViewContext.Provider value={view}>
      <Shell
        drawerOpen={drawer}
        onCloseDrawer={() => setDrawer(false)}
        topbar={<TopBar onHome={() => undefined} drawerOpen={drawer} onToggleDrawer={() => setDrawer(!drawer)} onSearch={() => toast('Search arrives with live messages')} onHelp={() => setHelp(true)} onHistory={(element) => setMenu({ element })} />}
        rail={<Rail section="home" activityCount={empty ? 0 : 3} onSection={() => setDrawer(false)} onWorkspace={(element) => setMenu({ element })} onMore={(element) => setMenu({ element })} onCreate={(element) => setMenu({ element })} onProfile={(element) => setMenu({ element })} />}
        sidebar={
          <Sidebar
            selectedRoomId={selected} page={null} threadCount={empty ? 0 : 1} draftCount={0} reviewCount={0} unreadCount={0} taskCount={0} folders={[]} onFolder={() => undefined}
            onRoom={(next) => {
              setSelected(next.id);
              setThreadId(null);
              setTab('messages');
              setDrawer(false);
            }}
            onPage={() => undefined} onWorkspace={(element) => setMenu({ element })} onNewMessage={() => undefined} onCreateChannel={() => undefined} onAddChannels={() => undefined} onNewDm={() => undefined}
            onRoomMenu={(_, element, point) => setMenu({ element, point })} onPreferences={() => setPrefs({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })} onHide={toggleSidebar}
          />
        }
        thread={thread ? (
          <ThreadPane roomLabel={roomLabel(view, room)} onClose={() => setThreadId(null)}>
            <Timeline inThread label="Thread" state="ready" messages={[{ ...thread, replyCount: 0 }, ...replies.filter((reply) => reply.rootId === thread.id)]} hasOlder={false} canPost canRequestReview={false} actions={actions} />
            <Composer attachments={waiting.thread} draftKey={`preview:${thread.id}`} label="Reply" placeholder="Reply…" members={visible} onSend={send(thread.id)} compactBar autoFocus />
          </ThreadPane>
        ) : undefined}
      >
        <RoomHeader room={room} memberIds={visible.map((person) => person.userId)} onStar={() => setRooms((list) => list.map((item) => (item.id === room.id ? { ...item, starred: !item.starred } : item)))} onDetails={() => undefined} onMembers={() => undefined} onSearch={() => undefined} onMenu={(element) => setMenu({ element })} />
        <RoomTabs room={room} tab={tab} onTab={setTab} />
        {tab === 'messages' ? (
          <>
            <Timeline
              key={room.id} label={`Messages in ${roomLabel(view, room)}`} state={timelineState} messages={shown} hasOlder={false} canPost canRequestReview={room.kind !== 'dm'} actions={actions}
              onRetry={() => undefined}
              intro={<div className="room-intro"><h2>{roomLabel(view, room)}</h2><p>{shown.length ? 'This is where the conversation starts.' : 'Send the first message in this conversation.'}</p></div>}
            />
            <Composer attachments={waiting.room} draftKey={`preview:${room.id}`} label={`Message ${roomLabel(view, room)}`} placeholder={`Message ${roomLabel(view, room)}`} members={visible} allowEveryone onSend={send(null)} />
          </>
        ) : (
          <Empty icon={tab === 'files' ? File : tab === 'pins' ? Pin : tab === 'reviews' ? ClipboardCheck : MessageSquareText} title={`No ${tab} yet`}>
            {tab === 'reviews' ? 'Choose Request review on a message to share one version with a client.' : 'They will appear here.'}
          </Empty>
        )}
      </Shell>
      {help ? <HelpDialog onClose={() => setHelp(false)} /> : null}
      {shots ? <Lightbox shots={shots} start={0} onClose={() => setShots(null)} /> : null}
      {menu ? (
        <Menu
          anchor={menu} label="Preview" onClose={() => setMenu(null)}
          items={[
            { label: 'Light appearance', icon: Sun, checked: prefs.theme === 'light', onSelect: () => setPrefs({ theme: 'light' }) },
            { label: 'Dark appearance', icon: Moon, checked: prefs.theme === 'dark', onSelect: () => setPrefs({ theme: 'dark' }) },
            'separator',
            { label: 'Compact messages', checked: prefs.density === 'compact', onSelect: () => setPrefs({ density: prefs.density === 'compact' ? 'comfortable' : 'compact' }) },
            { label: 'Show sidebar', checked: prefs.sidebar, onSelect: () => setPrefs({ sidebar: !prefs.sidebar }) },
          ]}
        />
      ) : null}
    </WorkspaceViewContext.Provider>
  );
}

const people = await fixtures.members();
createRoot(document.getElementById('root')!).render(<StrictMode><ToastProvider><FileUrlContext value={fileUrl}><Preview people={people} /></FileUrlContext></ToastProvider></StrictMode>);
