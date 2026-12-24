import { Id, OPEN_PATH, type Bootstrap, type Me, type Message, type Room } from '@threadbuz/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router';
import { useStore } from '../../lib/store.ts';
import { WorkspaceStore, type WorkspaceState } from '../../data/workspace.ts';
import { usePersonal, useScheduled } from '../../data/planning.ts';
import { reviewsKey } from '../../data/reviews.ts';
import { queryClient } from '../../data/session.ts';
import { activityOf, excerptOf, pathTo } from '../../lib/activity.ts';
import { show, type Alert } from '../../lib/alerts.ts';
import { useDrafts } from '../../lib/drafts.ts';
import { FileUrlContext, type FileUrl } from '../../lib/files.ts';
import { keepNext, rememberWorkspace } from '../../lib/pending.ts';
import { reviewStatus } from '../../lib/reviews.ts';
import { useTitle } from '../../lib/title.ts';
import { isGroup, personOf, roomLabel, WorkspaceViewContext, type WorkspaceView } from '../../lib/view.ts';
import { SharedContext, type SharedMessages } from '../../room/shared.ts';
import { Lightbox } from '../../room/Lightbox.tsx';
import { HelpDialog } from '../../shell/HelpDialog.tsx';
import { Rail } from '../../shell/Rail.tsx';
import { Shell, toggleSidebar } from '../../shell/Shell.tsx';
import { Sidebar } from '../../shell/Sidebar.tsx';
import { TopBar } from '../../shell/TopBar.tsx';
import { Button } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Empty } from '../../ui/Empty.tsx';
import { CircleHelp, ClipboardCheck, FolderPlus, Hash, LogOut, MailOpen, MessageSquare, Plus, Settings2, Shield, Smile, SquarePen, UserPlus, UserRound, Users } from '../../ui/Icon.tsx';
import { Menu, type Anchor, type MenuItem } from '../../ui/Menu.tsx';
import { Frame, Problem, Splash } from '../account/Frame.tsx';
import { CallDock, JoinCall, useCalls, useRinging } from './Calls.tsx';
import { LinksDialog, MyTasks, TaskDialog, useDueTasks } from './Content.tsx';
import { isManager, parsePlace, ShellContext, useShell, type DialogState, type Place, type ShellTools } from './context.ts';
import { Conversation, Thread, type Target } from './Conversation.tsx';
import { Files } from './Files.tsx';
import { BrowseChannels, CreateChannel, InvitePeople, NewDirect, Preferences, ProfileCard, RoomDetails, SignOutDialog, StatusDialog, Switcher } from './dialogs.tsx';
import { onPushOpen } from '../../lib/push.ts';
import { Door } from './Access.tsx';
import { Activity } from './lists/Activity.tsx';
import { Direct } from './lists/Direct.tsx';
import { Drafts } from './lists/Drafts.tsx';
import { Later } from './lists/Later.tsx';
import { PageHead } from './lists/parts.tsx';
import { SearchPage } from './lists/Search.tsx';
import { Threads } from './lists/Threads.tsx';
import { Unread } from './lists/Unread.tsx';
import { FolderDialog, SharedMessage, ShareMessage, WhenDialog } from './planning.tsx';
import { RequestReview } from './reviews/RequestReview.tsx';
import { ReviewDetail } from './reviews/ReviewDetail.tsx';
import { OneClient } from './reviews/ClientPage.tsx';
import { OneReview, Reviews } from './reviews/Reviews.tsx';
import { PlanBanner } from './Plan.tsx';
import { RoomMenu } from './RoomMenu.tsx';
import { Settings } from './Settings.tsx';

export default function Workspace({ me }: { me: Me }) {
  const { workspaceId = '' } = useParams();
  if (!Id.safeParse(workspaceId).success) return <NoAccess />;
  return <Opened key={`${me.user.id}:${workspaceId}`} me={me} workspaceId={workspaceId} />;
}

const NoAccess = () => (
  <Frame title="This workspace isn’t available" lead="The address may be wrong, you’re no longer a member, or its owner deleted it. Ask a workspace owner if you think you should be.">
    <Link className="btn primary wide" to={OPEN_PATH}>Go to ThreadBuz</Link>
  </Frame>
);

function Opened({ me, workspaceId }: { me: Me; workspaceId: string }) {
  const [store] = useState(() => new WorkspaceStore(me.user.id, workspaceId));
  const state = useStore(store);
  const [search] = useSearchParams();
  const navigate = useNavigate();
  useEffect(() => onPushOpen((path) => void navigate(path)), [navigate]);
  useEffect(() => {
    // Arrived. A later sign-in starts from its own address again.
    keepNext(null);
    store.start();
    return () => store.stop();
  }, [store]);
  const ready = state.status === 'ready';
  useEffect(() => {
    if (ready) rememberWorkspace(me.user.id, workspaceId);
  }, [ready, me.user.id, workspaceId]);

  const fileUrl = useCallback<FileUrl>((id, use) => `/api/v1/workspaces/${workspaceId}/files/${id}${use === 'preview' ? '?size=preview' : use === 'save' ? '?save=1' : ''}`, [workspaceId]);

  // Colleagues whom the company vouches for come with this address before they are members.
  if (state.closed || (state.status === 'gone' && search.has('company'))) return <Door me={me} workspaceId={workspaceId} store={store} why={state.closed ?? 'sso_required'} />;
  if (state.status === 'gone') return <NoAccess />;
  if (state.boot) return <FileUrlContext value={fileUrl}><Inside me={me} store={store} state={state} boot={state.boot} /></FileUrlContext>;
  if (state.status === 'error') return <Problem error={state.error} onRetry={() => store.refresh()} />;
  return <Splash label="Opening the workspace" />;
}

/** Remembers the last place per workspace, so coming back continues there. */
const placeKey = (userId: string, workspaceId: string) => `threadbuz.place.v1:${userId}:${workspaceId}`;
function lastRoom(userId: string, workspaceId: string, rooms: readonly Room[]): Room | undefined {
  let id: string | null = null;
  try {
    id = localStorage.getItem(placeKey(userId, workspaceId));
  } catch {
    // Falls back to the default channel.
  }
  return rooms.find((room) => room.id === id) ?? rooms.find((room) => room.isDefault) ?? rooms.find((room) => room.joined);
}

/** Which way the browser's own history can still go within this tab. */
function useHistory(): { back: boolean; forward: boolean } {
  const type = useNavigationType();
  useLocation();
  const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
  const [furthest, setFurthest] = useState(index);
  // A new address cuts off whatever lay ahead. Going back keeps it reachable.
  const next = type === 'PUSH' ? index : Math.max(furthest, index);
  if (next !== furthest) setFurthest(next);
  return { back: index > 0, forward: index < next };
}

function Inside({ me, store, state, boot }: { me: Me; store: WorkspaceStore; state: WorkspaceState; boot: Bootstrap }) {
  const navigate = useNavigate();
  const location = useLocation();
  const history = useHistory();
  const [drawer, setDrawer] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [menu, setMenu] = useState<{ anchor: Anchor; label: string; items: MenuItem[] } | null>(null);
  const [roomMenu, setRoomMenu] = useState<{ room: Room; anchor: Anchor } | null>(null);
  const [visited, setVisited] = useState<string[]>([]);
  const place = useMemo(() => parsePlace(location.pathname, store.id), [location.pathname, store.id]);
  const drafts = useDrafts(useMemo(() => ({ userId: me.user.id, workspaceId: store.id }), [me.user.id, store.id]));

  const { folders } = usePersonal(store);
  const planned = useScheduled(store).filter((item) => item.kind === 'message').length;
  const dueTasks = useDueTasks(store);
  const shared = useMemo<SharedMessages>(() => ({ workspaceId: store.id, show: (id) => <SharedMessage id={id} /> }), [store.id]);

  const { online, away, connection, reviewsAt } = state;
  const { workspace, members } = boot;
  const { aside } = state;
  const rooms = useMemo(() => (Object.keys(aside).length ? boot.rooms.map((item) => (aside[item.id] ? { ...item, unread: Math.max(1, item.unread) } : item)) : boot.rooms), [boot.rooms, aside]);
  const view = useMemo<WorkspaceView>(
    () => ({
      workspace,
      workspaces: [workspace, ...me.workspaces.filter((item) => item.id !== workspace.id)],
      me: boot.me,
      members,
      memberById: new Map(members.map((member) => [member.userId, member])),
      rooms,
      presenceOf: (id) => (online.has(id) ? 'online' : away.has(id) ? 'away' : 'offline'),
      connection,
    }),
    [workspace, boot.me, members, rooms, me.workspaces, online, away, connection],
  );

  const go = useCallback(
    (path: string, options?: { replace?: boolean }) => {
      setDrawer(false);
      void navigate(`/w/${store.id}${path ? `/${path}` : ''}`, options);
    },
    [navigate, store.id],
  );
  const openRoom = useCallback((roomId: string) => go(`c/${roomId}`), [go]);
  const tools = useMemo<ShellTools>(() => ({ me, store, go, openRoom, open: setDialog }), [me, store, go, openRoom]);

  const room = place.kind === 'room' ? rooms.find((item) => item.id === place.roomId) : undefined;
  const roomId = room?.id;
  if (roomId && visited[0] !== roomId) setVisited([roomId, ...visited.filter((id) => id !== roomId)].slice(0, 12));
  useEffect(() => {
    if (!roomId) return;
    try {
      localStorage.setItem(placeKey(me.user.id, store.id), roomId);
    } catch {
      // Only a convenience.
    }
  }, [roomId, me.user.id, store.id]);

  const unsent = useStore(store.outbox).items.filter((item) => item.state === 'failed').length;
  const activity = activityOf(boot);
  const waiting = rooms.filter((item) => item.joined && !item.muted && !item.archivedAt && item.unread > 0);
  /** New replies don't make their conversation unread, so nothing is counted twice. */
  const news = waiting.length + activity.threads;
  useTitle(`${news ? `(${news}) ` : ''}${room ? roomLabel(view, room) : place.kind === 'settings' ? 'Settings' : place.kind === 'section' ? TITLES[place.id] : place.kind === 'reviews' || place.kind === 'review' || place.kind === 'client' ? 'Client reviews' : 'Home'} · ${workspace.name}`);

  useEffect(() => {
    if (!reviewsAt) return;
    const queryKey = reviewsKey(store);
    // What is opened from now on knows that its copy is old. What is on the screen follows a moment later, because one
    // change is often told twice: by the answer to it and by the signal that goes to everyone.
    void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
    const soon = setTimeout(() => void queryClient.invalidateQueries({ queryKey }), 120);
    return () => clearTimeout(soon);
  }, [reviewsAt, store]);

  useEffect(() => store.showAlerts((messages, reminders) => show(alertsFor(view, messages, reminders, go))), [store, view, go]);

  const latest = useRef({ openRoom, waiting, roomId, blocked: false });
  useEffect(() => {
    latest.current = { openRoom, waiting, roomId, blocked: dialog !== null };
  });
  useEffect(() => {
    // A file dropped beside a conversation would otherwise replace this page.
    const hold = (event: globalThis.DragEvent) => event.dataTransfer?.types.includes('Files') && event.preventDefault();
    for (const type of ['dragover', 'drop'] as const) window.addEventListener(type, hold);
    return () => {
      for (const type of ['dragover', 'drop'] as const) window.removeEventListener(type, hold);
    };
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { waiting: next, roomId: here, blocked } = latest.current;
      if (blocked || event.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') setDialog({ kind: 'switcher' });
      else if (mod && !event.altKey && event.key === '/') setDialog({ kind: 'help' });
      else if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'd') toggleSidebar();
      else if (event.altKey && event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        const others = next.filter((item) => item.id !== here);
        const target = event.key === 'ArrowDown' ? others[0] : others.at(-1);
        if (target) latest.current.openRoom(target.id);
      } else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const manager = isManager(boot.me.role);
  const guest = Boolean(boot.me.company);
  const workspaceMenu = (element: HTMLElement) =>
    setMenu({
      anchor: { element },
      label: 'Workspace',
      items: [
        { heading: workspace.name },
        ...(manager ? [{ label: 'Invite people', icon: UserPlus, onSelect: () => setDialog({ kind: 'invite' }) }] : []),
        { label: manager ? 'Workspace settings' : 'Your settings', icon: Settings2, onSelect: () => go(manager ? 'settings/general' : 'settings/profile') },
        ...(me.workspaces.length > 1 || me.canCreateWorkspace ? (['separator', { heading: 'Switch workspace' }] as MenuItem[]) : []),
        ...(me.workspaces.length > 1 ? me.workspaces.map((item) => ({ label: item.name, checked: item.id === workspace.id, onSelect: () => void navigate(`/w/${item.id}`) })) : []),
        ...(me.canCreateWorkspace ? [{ label: 'Create a workspace', icon: Plus, onSelect: () => void navigate('/start') }] : []),
        'separator',
        ...(me.operator ? [{ label: 'Server', icon: Shield, onSelect: () => void navigate('/operator') }] : []),
        { label: 'Sign out', icon: LogOut, onSelect: () => setDialog({ kind: 'sign-out' }) },
      ],
    });
  const createMenu = (element: HTMLElement) =>
    setMenu({
      anchor: { element },
      label: 'Create',
      items: [
        { label: 'New message', icon: SquarePen, onSelect: () => setDialog({ kind: 'new-dm' }) },
        ...(guest ? [] : [{ label: 'New channel', icon: Hash, onSelect: () => setDialog({ kind: 'create-channel' }) }]),
        ...(manager ? [{ label: 'Invite people', icon: UserPlus, onSelect: () => setDialog({ kind: 'invite' }) }] : []),
      ],
    });
  const moreMenu = (element: HTMLElement) =>
    setMenu({
      anchor: { element },
      label: 'More',
      items: [
        ...(guest ? [] : [{ label: 'Browse channels', icon: Hash, onSelect: () => setDialog({ kind: 'browse' }) }, { label: 'All reviews', icon: ClipboardCheck, onSelect: () => go('reviews') }]),
        { label: 'Unread', icon: MailOpen, onSelect: () => go('unread') },
        { label: 'Drafts', icon: SquarePen, onSelect: () => go('drafts') },
        { label: 'New folder', icon: FolderPlus, onSelect: () => setDialog({ kind: 'folder', folder: null }) },
        ...(manager ? [{ label: 'Members', icon: Users, onSelect: () => go('settings/members') }] : []),
        { label: 'Help and shortcuts', icon: CircleHelp, onSelect: () => setDialog({ kind: 'help' }) },
      ],
    });
  const profileMenu = (element: HTMLElement) =>
    setMenu({
      anchor: { element },
      label: 'You',
      items: [
        { heading: `${boot.me.displayName} · ${me.user.email}` },
        { label: boot.me.statusEmoji ? `${boot.me.statusEmoji} ${boot.me.statusText || 'Change your status'}` : 'Set a status', icon: Smile, onSelect: () => setDialog({ kind: 'status' }) },
        { label: 'Your profile', icon: UserRound, onSelect: () => go('settings/profile') },
        { label: 'Preferences', icon: Settings2, onSelect: () => setDialog({ kind: 'preferences' }) },
        { label: 'Sign-in and devices', onSelect: () => go('settings/security') },
        'separator',
        { label: 'Sign out', icon: LogOut, onSelect: () => setDialog({ kind: 'sign-out' }) },
      ],
    });
  const historyMenu = (element: HTMLElement) => {
    const items = visited.flatMap((id) => rooms.find((item) => item.id === id) ?? []).filter((item) => item.id !== roomId);
    setMenu({
      anchor: { element },
      label: 'Recent conversations',
      items: items.length ? [{ heading: 'Recent' }, ...items.map((item) => ({ label: roomLabel(view, item), onSelect: () => openRoom(item.id) }))] : [{ heading: 'Conversations you visit appear here' }],
    });
  };

  const params = new URLSearchParams(location.search);
  const linked = params.get('m');
  const target = useMemo<Target | null>(() => (linked && Id.safeParse(linked).success ? { id: linked, nonce: location.key } : null), [linked, location.key]);
  const threadTarget = useMemo<Target | null>(() => (place.kind === 'room' && place.rootId && target ? { id: place.rootId, nonce: target.nonce } : target), [place, target]);

  let main: ReactNode;
  if (place.kind === 'home') {
    const first = lastRoom(me.user.id, store.id, rooms);
    main = first ? <Navigate to={`/w/${store.id}/c/${first.id}`} replace /> : <Empty icon={Hash} title="No channels yet" action={<Button variant="primary" onClick={() => setDialog({ kind: 'create-channel' })}>Create a channel</Button>} />;
  } else if (place.kind === 'room') {
    main = room ? (
      <Conversation key={room.id} room={room} target={threadTarget} inThread={place.rootId !== null} />
    ) : (
      <Empty icon={MessageSquare} title="This conversation isn’t available" action={<Button onClick={() => go('')}>Go to your conversations</Button>}>It may be private, or the link is incomplete.</Empty>
    );
  } else if (place.kind === 'settings') main = <Settings tab={place.tab} />;
  else if (place.kind === 'section') main = <Section id={place.id} />;
  else if (place.kind === 'reviews') main = <Reviews tab={place.tab} />;
  else if (place.kind === 'client') main = <OneClient key={place.id} id={place.id} />;
  else if (place.kind === 'review') main = <OneReview key={place.id} id={place.id} />;
  else main = <Empty title="Page not found" action={<Button onClick={() => go('')}>Go to your conversations</Button>} />;

  const railSection = place.kind === 'section' && (place.id === 'dms' || place.id === 'activity' || place.id === 'files' || place.id === 'later') ? place.id : place.kind === 'settings' ? null : 'home';
  const close = () => setDialog(null);
  // Somebody opened a link to a call.
  const invited = new URLSearchParams(location.search).get('call') === '1' ? roomId : undefined;
  const calledId = dialog?.kind === 'join-call' ? dialog.roomId : invited;
  const callRoom = calledId ? rooms.find((item) => item.id === calledId) : undefined;
  const closeCall = () => {
    close();
    if (invited) void navigate(`/w/${store.id}/c/${invited}`, { replace: true });
  };
  const contentRoom = dialog?.kind === 'task' || dialog?.kind === 'links' ? rooms.find((item) => item.id === dialog.roomId) : undefined;
  const detailsRoom = dialog?.kind === 'details' ? rooms.find((item) => item.id === dialog.roomId) : undefined;
  const requestRoom = dialog?.kind === 'request-review' ? rooms.find((item) => item.id === dialog.message.roomId) : undefined;
  return (
    <WorkspaceViewContext.Provider value={view}>
      <ShellContext.Provider value={tools}>
        <Calling />
        <SharedContext value={shared}>
        <Shell
          drawerOpen={drawer}
          onCloseDrawer={() => setDrawer(false)}
          onReconnect={() => store.reconnect()}
          topbar={
            <TopBar
              onHome={() => go('')}
              drawerOpen={drawer}
              news={news + activity.unread > 0}
              onToggleDrawer={() => setDrawer(!drawer)}
              onSearch={() => setDialog({ kind: 'switcher' })}
              onHelp={() => setDialog({ kind: 'help' })}
              {...(history.back ? { onBack: () => void navigate(-1) } : {})}
              {...(history.forward ? { onForward: () => void navigate(1) } : {})}
              onHistory={historyMenu}
            />
          }
          rail={<Rail section={railSection} activityCount={activity.unread} activityDot={activity.reactions > 0 && railSection !== 'activity'} dmCount={waiting.reduce((sum, item) => sum + (item.kind === 'dm' ? item.unread : 0), 0)} onSection={(section) => go(section === 'home' ? '' : section)} onWorkspace={workspaceMenu} onMore={moreMenu} onCreate={createMenu} onProfile={profileMenu} />}
          sidebar={
            <Sidebar
              selectedRoomId={roomId ?? null}
              page={place.kind === 'section' && (place.id === 'threads' || place.id === 'drafts' || place.id === 'unread' || place.id === 'tasks') ? place.id : place.kind === 'reviews' || place.kind === 'review' || place.kind === 'client' ? 'reviews' : null}
              threadCount={activity.threads}
              draftCount={drafts.length + unsent + planned}
              unreadCount={waiting.length}
              taskCount={dueTasks}
              folders={folders}
              onFolder={(folder) => setDialog({ kind: 'folder', folder })}
              reviewCount={reviewStatus(boot).action}
              onRoom={(next) => openRoom(next.id)}
              onPage={go}
              onWorkspace={workspaceMenu}
              onNewMessage={() => setDialog({ kind: 'new-dm' })}
              onCreateChannel={() => setDialog({ kind: 'create-channel' })}
              onAddChannels={() => setDialog({ kind: 'browse' })}
              onNewDm={() => setDialog({ kind: 'new-dm' })}
              onRoomMenu={(next, element, point) => setRoomMenu({ room: next, anchor: { element, point } })}
              onPreferences={() => setDialog({ kind: 'preferences' })}
              onHide={toggleSidebar}
            />
          }
          thread={place.kind === 'room' && place.rootId && room ? <Thread key={place.rootId} room={room} rootId={place.rootId} target={target?.id === place.rootId ? null : target} /> : undefined}
        >
          <PlanBanner />
          {main}
        </Shell>
        </SharedContext>
        {menu ? <Menu anchor={menu.anchor} label={menu.label} items={menu.items} onClose={() => setMenu(null)} /> : null}
        {roomMenu ? <RoomMenu room={roomMenu.room} anchor={roomMenu.anchor} onClose={() => setRoomMenu(null)} /> : null}
        {dialog?.kind === 'help' ? <HelpDialog onClose={close} /> : null}
        {dialog?.kind === 'switcher' ? <Switcher onClose={close} /> : null}
        {dialog?.kind === 'create-channel' ? <CreateChannel onClose={close} /> : null}
        {dialog?.kind === 'browse' ? <BrowseChannels onClose={close} /> : null}
        {dialog?.kind === 'new-dm' ? <NewDirect onClose={close} /> : null}
        {dialog?.kind === 'invite' ? <InvitePeople onClose={close} /> : null}
        {dialog?.kind === 'preferences' ? <Preferences onClose={close} /> : null}
        {callRoom ? <JoinCall room={callRoom} onClose={closeCall} /> : null}
        {dialog?.kind === 'task' && contentRoom ? <TaskDialog room={contentRoom} {...(dialog.task ? { task: dialog.task } : {})} {...(dialog.title ? { title: dialog.title } : {})} {...(dialog.messageId ? { messageId: dialog.messageId } : {})} onClose={close} /> : null}
        {dialog?.kind === 'links' && contentRoom ? <LinksDialog room={contentRoom} onClose={close} /> : null}
        {dialog?.kind === 'when' ? <WhenDialog plan={dialog.plan} onClose={close} /> : null}
        {dialog?.kind === 'share' ? <ShareMessage message={dialog.message} onClose={close} /> : null}
        {dialog?.kind === 'folder' ? <FolderDialog folder={dialog.folder} withRoom={dialog.withRoom} onClose={close} /> : null}
        {dialog?.kind === 'status' ? <StatusDialog onClose={close} /> : null}
        {dialog?.kind === 'profile' ? <ProfileCard userId={dialog.userId} onClose={close} /> : null}
        {dialog?.kind === 'sign-out' ? <SignOutDialog onClose={close} /> : null}
        {dialog?.kind === 'details' && detailsRoom ? <RoomDetails room={detailsRoom} tab={dialog.tab} onTab={(tab) => setDialog({ ...dialog, tab })} onClose={close} /> : null}
        {dialog?.kind === 'pictures' ? <Lightbox shots={dialog.shots} start={dialog.start} onShow={dialog.onShow} onClose={close} /> : null}
        {dialog?.kind === 'request-review' && requestRoom ? <RequestReview room={requestRoom} message={dialog.message} onClose={close} /> : null}
        {dialog?.kind === 'review' ? <Dialog title="Client review" wide onClose={close}><ReviewDetail id={dialog.id} level={3} onGone={close} /></Dialog> : null}
      </ShellContext.Provider>
    </WorkspaceViewContext.Provider>
  );
}

/** What goes on in calls, wherever somebody is in the workspace. */
function Calling() {
  const { store } = useShell();
  const { call } = useStore(store);
  const calls = useCalls();
  useRinging(calls);
  return call ? <CallDock key={call.roomId} session={call} call={calls.find((item) => item.id === call.state.callId)} /> : null;
}

/** One notification for each conversation, whatever happened in it meanwhile. */
function alertsFor(view: WorkspaceView, messages: readonly Message[], reminders: readonly string[], go: (path: string) => void): Alert[] {
  const byRoom = new Map<string, Message[]>();
  for (const message of messages) byRoom.set(message.roomId, [...(byRoom.get(message.roomId) ?? []), message]);
  return [...byRoom].flatMap(([roomId, list]) => {
    const room = view.rooms.find((item) => item.id === roomId);
    if (!room) return [];
    const last = list.at(-1)!;
    const onOpen = () => go(pathTo(last));
    if (reminders.includes(last.id)) return [{ tag: `${view.workspace.id}:reminder:${last.id}`, title: 'Reminder', body: `${personOf(view, last.senderId).displayName}: ${excerptOf(last, 160)}`, onOpen }];
    const who = last.kind === 'system' ? 'Client review' : personOf(view, last.senderId).displayName;
    const where = room.kind === 'dm' && !isGroup(room) ? '' : ` in ${roomLabel(view, room)}`;
    return [{ tag: `${view.workspace.id}:${roomId}`, title: list.length > 1 ? `${list.length} new messages${where || ` from ${who}`}` : `${who}${where}`, body: `${list.length > 1 && where ? `${who}: ` : ''}${excerptOf(last, 160)}`, onOpen }];
  });
}

type SectionId = Extract<Place, { kind: 'section' }>['id'];
const TITLES: Record<SectionId, string> = { search: 'Search', dms: 'Direct messages', activity: 'Activity', files: 'Files', later: 'Later', threads: 'Threads', drafts: 'Drafts', unread: 'Unread', tasks: 'My tasks' };
function Section({ id }: { id: SectionId }) {
  switch (id) {
    case 'search': return <SearchPage />;
    case 'dms': return <Direct />;
    case 'activity': return <Activity />;
    case 'later': return <Later />;
    case 'threads': return <Threads />;
    case 'drafts': return <Drafts />;
    case 'tasks': return <MyTasks />;
    case 'unread': return <Unread />;
    case 'files': return <><PageHead title={TITLES.files} /><Files /></>;
  }
}
