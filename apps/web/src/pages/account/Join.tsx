import { listed } from '../../lib/activity.ts';
import { dateOf } from '../../lib/time.ts';
import { AcceptInviteInput, OPEN_PATH, type AcceptInviteResult, type InvitePeek } from '@threadbuz/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { apiAs, isCode, messageOf } from '../../data/api.ts';
import { refreshMe, signOut, useConfig, useMe } from '../../data/session.ts';
import { useForm } from '../../lib/form.ts';
import { keepInvite, linkToken, pendingInvite, rememberEmail } from '../../lib/pending.ts';
import { Button } from '../../ui/Button.tsx';
import { Field, FormError } from '../../ui/Field.tsx';
import { Frame, GoogleButton, Or, Problem, Splash, useInvite } from './Frame.tsx';

const CLOSED: Record<Exclude<InvitePeek['state'], 'open'>, readonly [string, string]> = {
  used: ['This invitation was already used', 'If that was you, sign in. Otherwise ask for a new one.'],
  revoked: ['This invitation was withdrawn', 'Ask the person who invited you for a new one.'],
  expired: ['This invitation has expired', 'Invitations work for seven days. Ask the person who invited you for a new one.'],
  unavailable: ['This workspace isn’t available', 'It isn’t taking new members right now. Ask the person who invited you.'],
};

export function Join() {
  // Kept in this browser until it is used, because signing in may lead through Google or a mailbox.
  const [token] = useState(() => {
    const fromLink = linkToken();
    if (fromLink) keepInvite(fromLink);
    return fromLink ?? pendingInvite();
  });
  const me = useMe();
  const config = useConfig();
  const invite = useInvite(token);
  const leave = () => {
    keepInvite(null);
    return true;
  };

  if (!token || isCode(invite.error, 'invite_invalid', 'validation_failed')) {
    return (
      <Frame title="This invitation isn’t valid" lead="The link may be incomplete. Copy all of it from the message, or ask for a new one.">
        <Link className="btn primary wide" to={OPEN_PATH} onClick={leave}>Go to ThreadBuz</Link>
      </Frame>
    );
  }
  if (invite.isPending || config.isPending || me.isPending) return <Splash account label="Opening your invitation" />;
  const broken = invite.error ?? config.error ?? me.error;
  if (broken) return <Problem error={broken} onRetry={() => Promise.all([invite.refetch(), config.refetch(), me.refetch()])} />;
  const peek = invite.data!;
  if (peek.state !== 'open') {
    const [title, lead] = CLOSED[peek.state];
    return <Frame title={title} lead={lead}><Link className="btn primary wide" to={OPEN_PATH} onClick={leave}>Go to ThreadBuz</Link></Frame>;
  }
  const heading = peek.kind === 'owner' ? 'You’re invited to set up a workspace' : <>Join {peek.workspaceName}</>;

  if (!me.data) {
    return (
      <Frame title="Your invitation" heading={heading} lead={<>This invitation is for <b>{peek.email}</b>. {peek.hasAccount ? 'Sign in' : 'Create an account'} with that address to accept it.</>}>
        {config.data!.google ? <GoogleButton /> : null}
        {config.data!.email ? (
          <>
            {config.data!.google ? <Or /> : null}
            <Link className={`btn wide ${config.data!.google ? '' : 'primary'}`} to={peek.hasAccount ? '/signin' : '/signup'} onClick={() => rememberEmail(peek.email)}>
              {peek.hasAccount ? 'Sign in with email' : 'Sign up with email'}
            </Link>
            {peek.hasAccount ? null : <p className="switch">Already have an account? <Link to="/signin" onClick={() => rememberEmail(peek.email)}>Sign in</Link></p>}
          </>
        ) : null}
      </Frame>
    );
  }
  if (me.data.user.email.toLowerCase() !== peek.email.toLowerCase()) return <WrongAccount userId={me.data.user.id} current={me.data.user.email} wanted={peek.email} onLeave={leave} />;
  if (peek.kind === 'owner') return <Navigate to="/start" replace />;
  return <Accept token={token} userId={me.data.user.id} name={me.data.user.name} peek={peek} />;
}

function Accept({ token, userId, name, peek }: { token: string; userId: string; name: string; peek: InvitePeek }) {
  const navigate = useNavigate();
  const form = useForm(AcceptInviteInput, async (value) => {
    const { workspaceId } = await apiAs(userId).post<AcceptInviteResult>('/invites/accept', value);
    keepInvite(null);
    await refreshMe();
    await navigate(`/w/${workspaceId}`, { replace: true });
  });
  return (
    <Frame title={`Join ${peek.workspaceName}`} lead={peek.guest ? <>You’ll join as a guest from <b>{peek.guest.company}</b>. You take part in {listed(peek.guest.rooms.map((name) => `#${name}`)) || 'the channels chosen for you'} and see nothing else{peek.guest.until ? `, until ${dateOf(peek.guest.until)}` : ''}.</> : <>You’ll join as {peek.role === 'admin' ? 'an admin' : 'a member'}.</>}>
      <form onSubmit={form.onSubmit({ token })} noValidate>
        <Field label="Your name in this workspace" name="displayName" autoComplete="name" required maxLength={80} defaultValue={name} error={form.fields.displayName} hint="Your teammates see this next to your messages." autoFocus />
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" wide busy={form.busy}>Join workspace</Button>
      </form>
    </Frame>
  );
}

function WrongAccount({ userId, current, wanted, onLeave }: { userId: string; current: string; wanted: string; onLeave: () => void }) {
  const change = useMutation({
    mutationFn: () => signOut(userId),
    onSuccess: () => rememberEmail(wanted),
  });
  return (
    <Frame title="This invitation is for someone else" lead={<>It was sent to <b>{wanted}</b>. You’re signed in as <b>{current}</b>.</>}>
      <FormError>{change.error ? messageOf(change.error) : null}</FormError>
      <Button variant="primary" wide busy={change.isPending} onClick={() => change.mutate()}>Sign out and switch account</Button>
      <p className="switch"><Link to={OPEN_PATH} onClick={onLeave}>Stay signed in as {current}</Link></p>
    </Frame>
  );
}
