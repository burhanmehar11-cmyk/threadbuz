import { CreateRoomInput, InviteInput, normalizeRoomName, UpdateRoomInput, type InviteResult, type Member, type PushState, type Room, type RoomResult, type UpdateProfileInput } from '@threadbuz/contracts';
import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { messageOf } from '../../data/api.ts';
import { roomMembersKey, roomMembersQuery } from '../../data/lists.ts';
import { queryClient, signOut } from '../../data/session.ts';
import { canAlert, chime, permission } from '../../lib/alerts.ts';
import { useForm } from '../../lib/form.ts';
import { setPrefs, usePrefs, type Prefs } from '../../lib/prefs.ts';
import { canPush, needsInstall, pushState, startPush, stopPush, updatePush } from '../../lib/push.ts';
import { useStore } from '../../lib/store.ts';
import { dateOf, fullDate, localTime, when } from '../../lib/time.ts';
import { listed } from '../../lib/activity.ts';
import { isGroup, peersOf, personOf, roomTitle, useWorkspaceView } from '../../lib/view.ts';
import { RoomIcon } from '../../shell/Sidebar.tsx';
import { Avatar } from '../../ui/Avatar.tsx';
import { Button, IconButton } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { EmojiPicker } from '../../ui/Emoji.tsx';
import { Field, FormError } from '../../ui/Field.tsx';
import { Hash, Icon, LockKeyhole, MessageCircle, Search, Users, X } from '../../ui/Icon.tsx';
import type { Anchor } from '../../ui/Menu.tsx';
import { PeoplePicker } from '../../ui/PeoplePicker.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { InviteLinks, splitEmails } from '../account/Start.tsx';
import { AppsHere } from './Apps.tsx';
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
    mutationFn: (userIds: readonly string[]) => store.api.post<RoomResult>('/dms', userIds.length > 1 ? { userIds } : { userId: userIds[0] }),
    onSuccess: async ({ roomId }) => {
      await store.refreshRooms();
      onClose();
      openRoom(roomId);
    },
  });
  const people = activeOthers(view.members, view.me.userId);
  const [several, setSeveral] = useState<ReadonlySet<string> | null>(null);
  return (
    <Dialog title="New message" onClose={onClose}>
      <PeoplePicker label="Write to" people={people} autoFocus {...(several ? { chosen: several } : {})} onPick={(member) => (several ? setSeveral(toggle(several, member.userId)) : start.mutate([member.userId]))} empty={people.length ? 'Nobody matches.' : 'You’re the only one here so far.'} />
      <FormError>{start.error ? messageOf(start.error) : null}</FormError>
      {several ? (
        <div className="modal-actions">
          <span className="sub push-left">{several.size > 8 ? 'Up to eight people. Make a channel for more.' : several.size ? listed(people.filter(({ userId }) => several.has(userId)).map((member) => member.displayName)) : 'Choose up to eight people.'}</span>
          <Button variant="primary" busy={start.isPending} disabled={!several.size || several.size > 8} onClick={() => start.mutate([...several])}>Start</Button>
        </div>
      ) : people.length > 1 ? <Button variant="quiet" onClick={() => setSeveral(new Set())}><Icon as={Users} size={16} />Write to several people</Button> : null}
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
        {isGroup(room) ? <ul className="people-list">{peersOf(room).map((id) => <li key={id}><button type="button" className="link" onClick={() => open({ kind: 'profile', userId: id })}>{personOf(view, id).displayName}</button></li>)}</ul> : null}
        <p className="sub">{isGroup(room) ? `A conversation of ${room.memberCount} people.` : 'A conversation between two people.'} Nobody else in the workspace can read it, owners and admins included.</p>
        {isGroup(room) ? null : <div className="modal-actions"><Button onClick={() => open({ kind: 'profile', userId: room.peerId ?? view.me.userId })}>View profile</Button></div>}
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
      <AppsHere room={room} />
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
  const list = useQuery(roomMembersQuery(store, room));
  const change = useMutation({
    mutationFn: ({ userId, join }: { userId: string; join: boolean }) => (join ? store.api.put(`/rooms/${room.id}/members/${userId}`) : store.api.del(`/rooms/${room.id}/members/${userId}`)),
    onSuccess: async () => {
      await store.refreshRooms();
      await queryClient.invalidateQueries({ queryKey: roomMembersKey(store, room.id) });
    },
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  if (list.isPending) return <p className="sub" role="status">Loading members…</p>;
  if (list.isError) return <FormError>{messageOf(list.error)}</FormError>;
  const inside = new Set(list.data.userIds);
  if (adding) {
    const people = view.members.filter((member) => member.status === 'active' && !inside.has(member.userId) && (manages || !member.company));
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
                <span className="stack"><b className="truncate">{member.displayName}{id === view.me.userId ? ' (you)' : ''}</b><small className="truncate">{member.company ? `Guest from ${member.company}` : member.title || ROLE[member.role]}</small></span>
              </button>
              {manages && !room.isDefault && id !== view.me.userId && !room.archivedAt ? <IconButton icon={X} label={`Remove ${member.displayName}`} disabled={change.isPending} onClick={() => change.mutate({ userId: id, join: false })} /> : null}
            </li>
          );
        })}
      </ul>
      {room.joined && !room.archivedAt && !view.me.company ? <div className="modal-actions"><Button variant="primary" onClick={() => setAdding(true)}>Add people</Button></div> : null}
    </>
  );
}
export const ROLE = { owner: 'Owner', admin: 'Admin', member: 'Member' } as const;

export function ProfileCard({ userId, onClose }: { userId: string; onClose: () => void }) {
  const view = useWorkspaceView();
  const { store, openRoom, go, open } = useShell();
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
          <span className="sub">{member && member.status !== 'active' ? 'No longer in this workspace' : `${member?.company ? `Guest from ${member.company}` : member ? ROLE[member.role] : ''} · ${presence === 'online' ? 'Active now' : presence === 'away' ? 'Away' : 'Offline'}`}</span>
          {member?.company && member.guestUntil && member.status === 'active' ? <span className="sub">Has access until {dateOf(member.guestUntil)}</span> : null}
          {member?.statusEmoji ? <span>{member.statusEmoji} {member.statusText}{member.statusUntil ? <small className="sub"> until {when(member.statusUntil)}</small> : null}</span> : null}
          {member?.timeZone && member.status === 'active' ? <span className="sub">{localTime(member.timeZone)} local time</span> : null}
        </div>
      </div>
      <FormError>{write.error ? messageOf(write.error) : null}</FormError>
      <div className="modal-actions">
        {mine ? <><Button onClick={() => open({ kind: 'status' })}>{member?.statusEmoji ? 'Change status' : 'Set a status'}</Button><Button onClick={() => { onClose(); go('settings/profile'); }}>Edit profile</Button></> : member?.status === 'active' ? <Button variant="primary" busy={write.isPending} onClick={() => write.mutate()}><Icon as={MessageCircle} size={16} /> Message</Button> : null}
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
  const [outside, setOutside] = useState(false);
  const [company, setCompany] = useState('');
  const [until, setUntil] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const channels = view.rooms.filter((room) => room.kind !== 'dm' && !room.archivedAt && (room.joined || room.kind === 'public')).sort((a, b) => a.name!.localeCompare(b.name!));
  const companies = [...new Set(view.members.flatMap((member) => (member.company && member.status === 'active' ? [member.company] : [])))].sort();
  const guest = { company, roomIds: [...chosen], until: until ? new Date(`${until}T23:59:59`).toISOString() : null };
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
      <form onSubmit={(event) => { event.preventDefault(); form.run(outside ? { emails, guest } : { emails, role }); }} noValidate>
        <fieldset className="field choices">
          <legend className="label">Who are they?</legend>
          <label className="check"><input type="radio" name="who" checked={!outside} onChange={() => setOutside(false)} /><span>Our own people<br /><small>They find every public channel.</small></span></label>
          <label className="check"><input type="radio" name="who" checked={outside} onChange={() => setOutside(true)} /><span>Guests from another company<br /><small>They see the channels you choose, and nothing else.</small></span></label>
        </fieldset>
        <div className="field">
          <label htmlFor="invite-people">Email addresses</label>
          <textarea id="invite-people" className="textarea" value={text} onChange={(event) => setText(event.target.value)} placeholder="maya@studio.com, zoe@studio.com" autoCapitalize="none" spellCheck={false} data-autofocus />
          <p className={form.fields.emails ? 'error' : 'hint'}>{form.fields.emails ?? 'Separate addresses with commas or new lines. Up to 20 at a time.'}</p>
        </div>
        {outside ? (
          <>
            <Field label="Their company" list="companies" maxLength={80} value={company} error={form.fields['guest.company']} onChange={(event) => { setCompany(event.target.value); form.change('guest.company'); }} hint="Everyone sees it next to their name." />
            <datalist id="companies">{companies.map((name) => <option key={name} value={name} />)}</datalist>
            <fieldset className="field">
              <legend className="label">Channels they can see</legend>
              <div className="choose-rooms">
                {channels.map((room) => (
                  <label key={room.id} className="check"><input type="checkbox" checked={chosen.has(room.id)} onChange={(event) => { const next = new Set(chosen); if (event.target.checked) next.add(room.id); else next.delete(room.id); setChosen(next); form.change('guest.roomIds'); }} /><span>#{room.name}{room.kind === 'private' ? <small> private</small> : null}</span></label>
                ))}
              </div>
              <p className={form.fields['guest.roomIds'] ? 'error' : 'hint'}>{form.fields['guest.roomIds'] ?? 'Including everything written there so far.'}</p>
            </fieldset>
            <Field label="Last day (optional)" type="date" value={until} error={form.fields['guest.until']} onChange={(event) => { setUntil(event.target.value); form.change('guest.until'); }} hint="After that day their access ends by itself." />
          </>
        ) : null}
        {!outside && view.me.role === 'owner' ? (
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
      <Notices />
      <p className="sub">These choices stay in this browser.</p>
    </Dialog>
  );
}

const dayName = (day: number) => new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + day)));
/** Desktop notifications. The browser asks for its permission only after somebody has chosen them here. */
/** Notifications while ThreadBuz is closed. They belong to this device and end when somebody signs out. */
function Device({ state }: { state: UseQueryResult<PushState> }) {
  const { me } = useShell();
  const prefs = usePrefs();
  const change = useMutation({ mutationFn: (on: boolean) => (on ? startPush(me.user.id, state.data!.key!, prefs) : stopPush(me.user.id)), onSettled: () => queryClient.invalidateQueries({ queryKey: ['push'] }) });
  if (!state.data?.key) return null;
  if (!canPush()) return needsInstall() ? <p className="hint">To get notifications on this device, add ThreadBuz to the home screen: tap Share, then “Add to Home Screen”. Open it from there and come back here.</p> : null;
  const on = change.isPending ? change.variables : state.data.on;
  return (
    <>
      <label className="check"><input type="checkbox" checked={on} disabled={change.isPending} onChange={(event) => change.mutate(event.target.checked)} /><span>Notify this device while ThreadBuz is closed<br /><small>What was written never appears. It ends when you sign out here.</small></span></label>
      {change.isError ? <FormError>{messageOf(change.error)}</FormError> : null}
      <label className="check"><input type="checkbox" checked={on && prefs.deviceNames} disabled={!on} onChange={(event) => setPrefs({ deviceNames: event.target.checked })} /><span>Say who wrote and where<br /><small>Others may see your lock screen.</small></span></label>
    </>
  );
}

function Notices() {
  const { me } = useShell();
  const prefs = usePrefs();
  const { alerts, sound, quiet, quietDays, deviceNames, timeZone } = prefs;
  const push = useQuery({ queryKey: ['push', me.user.id], queryFn: ({ signal }) => pushState(me.user.id, signal) });
  const device = push.data?.on === true;
  // The device is told of new wishes once they rest for a moment.
  const wishes = useEffectEvent(() => updatePush(me.user.id, prefs).catch(() => undefined));
  useEffect(() => {
    if (!device) return undefined;
    const timer = setTimeout(() => void wishes(), 400);
    return () => clearTimeout(timer);
  }, [device, quiet, quietDays, deviceNames, timeZone]);
  const [allowed, setAllowed] = useState(permission);
  const on = alerts && allowed === 'granted';
  const any = on || device;
  const choose = async (wanted: boolean) => {
    if (!wanted) return setPrefs({ alerts: false });
    const answer = allowed === 'default' ? await Notification.requestPermission() : allowed;
    setAllowed(answer);
    if (answer === 'granted') setPrefs({ alerts: true });
  };
  return (
    <fieldset className="field">
      <legend className="label">Notifications</legend>
      {canAlert() ? (
        <>
          <label className="check"><input type="checkbox" checked={on} disabled={allowed === 'denied'} onChange={(event) => void choose(event.target.checked)} /><span>Tell me about new messages while I’m in another window</span></label>
          {allowed === 'denied' ? <p className="hint">Your browser blocks notifications for this site. Allow them in the site settings next to the address.</p> : null}
          <label className="check"><input type="checkbox" checked={on && sound} disabled={!on} onChange={(event) => { setPrefs({ sound: event.target.checked }); if (event.target.checked) chime(); }} /><span>With a sound</span></label>
        </>
      ) : null}
      <Device state={push} />
      {canAlert() || push.data?.key ? (
        <>
          <p className="hint">Direct messages, mentions, threads you follow and client decisions. For a whole channel, choose “All messages” in its menu.</p>
          <label className="check"><input type="checkbox" checked={any && quiet !== null} disabled={!any} onChange={(event) => setPrefs({ quiet: event.target.checked ? { from: '19:00', to: '08:00' } : null })} /><span>Quiet hours</span></label>
          {any && quiet ? (
            <div className="quiet-hours">
              <label>From <input className="input" type="time" value={quiet.from} onChange={(event) => event.target.value && setPrefs({ quiet: { ...quiet, from: event.target.value } })} /></label>
              <label>to <input className="input" type="time" value={quiet.to} onChange={(event) => event.target.value && setPrefs({ quiet: { ...quiet, to: event.target.value } })} /></label>
            </div>
          ) : null}
          {any ? (
            <div className="quiet-days" role="group" aria-label="Days without notifications">
              <span>Quiet days</span>
              {[1, 2, 3, 4, 5, 6, 0].map((day) => <button key={day} type="button" className="chip" aria-pressed={quietDays.includes(day)} onClick={() => setPrefs({ quietDays: quietDays.includes(day) ? quietDays.filter((item) => item !== day) : [...quietDays, day] })}>{dayName(day)}</button>)}
            </div>
          ) : null}
        </>
      ) : (
        <p className="hint">This browser can’t show notifications for a website. A computer can.</p>
      )}
    </fieldset>
  );
}

const STATUSES: readonly (readonly [string, string])[] = [['📅', 'In a meeting'], ['🎧', 'Focusing'], ['🏡', 'Working from home'], ['🍽️', 'At lunch'], ['🤒', 'Out sick'], ['🌴', 'On holiday']];
const endOfDay = (days = 0) => {
  const end = new Date();
  end.setDate(end.getDate() + days);
  end.setHours(23, 59, 59, 0);
  return end;
};
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const ENDS: readonly { id: string; label: string; at: () => Date | null }[] = [
  { id: 'never', label: 'Don’t clear', at: () => null },
  { id: '30', label: 'In 30 minutes', at: () => inMinutes(30) },
  { id: '60', label: 'In 1 hour', at: () => inMinutes(60) },
  { id: '240', label: 'In 4 hours', at: () => inMinutes(240) },
  { id: 'today', label: 'Today', at: () => endOfDay() },
  { id: 'week', label: 'This week', at: () => endOfDay((7 - new Date().getDay()) % 7) },
];
export function StatusDialog({ onClose }: { onClose: () => void }) {
  const { me } = useWorkspaceView();
  const { store } = useShell();
  const toast = useToast();
  const [emoji, setEmoji] = useState(me.statusEmoji ?? '💬');
  const [text, setText] = useState(me.statusText ?? '');
  const [end, setEnd] = useState('never');
  const [picker, setPicker] = useState<Anchor | null>(null);
  const save = useMutation({
    mutationFn: (status: UpdateProfileInput['status']) => store.api.patch('/me', { status }),
    onSuccess: async (_, status) => {
      await store.refresh();
      toast(status ? 'Your status is set.' : 'Your status is cleared.');
      onClose();
    },
  });
  return (
    <Dialog title="Your status" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ emoji, text: text.trim(), until: ENDS.find(({ id }) => id === end)!.at()?.toISOString() ?? null });
        }}
      >
        <div className="status-field">
          <button type="button" className="btn" aria-label={`Emoji ${emoji}. Choose another one`} aria-haspopup="dialog" onClick={(event) => setPicker({ element: event.currentTarget })}>{emoji}</button>
          <input className="input" aria-label="Status" placeholder="What’s going on?" maxLength={100} value={text} onChange={(event) => setText(event.target.value)} data-autofocus />
        </div>
        <div className="chips" role="group" aria-label="Suggestions">
          {STATUSES.map(([icon, words]) => <button key={words} type="button" className="chip" aria-pressed={emoji === icon && text === words} onClick={() => { setEmoji(icon); setText(words); }}>{icon} {words}</button>)}
        </div>
        <div className="field">
          <label htmlFor="status-end">Clear it</label>
          <select id="status-end" className="select" value={end} onChange={(event) => setEnd(event.target.value)}>{ENDS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select>
        </div>
        <FormError>{save.error ? messageOf(save.error) : null}</FormError>
        <div className="modal-actions">
          {me.statusEmoji ? <Button onClick={() => save.mutate(null)}>Clear status</Button> : null}
          <Button type="submit" variant="primary" busy={save.isPending} disabled={!text.trim() && !me.statusEmoji && emoji === '💬'}>Save</Button>
        </div>
      </form>
      {picker ? <EmojiPicker anchor={picker} onClose={() => setPicker(null)} onPick={(chosen) => { setEmoji(chosen); setPicker(null); picker.element.focus(); }} /> : null}
    </Dialog>
  );
}

export function SignOutDialog({ onClose }: { onClose: () => void }) {
  const { store, me } = useShell();
  const { items } = useStore(store.outbox);
  const leave = useMutation({ mutationFn: () => signOut(me.user.id) });
  return (
    <Dialog title="Sign out?" onClose={onClose}>
      <p>Drafts and the unsent messages of this account are removed from this browser. Drafts come back when you sign in again.{items.length ? '' : ' Everything you sent stays.'}</p>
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
  const { store, openRoom, go } = useShell();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const wanted = query.trim();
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
  /** The line after the last match looks for the words in messages. */
  const lines = found.length + 1;
  const index = Math.min(active, lines - 1);
  const choose = (position: number) => {
    const item = found[position];
    onClose();
    if (!item) return go(wanted ? `search?q=${encodeURIComponent(wanted)}` : 'search');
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
        aria-activedescendant={`switcher-${index}`}
        placeholder="Channel, person or words in a message"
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
            setActive((index + (event.key === 'ArrowDown' ? 1 : -1) + lines) % lines);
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
        <button id={`switcher-${found.length}`} type="button" role="option" tabIndex={-1} aria-selected={index === found.length} className="option find-words" onClick={() => choose(found.length)} onPointerMove={() => setActive(found.length)}>
          <Icon as={Search} size={18} />
          <span className="truncate">{wanted ? <>Search messages for “{wanted}”</> : 'Search messages'}</span>
        </button>
      </div>
    </Dialog>
  );
}
