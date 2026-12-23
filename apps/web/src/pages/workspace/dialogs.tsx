import { CreateRoomInput, InviteInput, normalizeRoomName, UpdateRoomInput, type InviteResult, type Member, type Room, type RoomMembers, type RoomResult } from '@threadbuz/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { messageOf } from '../../data/api.ts';
import { queryClient, signOut } from '../../data/session.ts';
import { useForm } from '../../lib/form.ts';
import { setPrefs, usePrefs, type Prefs } from '../../lib/prefs.ts';
import { useStore } from '../../lib/store.ts';
import { clock, fullDate } from '../../lib/time.ts';
import { roomTitle, useWorkspaceView } from '../../lib/view.ts';
import { RoomIcon } from '../../shell/Sidebar.tsx';
import { Avatar } from '../../ui/Avatar.tsx';
import { Button, IconButton } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Field, FormError } from '../../ui/Field.tsx';
import { Hash, Icon, LockKeyhole, MessageCircle, X } from '../../ui/Icon.tsx';
import { PeoplePicker } from '../../ui/PeoplePicker.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { InviteLinks, splitEmails } from '../account/Start.tsx';
import { isManager, useShell, type DetailsTab } from './context.ts';
import { useRoomActions } from './RoomMenu.tsx';

const activeOthers = (members: readonly Member[], meId: string) => members.filter((member) => member.status === 'active' && member.userId !== meId);

export function CreateChannel({ onClose }: { onClose: () => void }) {
  const view = useWorkspaceView();
  const { store, openRoom } = useShell();
  const [name, setName] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const people = activeOthers(view.members, view.me.userId);
  const form = useForm(CreateRoomInput, async (value) => {
    const { roomId } = await store.api.post<RoomResult>('/rooms', value);
    await store.refreshRooms();
    onClose();
    openRoom(roomId);
  });
  const clean = normalizeRoomName(name);
  return (
    <Dialog title="Create a channel" onClose={onClose}>
      <form onSubmit={form.onSubmit({ kind: isPrivate ? 'private' : 'public', memberIds: [...chosen] })} noValidate>
        <Field label="Name" name="name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} placeholder="spring-campaign" data-autofocus error={form.fields.name} hint={clean && clean !== name ? <>It will be called <b>#{clean}</b>.</> : 'One per client or project works well.'} />
        <Field label="Topic" name="topic" maxLength={250} placeholder="What is it about?" error={form.fields.topic} hint="Optional" />
        <label className="check">
          <input type="checkbox" checked={isPrivate} onChange={(event) => setPrivate(event.target.checked)} />
          <span><b>Private</b><br /><small>Only people you add can find and read it. This can’t be changed to public later.</small></span>
        </label>
        {people.length ? (
          <fieldset className="field">
            <legend className="label">Add people{chosen.size ? ` (${chosen.size})` : ''}</legend>
            <PeoplePicker label="People to add" people={people} chosen={chosen} onPick={({ userId }) => setChosen(toggle(chosen, userId))} />
          </fieldset>
        ) : null}
        <FormError>{form.error}</FormError>
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={form.busy} disabled={!clean}>Create channel</Button>
        </div>
      </form>
    </Dialog>
  );
}
function toggle(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
}

export function BrowseChannels({ onClose }: { onClose: () => void }) {
  const view = useWorkspaceView();
  const { open, openRoom } = useShell();
  const [query, setQuery] = useState('');
  const [archived, setArchived] = useState(false);
  const channels = view.rooms.filter((room) => room.kind !== 'dm' && (room.archivedAt !== null) === archived && `${room.name} ${room.topic}`.toLowerCase().includes(query.trim().toLowerCase().replace(/^#/, '')));
  const hasArchived = view.rooms.some((room) => room.archivedAt);
  return (
    <Dialog title="Channels" onClose={onClose} wide>
      <div className="toolbar">
        <input className="input" type="search" aria-label="Find a channel" placeholder="Find a channel" value={query} onChange={(event) => setQuery(event.target.value)} data-autofocus />
        <Button onClick={() => open({ kind: 'create-channel' })}>New channel</Button>
      </div>
      <ul className="rows option-list">
        {channels.map((room) => (
          <li key={room.id}>
            <button type="button" className="option" onClick={() => { onClose(); openRoom(room.id); }}>
              <Icon as={room.kind === 'private' ? LockKeyhole : Hash} size={18} />
              <span className="stack">
                <b className="truncate">{room.name}</b>
                <small className="truncate">{room.memberCount} {room.memberCount === 1 ? 'member' : 'members'}{room.topic ? ` · ${room.topic}` : ''}</small>
              </span>
              <span className="detail">{room.joined ? <span className="tag ok">Joined</span> : <span className="tag">Preview</span>}</span>
            </button>
          </li>
        ))}
      </ul>
      {channels.length ? null : <p className="sub picker-empty">{query ? 'No channel matches.' : 'Nothing here.'}</p>}
      {hasArchived ? (
        <label className="check"><input type="checkbox" checked={archived} onChange={(event) => setArchived(event.target.checked)} /><span>Show archived channels</span></label>
      ) : null}
    </Dialog>
  );
}

export function NewDirect({ onClose }: { onClose: () => void }) {
  const view = useWorkspaceView();
  const { store, openRoom, open } = useShell();
  const start = useMutation({
    mutationFn: (userId: string) => store.api.post<RoomResult>('/dms', { userId }),
    onSuccess: async ({ roomId }) => {
      await store.refreshRooms();
      onClose();
      openRoom(roomId);
    },
  });
  const people = activeOthers(view.members, view.me.userId);
  return (
    <Dialog title="New message" onClose={onClose}>
      <PeoplePicker label="Write to" people={people} autoFocus onPick={(member) => start.mutate(member.userId)} empty={people.length ? 'Nobody matches.' : 'You’re the only one here so far.'} />
      <FormError>{start.error ? messageOf(start.error) : null}</FormError>
      {!people.length && isManager(view.me.role) ? <Button variant="primary" onClick={() => open({ kind: 'invite' })}>Invite people</Button> : null}
    </Dialog>
  );
}

export function RoomDetails({ room, tab, onTab, onClose }: { room: Room; tab: DetailsTab; onTab: (tab: DetailsTab) => void; onClose: () => void }) {
  const view = useWorkspaceView();
  const title = room.kind === 'dm' ? roomTitle(view, room) : `#${room.name}`;
  return (
    <Dialog title={title} onClose={onClose}>
      {room.kind === 'dm' ? null : (
        <div className="segments" role="tablist" aria-label="Channel details">
          {(['about', 'members'] as const).map((id) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}>{id === 'about' ? 'About' : `Members ${room.memberCount}`}</button>
          ))}
        </div>
      )}
      {tab === 'members' && room.kind !== 'dm' ? <Members room={room} /> : <About room={room} onClose={onClose} />}
    </Dialog>
  );
}

function About({ room, onClose }: { room: Room; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store, open } = useShell();
  const toast = useToast();
  const { manages, leave, archive } = useRoomActions(room);
  const [name, setName] = useState(room.name ?? '');
  const [topic, setTopic] = useState(room.topic);
  const [sharing, setSharing] = useState(room.sharingEnabled);
  const form = useForm(UpdateRoomInput, async (value) => {
    await store.api.patch(`/rooms/${room.id}`, value);
    await store.refreshRooms();
    toast('Saved');
  });
  if (room.kind === 'dm') {
    return (
      <>
        <p className="sub">A conversation between two people. Nobody else in the workspace can read it, owners and admins included.</p>
        <div className="modal-actions"><Button onClick={() => open({ kind: 'profile', userId: room.peerId ?? view.me.userId })}>View profile</Button></div>
      </>
    );
  }
  const editable = room.joined && !room.archivedAt;
  const change = { ...(manages && normalizeRoomName(name) !== room.name ? { name } : {}), ...(topic.trim() !== room.topic ? { topic } : {}), ...(sharing !== room.sharingEnabled ? { sharingEnabled: sharing } : {}) };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        form.run(change, event.currentTarget);
      }}
      noValidate
    >
      <Field label="Name" name="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} readOnly={!editable || !manages} error={form.fields.name} />
      <Field label="Topic" name="topic" value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={250} readOnly={!editable} placeholder={editable ? 'What is it about?' : ''} error={form.fields.topic} />
      {manages ? (
        <label className="check"><input type="checkbox" checked={sharing} disabled={!editable} onChange={(event) => setSharing(event.target.checked)} /><span>Work from this channel may go to clients for review<small className="block">Turning this off also closes the links that are out.</small></span></label>
      ) : room.sharingEnabled ? null : (
        <p className="sub">Nothing from this channel goes to clients.</p>
      )}
      <p className="sub">{room.kind === 'private' ? 'Private. Only its members can find and read it.' : 'Public. Everyone in the workspace can find and read it.'} Created {fullDate(room.createdAt)}.</p>
      <FormError>{form.error}</FormError>
      <div className="modal-actions">
        {room.joined && !room.isDefault ? <Button onClick={() => void leave().then(onClose)}>Leave</Button> : null}
        {manages && room.joined && !room.isDefault ? <Button onClick={() => void archive(!room.archivedAt).then(onClose)}>{room.archivedAt ? 'Restore' : 'Archive'}</Button> : null}
        {editable ? <Button type="submit" variant="primary" busy={form.busy} disabled={!Object.keys(change).length}>Save</Button> : null}
      </div>
    </form>
  );
}

function Members({ room }: { room: Room }) {
  const view = useWorkspaceView();
  const { store, open } = useShell();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const { manages } = useRoomActions(room);
  const list = useQuery({ queryKey: ['room-members', store.id, room.id, room.memberCount], queryFn: ({ signal }) => store.api.get<RoomMembers>(`/rooms/${room.id}/members`, { signal }) });
  const change = useMutation({
    mutationFn: ({ userId, join }: { userId: string; join: boolean }) => (join ? store.api.put(`/rooms/${room.id}/members/${userId}`) : store.api.del(`/rooms/${room.id}/members/${userId}`)),
    onSuccess: async () => {
      await store.refreshRooms();
      await queryClient.invalidateQueries({ queryKey: ['room-members', store.id, room.id] });
    },
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  if (list.isPending) return <p className="sub" role="status">Loading members…</p>;
  if (list.isError) return <FormError>{messageOf(list.error)}</FormError>;
  const inside = new Set(list.data.userIds);
  if (adding) {
    const people = view.members.filter((member) => member.status === 'active' && !inside.has(member.userId));
    return (
      <>
        <PeoplePicker label={`Add to #${room.name}`} people={people} autoFocus onPick={(member) => change.mutate({ userId: member.userId, join: true })} empty={people.length ? 'Nobody matches.' : 'Everyone in the workspace is here.'} />
        <p className="sub">{room.kind === 'private' ? 'People you add can read everything written here so far.' : 'They get this channel in their list.'}</p>
        <div className="modal-actions"><Button variant="primary" onClick={() => setAdding(false)}>Done</Button></div>
      </>
    );
  }
  return (
    <>
      <ul className="rows option-list">
        {list.data.userIds.map((id) => {
          const member = view.memberById.get(id);
          if (!member) return null;
          return (
            <li key={id} className="person">
              <button type="button" className="option" onClick={() => open({ kind: 'profile', userId: id })}>
                <Avatar id={id} name={member.displayName} src={member.avatar} size={32} presence={view.presenceOf(id)} />
                <span className="stack"><b className="truncate">{member.displayName}{id === view.me.userId ? ' (you)' : ''}</b><small className="truncate">{member.title || ROLE[member.role]}</small></span>
              </button>
              {manages && !room.isDefault && id !== view.me.userId && !room.archivedAt ? <IconButton icon={X} label={`Remove ${member.displayName}`} disabled={change.isPending} onClick={() => change.mutate({ userId: id, join: false })} /> : null}
            </li>
          );
        })}
      </ul>
      {room.joined && !room.archivedAt ? <div className="modal-actions"><Button variant="primary" onClick={() => setAdding(true)}>Add people</Button></div> : null}
    </>
  );
}
export const ROLE = { owner: 'Owner', admin: 'Admin', member: 'Member' } as const;

export function ProfileCard({ userId, onClose }: { userId: string; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store, openRoom, go } = useShell();
  const member = view.memberById.get(userId);
  const mine = userId === view.me.userId;
  const write = useMutation({
    mutationFn: () => store.api.post<RoomResult>('/dms', { userId }),
    onSuccess: async ({ roomId }) => {
      await store.refreshRooms();
      onClose();
      openRoom(roomId);
    },
  });
  const presence = view.presenceOf(userId);
  return (
    <Dialog title={member?.displayName ?? 'Former member'} onClose={onClose}>
      <div className="profile">
        <Avatar id={userId} name={member?.displayName ?? 'Former member'} src={member?.avatar} size={84} />
        <div className="stack">
          {member?.title ? <b>{member.title}</b> : null}
          <span className="sub">{member && member.status !== 'active' ? 'No longer in this workspace' : `${member ? ROLE[member.role] : ''} · ${presence === 'online' ? 'Active now' : presence === 'away' ? 'Away' : 'Offline'}`}</span>
          <span className="sub">Your time: {clock(new Date().toISOString())}</span>
        </div>
      </div>
      <FormError>{write.error ? messageOf(write.error) : null}</FormError>
      <div className="modal-actions">
        {mine ? <Button onClick={() => { onClose(); go('settings/profile'); }}>Edit profile</Button> : member?.status === 'active' ? <Button variant="primary" busy={write.isPending} onClick={() => write.mutate()}><Icon as={MessageCircle} size={16} /> Message</Button> : null}
      </div>
    </Dialog>
  );
}

export function InvitePeople({ onClose }: { onClose: () => void }) {
  const view = useWorkspaceView();
  const { store } = useShell();
  const [text, setText] = useState('');
  const [role, setRole] = useState<'member' | 'admin'>('member');
  const [results, setResults] = useState<InviteResult['results'] | null>(null);
  const emails = useMemo(() => splitEmails(text), [text]);
  const form = useForm(InviteInput, async (value) => {
    const answer = await store.api.post<InviteResult>('/invites', value);
    await queryClient.invalidateQueries({ queryKey: ['invites', store.id] });
    setResults(answer.results);
  });
  if (results) {
    const links = results.some((item) => item.link);
    return (
      <Dialog title={links ? 'Share these links' : 'Invitations sent'} onClose={onClose}>
        {links ? <p className="sub">This server doesn’t send mail. Pass each link to the person it’s for. It works once, for 7 days, and only with their address.</p> : null}
        <InviteLinks results={results} />
        <div className="modal-actions"><Button variant="primary" onClick={onClose} data-autofocus>Done</Button></div>
      </Dialog>
    );
  }
  return (
    <Dialog title={`Invite people to ${view.workspace.name}`} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); form.run({ emails, role }); }} noValidate>
        <div className="field">
          <label htmlFor="invite-people">Email addresses</label>
          <textarea id="invite-people" className="textarea" value={text} onChange={(event) => setText(event.target.value)} placeholder="maya@studio.com, zoe@studio.com" autoCapitalize="none" spellCheck={false} data-autofocus />
          <p className={form.fields.emails ? 'error' : 'hint'}>{form.fields.emails ?? 'Separate addresses with commas or new lines. Up to 20 at a time.'}</p>
        </div>
        {view.me.role === 'owner' ? (
          <div className="field">
            <label htmlFor="invite-role">Role</label>
            <select id="invite-role" className="select" value={role} onChange={(event) => setRole(event.target.value as typeof role)}>
              <option value="member">Member: takes part in conversations</option>
              <option value="admin">Admin: also manages members and settings</option>
            </select>
          </div>
        ) : null}
        <FormError>{form.error}</FormError>
        <div className="modal-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={form.busy} disabled={!emails.length}>{emails.length > 1 ? `Invite ${emails.length} people` : 'Invite'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

const THEMES: readonly [Prefs['theme'], string][] = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Same as this device']];
export function Preferences({ onClose }: { onClose: () => void }) {
  const prefs = usePrefs();
  return (
    <Dialog title="Preferences" onClose={onClose}>
      <fieldset className="field">
        <legend className="label">Appearance</legend>
        {THEMES.map(([id, label]) => (
          <label key={id} className="check"><input type="radio" name="theme" checked={prefs.theme === id} onChange={() => setPrefs({ theme: id })} /><span>{label}</span></label>
        ))}
      </fieldset>
      <fieldset className="field">
        <legend className="label">Messages</legend>
        <label className="check"><input type="checkbox" checked={prefs.density === 'compact'} onChange={(event) => setPrefs({ density: event.target.checked ? 'compact' : 'comfortable' })} /><span>Compact spacing</span></label>
        <label className="check"><input type="checkbox" checked={prefs.formatBar} onChange={(event) => setPrefs({ formatBar: event.target.checked })} /><span>Show formatting buttons</span></label>
        <label className="check"><input type="checkbox" checked={prefs.sidebar} onChange={(event) => setPrefs({ sidebar: event.target.checked })} /><span>Show the sidebar</span></label>
      </fieldset>
      <p className="sub">These choices stay in this browser.</p>
    </Dialog>
  );
}

export function SignOutDialog({ onClose }: { onClose: () => void }) {
  const { store, me } = useShell();
  const { items } = useStore(store.outbox);
  const leave = useMutation({ mutationFn: () => signOut(me.user.id) });
  return (
    <Dialog title="Sign out?" onClose={onClose}>
      <p>Drafts and the unsent messages of this account are removed from this browser.{items.length ? '' : ' Everything you sent stays.'}</p>
      {items.length ? <div className="notice warn" role="alert">{items.length === 1 ? 'One message hasn’t been sent yet and would be lost.' : `${items.length} messages haven’t been sent yet and would be lost.`}</div> : null}
      <FormError>{leave.error ? messageOf(leave.error) : null}</FormError>
      <div className="modal-actions">
        <Button onClick={onClose}>Stay signed in</Button>
        <Button variant={items.length ? 'danger' : 'primary'} busy={leave.isPending} onClick={() => leave.mutate()} data-autofocus>Sign out</Button>
      </div>
    </Dialog>
  );
}

/** Jumps to a conversation or a person. */
export function Switcher({ onClose }: { onClose: () => void }) {
  const view = useWorkspaceView();
  const { store, openRoom } = useShell();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const text = query.trim().toLowerCase().replace(/^[#@]/, '');
  const found = useMemo(() => {
    const rooms = view.rooms
      .filter((room) => !room.archivedAt && roomTitle(view, room).toLowerCase().includes(text))
      .map((room) => ({ id: room.id, title: roomTitle(view, room), room, member: null, rank: (roomTitle(view, room).toLowerCase().startsWith(text) ? 0 : 2) + (room.joined ? 0 : 1), at: room.lastMessageAt ?? '' }));
    const talking = new Set(view.rooms.flatMap((room) => room.peerId ?? []));
    const people = activeOthers(view.members, view.me.userId)
      .filter((member) => !talking.has(member.userId) && member.displayName.toLowerCase().includes(text))
      .map((member) => ({ id: member.userId, title: member.displayName, room: null, member, rank: member.displayName.toLowerCase().startsWith(text) ? 1 : 3, at: '' }));
    return [...rooms, ...people].sort((a, b) => a.rank - b.rank || b.at.localeCompare(a.at) || a.title.localeCompare(b.title)).slice(0, 12);
  }, [view, text]);
  const index = Math.min(active, found.length - 1);
  const choose = (position: number) => {
    const item = found[position];
    if (!item) return;
    onClose();
    if (item.room) return openRoom(item.room.id);
    store.api
      .post<RoomResult>('/dms', { userId: item.id })
      .then(async ({ roomId }) => {
        await store.refreshRooms();
        openRoom(roomId);
      })
      .catch((error: unknown) => toast(messageOf(error), { tone: 'error' }));
  };
  return (
    <Dialog title="Go to" onClose={onClose}>
      <input
        className="input"
        role="combobox"
        aria-label="Go to a conversation or person"
        aria-expanded="true"
        aria-controls="switcher-list"
        aria-activedescendant={found[index] ? `switcher-${index}` : undefined}
        placeholder="Channel or person"
        value={query}
        data-autofocus
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((index + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % Math.max(1, found.length));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            choose(index);
          }
        }}
      />
      <div role="listbox" id="switcher-list" aria-label="Conversations and people" className="option-list">
        {found.map((item, position) => (
          <button key={item.id} id={`switcher-${position}`} type="button" role="option" tabIndex={-1} aria-selected={position === index} className="option" onClick={() => choose(position)} onPointerMove={() => setActive(position)}>
            {item.room ? <RoomIcon room={item.room} size={18} /> : <Avatar id={item.id} name={item.title} src={item.member.avatar} size={23} />}
            <span className="truncate">{item.title}</span>
            {item.room?.unread && !item.room.muted ? <span className="detail"><span className="tag accent">{item.room.unread > 99 ? '99+' : item.room.unread} new</span></span> : item.room && !item.room.joined ? <span className="detail">Not joined</span> : item.member ? <span className="detail truncate">{item.member.title || 'Message'}</span> : null}
          </button>
        ))}
        {found.length ? null : <p className="sub picker-empty">Nothing matches.</p>}
      </div>
    </Dialog>
  );
}
