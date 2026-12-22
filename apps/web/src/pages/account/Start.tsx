import { CreateWorkspaceInput, Email, InviteInput, normalizeRoomName, OPEN_PATH, type CreateWorkspaceResult, type InviteResult, type Me } from '@threadbuz/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { apiAs, messageOf } from '../../data/api.ts';
import { refreshMe, signOut } from '../../data/session.ts';
import { useForm } from '../../lib/form.ts';
import { keepInvite, pendingInvite } from '../../lib/pending.ts';
import { Button } from '../../ui/Button.tsx';
import { Field, FormError } from '../../ui/Field.tsx';
import { Frame, Splash, useInvite } from './Frame.tsx';

/** Splits pasted addresses on spaces, commas, semicolons and lines. */
export const splitEmails = (text: string): string[] => [...new Set(text.split(/[\s,;]+/).map((item) => item.replace(/^<|>$/g, '').toLowerCase()).filter(Boolean))];

export function Start({ me }: { me: Me }) {
  const token = pendingInvite();
  const invite = useInvite(token);
  const [created, setCreated] = useState<CreateWorkspaceResult | null>(null);
  const [channel, setChannel] = useState('');
  const navigate = useNavigate();
  const owner = invite.data?.kind === 'owner' && invite.data.state === 'open';
  const form = useForm(CreateWorkspaceInput, async (value) => {
    const result = await apiAs(me.user.id).post<CreateWorkspaceResult>('/workspaces', value);
    if (owner) keepInvite(null);
    setCreated(result);
  });
  const leave = useMutation({ mutationFn: () => signOut(me.user.id) });
  const open = async (result: CreateWorkspaceResult) => {
    await refreshMe();
    await navigate(`/w/${result.workspaceId}/c/${result.roomId}`, { replace: true });
  };

  if (token && invite.isPending) return <Splash account />;
  if (created) return <InviteStep me={me} created={created} onDone={() => void open(created)} />;
  if (!me.canCreateWorkspace && !owner) {
    return (
      <Frame title="No workspace yet" heading="You’re not in a workspace yet" lead={<>You’re signed in as <b>{me.user.email}</b>. Ask a workspace owner to invite that address, then open the link in the invitation.</>}>
        <FormError>{leave.error ? messageOf(leave.error) : null}</FormError>
        <Button wide busy={leave.isPending} onClick={() => leave.mutate()}>Sign out</Button>
      </Frame>
    );
  }
  const channelName = normalizeRoomName(channel);
  return (
    <Frame title="Create a workspace" lead="A workspace is where your team talks. Clients never see inside it." footer={me.workspaces.length ? <Link to={OPEN_PATH}>Back to {me.workspaces.length > 1 ? 'your workspaces' : me.workspaces[0]!.name}</Link> : `Signed in as ${me.user.email}`}>
      <form onSubmit={form.onSubmit({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', ...(channelName ? { channelName } : { channelName: undefined }), ...(owner && token ? { inviteToken: token } : {}) })} noValidate>
        <Field label="Workspace name" name="name" required maxLength={80} placeholder="Northstar Studio" autoComplete="organization" error={form.fields.name} autoFocus />
        <Field label="Your name" name="displayName" required maxLength={80} defaultValue={me.user.name} autoComplete="name" error={form.fields.displayName} />
        <Field label="First project or client" name="channelName" maxLength={80} placeholder="North Bakery" value={channel} onChange={(event) => setChannel(event.target.value)} error={form.fields.channelName} hint={channelName ? <>Creates <b>#{channelName}</b> next to #general.</> : 'Optional. Creates a channel for it next to #general.'} />
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" wide busy={form.busy}>Create workspace</Button>
      </form>
    </Frame>
  );
}

function InviteStep({ me, created, onDone }: { me: Me; created: CreateWorkspaceResult; onDone: () => void }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<InviteResult['results'] | null>(null);
  const emails = splitEmails(text);
  const wrong = emails.filter((email) => !Email.safeParse(email).success);
  const form = useForm(InviteInput, async (value) => {
    const { results } = await apiAs(me.user.id, `/workspaces/${created.workspaceId}`).post<InviteResult>('/invites', value);
    // Without a mail provider the owner passes the links on, so they must see them before moving on.
    if (results.some((item) => item.link)) setResult(results);
    else onDone();
  });
  if (result) {
    return (
      <Frame title="Share these links" lead="This server doesn’t send mail. Pass each link to the person it’s for. It works once, for 7 days, and only with their address.">
        <InviteLinks results={result} />
        <Button variant="primary" wide onClick={onDone}>Open the workspace</Button>
      </Frame>
    );
  }
  return (
    <Frame title="Invite your team" lead="They join as members and see public channels and whatever you add them to.">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!emails.length) onDone();
          else if (!wrong.length) form.run({ emails, role: 'member' });
        }}
        noValidate
      >
        <div className="field">
          <label htmlFor="invite-emails">Email addresses</label>
          <textarea id="invite-emails" className="textarea" value={text} onChange={(event) => setText(event.target.value)} placeholder="maya@studio.com, zoe@studio.com" autoCapitalize="none" spellCheck={false} aria-describedby="invite-note" autoFocus />
          <p id="invite-note" className={wrong.length && !/[^\s,;]$/.test(text) ? 'error' : 'hint'}>
            {wrong.length && !/[^\s,;]$/.test(text) ? `Check ${wrong[0]}` : 'Separate addresses with commas or new lines. Up to 20 at a time.'}
          </p>
        </div>
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" wide busy={form.busy} disabled={!emails.length || wrong.length > 0}>{emails.length > 1 ? `Send ${emails.length} invitations` : 'Send invitation'}</Button>
      </form>
      <p className="switch"><button type="button" className="link" onClick={onDone}>Skip for now</button></p>
    </Frame>
  );
}

export function InviteLinks({ results }: { results: InviteResult['results'] }) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <ul className="invite-links">
      {results.map((item) => (
        <li key={item.email}>
          <span className="truncate">{item.email}</span>
          {item.link ? (
            <Button onClick={() => void navigator.clipboard.writeText(item.link!).then(() => setCopied(item.email))}>{copied === item.email ? 'Copied' : 'Copy link'}</Button>
          ) : <span className="tag">{item.outcome === 'already_member' ? 'Already a member' : 'Sent'}</span>}
        </li>
      ))}
    </ul>
  );
}
