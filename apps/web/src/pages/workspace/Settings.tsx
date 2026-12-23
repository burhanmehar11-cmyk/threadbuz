import { ChangePasswordInput, PASSWORD_MIN, TwoStepStartInput, UpdateProfileInput, UpdateWorkspaceInput, type Invite, type InviteResult, type ManagedMember, type SessionList } from '@threadbuz/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState, type ReactNode } from 'react';
import { apiAs, Explained, messageOf } from '../../data/api.ts';
import { queryClient, replaceSession, signOut } from '../../data/session.ts';
import { useForm } from '../../lib/form.ts';
import { useInstall } from '../../lib/install.ts';
import { useStore } from '../../lib/store.ts';
import { dateOf, fullDate, when } from '../../lib/time.ts';
import { useWorkspaceView } from '../../lib/view.ts';
import { Avatar } from '../../ui/Avatar.tsx';
import { Button, IconButton } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Field, FormError, PasswordField } from '../../ui/Field.tsx';
import { Ellipsis, Laptop } from '../../ui/Icon.tsx';
import { Menu, type Anchor, type MenuItem } from '../../ui/Menu.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { InviteLinks } from '../account/Start.tsx';
import { CallSettings } from './Calls.tsx';
import { wallClock, zoneHere } from '../../data/planning.ts';
import { isManager, useShell } from './context.ts';
import { AccessSettings } from './Access.tsx';
import { AppSettings } from './Apps.tsx';
import { AssistSettings } from './Assist.tsx';
import { DataSettings } from './Data.tsx';
import { ROLE } from './dialogs.tsx';
import { TwoStep } from './TwoStep.tsx';

const TABS = [
  { id: 'general', label: 'Workspace', managers: true },
  { id: 'members', label: 'Members', managers: true },
  { id: 'access', label: 'Access', managers: true },
  { id: 'apps', label: 'Apps', managers: true },
  { id: 'data', label: 'Usage and data', managers: true },
  { id: 'profile', label: 'Your profile', managers: false },
  { id: 'security', label: 'Sign-in and devices', managers: false },
] as const;

export function Settings({ tab }: { tab: string }) {
  const view = useWorkspaceView();
  const { go } = useShell();
  const tabs = TABS.filter((item) => !item.managers || isManager(view.me.role));
  const current = tabs.find((item) => item.id === tab) ?? tabs[0]!;
  const page: Record<(typeof TABS)[number]['id'], () => ReactNode> = { general: () => <><General /><Sharing />
      <CallSettings /><AssistSettings /></>, members: () => <Members />, access: () => <AccessSettings />, apps: () => <AppSettings />, data: () => <DataSettings />, profile: () => <Profile />, security: () => <Security /> };
  return (
    <>
      <header className="page-head"><h1>Settings</h1></header>
      <nav className="tabs" aria-label="Settings">
        {tabs.map((item) => (
          <button key={item.id} type="button" className="tab" aria-current={item.id === current.id ? 'page' : undefined} onClick={() => go(`settings/${item.id}`)}>{item.label}</button>
        ))}
      </nav>
      <div className="page-body">{page[current.id]()}</div>
    </>
  );
}

const zones = (own = 'UTC') => [...new Set([own, 'UTC', ...Intl.supportedValuesOf('timeZone')])];

function General() {
  const { store } = useShell();
  const toast = useToast();
  const workspace = store.state.boot!.workspace;
  const form = useForm(UpdateWorkspaceInput, async (value) => {
    await store.api.patch('', value);
    await store.refresh();
    toast('Saved');
  });
  return (
    <section className="panel" aria-labelledby="general">
      <h2 id="general">Workspace</h2>
      <form onSubmit={form.onSubmit()} noValidate>
        <Field label="Name" name="name" required maxLength={80} defaultValue={workspace.name} error={form.fields.name} />
        <div className="field">
          <label htmlFor="timezone">Time zone</label>
          <select id="timezone" name="timezone" className="select" defaultValue={workspace.timezone}>
            {zones().map((zone) => <option key={zone}>{zone}</option>)}
          </select>
          <p className="hint">Used for dates in emails and to tell when an answer is overdue. Everyone sees messages in their own time.</p>
        </div>
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" busy={form.busy}>Save</Button>
      </form>
    </section>
  );
}

/** The switch for the moment something went where it shouldn't have. */
function Sharing() {
  const { store } = useShell();
  const toast = useToast();
  const on = useStore(store).boot!.workspace.sharingEnabled;
  const [asking, setAsking] = useState(false);
  const change = useMutation({
    mutationFn: async (sharingEnabled: boolean) => {
      await store.api.patch('', { sharingEnabled });
      await store.refresh();
    },
    onSuccess: (_, enabled) => {
      setAsking(false);
      toast(enabled ? 'Work can go to clients again.' : 'Sharing is paused. Links to clients no longer open.');
    },
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  return (
    <section className="panel" aria-labelledby="sharing">
      <div className="panel-head"><h2 id="sharing">Sharing with clients</h2><span className={`tag ${on ? 'ok' : 'warn'}`}>{on ? 'On' : 'Paused'}</span></div>
      <p className="sub">
        {on
          ? 'Owners, admins and the members you allow can send work to clients for review. If something went where it shouldn’t have, pause it: nothing more goes out, and links that are out stop opening at once.'
          : 'Nothing goes to clients, and links that are out don’t open. Decisions made before are still on record.'}
      </p>
      <div className="intro-actions">
        {on ? <Button onClick={() => setAsking(true)}>Pause sharing</Button> : <Button variant="primary" busy={change.isPending} onClick={() => change.mutate(true)}>Turn it on again</Button>}
      </div>
      {asking ? (
        <Dialog title="Pause sharing with clients?" onClose={() => setAsking(false)}>
          <p>Clients who have a link right now can’t open it or answer until you turn sharing on again. The time a link works keeps running.</p>
          <div className="modal-actions">
            <Button onClick={() => setAsking(false)}>Cancel</Button>
            <Button variant="danger" data-autofocus busy={change.isPending} onClick={() => change.mutate(false)}>Pause sharing</Button>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}

function Members() {
  const view = useWorkspaceView();
  const { store, open } = useShell();
  const toast = useToast();
  const [menu, setMenu] = useState<{ anchor: Anchor; member: ManagedMember } | null>(null);
  const [removing, setRemoving] = useState<ManagedMember | null>(null);
  const [ending, setEnding] = useState<ManagedMember | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [links, setLinks] = useState<InviteResult['results'] | null>(null);
  const active = view.members.filter((member) => member.status !== 'removed').length;
  const members = useQuery({ queryKey: ['members', store.id, active], queryFn: ({ signal }) => store.api.get<{ members: ManagedMember[] }>('/members', { signal }), placeholderData: (previous) => previous });
  const invites = useQuery({ queryKey: ['invites', store.id], queryFn: ({ signal }) => store.api.get<{ invites: Invite[] }>('/invites', { signal }) });
  const act = useMutation({
    mutationFn: ({ work }: { work: () => Promise<unknown>; done: string }) => work(),
    onSuccess: async (_, { done }) => {
      toast(done);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['members', store.id] }), queryClient.invalidateQueries({ queryKey: ['invites', store.id] }), store.refresh()]);
    },
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  const owner = view.me.role === 'owner';
  const actionsFor = (member: ManagedMember): MenuItem[] => {
    if (member.userId === view.me.userId || (!owner && member.role !== 'member')) return [];
    const patch = (change: object, done: string) => act.mutate({ work: () => store.api.patch(`/members/${member.userId}`, change), done });
    if (member.company) return [
      { label: 'Change the last day…', onSelect: () => setEnding(member) },
      ...(member.status === 'suspended' ? [{ label: 'Restore access', onSelect: () => patch({ status: 'active' }, `${member.displayName} has access again.`) }] : [{ label: 'Suspend', onSelect: () => patch({ status: 'suspended' }, `${member.displayName} is suspended and signed out of this workspace.`) }]),
      { label: 'Remove from workspace', danger: true, onSelect: () => setRemoving(member) },
    ];
    return [
      ...(owner
        ? ([
            ...(member.role === 'admin' ? [] : [{ label: 'Make admin', onSelect: () => patch({ role: 'admin' }, `${member.displayName} is now an admin.`) }]),
            ...(member.role === 'member' ? [] : [{ label: 'Make member', onSelect: () => patch({ role: 'member' }, `${member.displayName} is now a member.`) }]),
            ...(member.role === 'owner' ? [] : [{ label: 'Make owner', onSelect: () => patch({ role: 'owner' }, `${member.displayName} is now an owner.`) }]),
            'separator',
          ] as MenuItem[])
        : []),
      { label: 'May share work with clients', checked: member.canShare, onSelect: () => patch({ canShare: !member.canShare }, member.canShare ? `${member.displayName} can no longer share with clients.` : `${member.displayName} can share with clients.`) },
      'separator',
      member.status === 'suspended'
        ? { label: 'Restore access', onSelect: () => patch({ status: 'active' }, `${member.displayName} has access again.`) }
        : { label: 'Suspend', onSelect: () => patch({ status: 'suspended' }, `${member.displayName} is suspended and signed out of this workspace.`) },
      { label: 'Remove from workspace', danger: true, onSelect: () => setRemoving(member) },
    ];
  };
  const companies = [...new Set(members.data?.members.flatMap((member) => member.company ?? []))].sort();
  const line = (member: ManagedMember) => {
    const items = actionsFor(member);
    return (
      <li key={member.userId} className="person">
        <Avatar id={member.userId} name={member.displayName} src={member.avatar} size={36} presence={view.presenceOf(member.userId)} />
        <span className="stack"><b className="truncate">{member.displayName}{member.userId === view.me.userId ? ' (you)' : ''}</b><small className="truncate">{member.email}</small></span>
        <span className="push" />
        {member.status === 'suspended' ? <span className="tag warn">Suspended</span> : null}
        {member.canShare ? <span className="tag accent">Can share</span> : null}
        {member.company ? (member.guestUntil ? <span className="tag">Until {dateOf(member.guestUntil)}</span> : null) : <span className="tag">{ROLE[member.role]}</span>}
        {items.length ? <IconButton icon={Ellipsis} label={`Actions for ${member.displayName}`} aria-haspopup="menu" onClick={(event) => setMenu({ anchor: { element: event.currentTarget }, member })} /> : null}
      </li>
    );
  };
  return (
    <>
      <section className="panel wide" aria-labelledby="members">
        <div className="panel-head"><h2 id="members">Members</h2><Button variant="primary" onClick={() => open({ kind: 'invite' })}>Invite people</Button></div>
        {members.isError ? <FormError>{messageOf(members.error)}</FormError> : null}
        <ul className="rows">
          {members.data?.members.filter((member) => !member.company).map(line)}
        </ul>
      </section>
      {companies.length ? (
        <section className="panel wide" aria-labelledby="guests">
          <h2 id="guests">Guests</h2>
          <p className="sub">They see the channels they were invited to, and the people in them. Guests don’t take a seat.</p>
          {companies.map((company) => (
            <section key={company} aria-label={company}>
              <div className="panel-head"><h3>{company}</h3><Button onClick={() => setLeaving(company)}>Disconnect {company}</Button></div>
              <ul className="rows">{members.data!.members.filter((member) => member.company === company).map(line)}</ul>
            </section>
          ))}
        </section>
      ) : null}
      {invites.data?.invites.length ? (
        <section className="panel wide" aria-labelledby="invitations">
          <h2 id="invitations">Open invitations</h2>
          <ul className="rows">
            {invites.data.invites.map((invite) => (
              <li key={invite.id} className="person">
                <span className="stack"><b className="truncate">{invite.email}</b><small>{invite.company ? `Guest from ${invite.company}` : ROLE[invite.role]} · {invite.state === 'expired' ? 'Expired' : `Works until ${fullDate(invite.expiresAt)}`}</small></span>
                <span className="push" />
                <Button
                  onClick={() =>
                    act.mutate({
                      work: async () => {
                        const { results } = await store.api.post<InviteResult>(`/invites/${invite.id}/resend`);
                        if (results.some((item) => item.link)) setLinks(results);
                      },
                      done: 'A new invitation replaces the earlier one.',
                    })
                  }
                >
                  Send again
                </Button>
                <Button onClick={() => act.mutate({ work: () => store.api.del(`/invites/${invite.id}`), done: 'The invitation no longer works.' })}>Withdraw</Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {menu ? <Menu anchor={menu.anchor} label={`Actions for ${menu.member.displayName}`} items={actionsFor(menu.member)} onClose={() => setMenu(null)} /> : null}
      {leaving ? (
        <Dialog title={`Disconnect ${leaving}?`} onClose={() => setLeaving(null)}>
          <p>Everyone from {leaving} loses access at once, on every device, and their open invitations stop working. What they wrote stays.</p>
          <div className="modal-actions">
            <Button onClick={() => setLeaving(null)}>Cancel</Button>
            <Button variant="danger" data-autofocus onClick={() => { act.mutate({ work: () => store.api.post('/companies/disconnect', { company: leaving }), done: `${leaving} is disconnected.` }); setLeaving(null); }}>Disconnect</Button>
          </div>
        </Dialog>
      ) : null}
      {ending ? (
        <Dialog title={`Access of ${ending.displayName}`} onClose={() => setEnding(null)}>
          <form className="form" onSubmit={(event) => {
            event.preventDefault();
            const day = String(new FormData(event.currentTarget).get('day'));
            const until = day ? new Date(`${day}T23:59:59`).toISOString() : null;
            act.mutate({ work: () => store.api.patch(`/members/${ending.userId}`, { guestUntil: until }), done: until ? `Access ends after ${dateOf(until)}.` : 'Access has no end now.' });
            setEnding(null);
          }}>
            <Field label="Last day" name="day" type="date" defaultValue={ending.guestUntil ? wallClock(new Date(ending.guestUntil), zoneHere()).slice(0, 10) : ''} hint="Leave it empty for no end." data-autofocus />
            <div className="modal-actions"><Button onClick={() => setEnding(null)}>Cancel</Button><Button type="submit" variant="primary">Save</Button></div>
          </form>
        </Dialog>
      ) : null}
      {removing ? (
        <Dialog title={`Remove ${removing.displayName}?`} onClose={() => setRemoving(null)}>
          <p>They lose access to this workspace at once, on every device. Their messages stay. You can invite them again later.</p>
          <div className="modal-actions">
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button variant="danger" data-autofocus onClick={() => { act.mutate({ work: () => store.api.del(`/members/${removing.userId}`), done: `${removing.displayName} was removed.` }); setRemoving(null); }}>Remove</Button>
          </div>
        </Dialog>
      ) : null}
      {links ? (
        <Dialog title="Share this link" onClose={() => setLinks(null)}>
          <p className="sub">This server doesn’t send mail. The link works once, for 7 days, and only with that address.</p>
          <InviteLinks results={links} />
          <div className="modal-actions"><Button variant="primary" onClick={() => setLinks(null)}>Done</Button></div>
        </Dialog>
      ) : null}
    </>
  );
}

const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
function Profile() {
  const view = useWorkspaceView();
  const { store } = useShell();
  const toast = useToast();
  const form = useForm(UpdateProfileInput, async (value) => {
    await store.api.patch('/me', value);
    await store.refresh();
    toast('Saved');
  });
  return (
    <section className="panel" aria-labelledby="profile">
      <h2 id="profile">Your profile in {view.workspace.name}</h2>
      <Portrait />
      <form onSubmit={form.onSubmit()} noValidate>
        <Field label="Name" name="displayName" required maxLength={80} autoComplete="name" defaultValue={view.me.displayName} error={form.fields.displayName} />
        <Field label="What you do" name="title" maxLength={80} placeholder="Designer" defaultValue={view.me.title} error={form.fields.title} hint="Shown next to your name." />
        <div className="field">
          <label htmlFor="time-zone">Time zone</label>
          <select id="time-zone" name="timeZone" className="select" defaultValue={view.me.timeZone ?? own}>
            {zones(view.me.timeZone ?? own).map((zone) => <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>)}
          </select>
          <p className="hint">{view.me.timeZone ? 'Colleagues see what time it is for you.' : 'Once you save, colleagues see what time it is for you.'}</p>
        </div>
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" busy={form.busy}>Save</Button>
      </form>
    </section>
  );
}

/** Cut to a small square here, so a large photo never leaves this device. */
async function smallSquare(file: File): Promise<string> {
  const picture = await createImageBitmap(file);
  const side = Math.min(picture.width, picture.height);
  const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  canvas.getContext('2d')!.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, 256, 256);
  picture.close();
  // White behind a picture with holes, as JPEG has none.
  const flat = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  const paper = flat.getContext('2d')!;
  paper.fillStyle = '#fff';
  paper.fillRect(0, 0, 256, 256);
  paper.drawImage(canvas, 0, 0);
  return flat.toDataURL('image/jpeg', 0.9).split(',')[1]!;
}
function Portrait() {
  const { me } = useWorkspaceView();
  const { store } = useShell();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const change = useMutation({
    mutationFn: async (file: File | null) => {
      if (!file) return store.api.del('/me/avatar');
      const image = await smallSquare(file).catch(() => {
        throw new Explained('This file can’t be opened as a picture. PNG, JPEG and WebP work.');
      });
      return store.api.put('/me/avatar', { image });
    },
    onSuccess: async (_, file) => {
      await store.refresh();
      toast(file ? 'Your picture is changed.' : 'Your picture is removed.');
    },
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  return (
    <div className="portrait-field">
      <Avatar id={me.userId} name={me.displayName} src={me.avatar} size={72} />
      <Button busy={change.isPending} onClick={() => input.current?.click()}>{me.avatar ? 'Change picture' : 'Add a picture'}</Button>
      {me.avatar ? <Button variant="quiet" onClick={() => change.mutate(null)}>Remove</Button> : null}
      <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="Your picture" onChange={(event) => { const [file] = event.target.files ?? []; event.target.value = ''; if (file) change.mutate(file); }} />
    </div>
  );
}

function describeDevice(agent: string | null): string {
  if (!agent) return 'Unknown device';
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Browser';
  const system = /iPhone|iPad/.test(agent) ? 'iPhone or iPad' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : 'unknown system';
  return `${browser} on ${system}`;
}

function Security() {
  const { me } = useShell();
  const toast = useToast();
  const api = apiAs(me.user.id);
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: ({ signal }) => api.get<SessionList>('/auth/sessions', { signal }) });
  const end = useMutation({
    mutationFn: (id: string | null) => (id ? api.del(`/auth/sessions/${id}`) : api.post('/auth/sessions/end-others')),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sessions'] }),
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  const [formKey, setFormKey] = useState(0);
  const form = useForm(ChangePasswordInput, async (value) => {
    await replaceSession(() => api.post('/auth/password', value));
    await queryClient.invalidateQueries({ queryKey: ['sessions'] });
    setFormKey((key) => key + 1);
    toast('Password changed. Other devices were signed out.');
  });
  const list = sessions.data;
  const others = list?.sessions.filter((session) => !session.current) ?? [];
  return (
    <>
      <section className="panel" aria-labelledby="signin">
        <h2 id="signin">Signing in</h2>
        <p className="sub">Your account is <b>{me.user.email}</b>.{list?.google ? ' You can continue with Google.' : ''}{list && !list.hasPassword ? ' It has no password. To add one, sign out and choose “Forgot password?”.' : ''}</p>
        {list?.hasPassword ? (
          <form key={formKey} onSubmit={form.onSubmit()} noValidate>
            <PasswordField label="Current password" name="current" autoComplete="current-password" required error={form.fields.current} />
            <PasswordField label="New password" name="password" autoComplete="new-password" required error={form.fields.password} hint={`At least ${PASSWORD_MIN} characters. Other devices are signed out.`} />
            <FormError>{form.error}</FormError>
            <Button type="submit" variant="primary" busy={form.busy}>Change password</Button>
          </form>
        ) : null}
      </section>
      {list?.hasPassword ? <TwoStep me={me} /> : null}
      <section className="panel wide" aria-labelledby="devices">
        <div className="panel-head"><h2 id="devices">Where you’re signed in</h2>{others.length ? <Button busy={end.isPending} onClick={() => end.mutate(null)}>Sign out everywhere else</Button> : null}</div>
        {sessions.isError ? <FormError>{messageOf(sessions.error)}</FormError> : null}
        <ul className="rows">
          {list?.sessions.map((session) => (
            <li key={session.id} className="person">
              <Laptop size={22} aria-hidden="true" />
              <span className="stack"><b className="truncate">{describeDevice(session.userAgent)}</b><small>{session.current ? 'This device' : `Last used ${when(session.lastActiveAt)}`} · Signed in {fullDate(session.createdAt)}</small></span>
              <span className="push" />
              {session.current ? <span className="tag ok">Current</span> : <Button disabled={end.isPending} onClick={() => end.mutate(session.id)}>Sign out</Button>}
            </li>
          ))}
        </ul>
      </section>
      <Install />
      <CloseAccount hasPassword={list?.hasPassword ?? true} />
    </>
  );
}

function Install() {
  const { prompt, installed } = useInstall();
  return (
    <section className="panel" aria-labelledby="install">
      <h2 id="install">ThreadBuz as an app</h2>
      <p className="sub">{installed ? 'You’re using it as an app.' : prompt ? 'It gets its own window and its own icon. Nothing else changes.' : 'It can have its own window and its own icon. On an iPhone or iPad choose Share, then “Add to Home Screen”. In Chrome or Edge choose “Install” in the menu.'}</p>
      {prompt ? <Button onClick={() => void prompt()}>Install</Button> : null}
    </section>
  );
}

function CloseAccount({ hasPassword }: { hasPassword: boolean }) {
  const { me } = useShell();
  const [open, setOpen] = useState(false);
  const form = useForm(TwoStepStartInput, ({ password }) => signOut(me.user.id, { password }));
  return (
    <section className="panel" aria-labelledby="close">
      <h2 id="close">Close your account</h2>
      <p className="sub">You leave every workspace, and your name, address, picture and sign-in are removed at once. What you wrote stays in its conversations as “Former member”. If you’re the only owner of a workspace, make somebody else an owner or delete it first.</p>
      <Button variant="danger" onClick={() => setOpen(true)}>Close account</Button>
      {open ? (
        <Dialog title="Close your account?" onClose={() => setOpen(false)}>
          <form onSubmit={form.onSubmit()} noValidate>
            <p>This can’t be undone. Your account is {me.user.email}.</p>
            {hasPassword ? <PasswordField label="Your password" name="password" autoComplete="current-password" required error={form.fields.password} />
              : <p className="hint">You sign in with Google. If you signed in more than 15 minutes ago, sign out and in again first.</p>}
            <FormError>{form.error}</FormError>
            <Button type="submit" variant="danger" busy={form.busy}>Close my account</Button>
          </form>
        </Dialog>
      ) : null}
    </section>
  );
}
