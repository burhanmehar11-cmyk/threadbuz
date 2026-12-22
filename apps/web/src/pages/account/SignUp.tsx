import { OPEN_PATH, PASSWORD_MIN, SignUpInput } from '@threadbuz/contracts';
import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { api } from '../../data/api.ts';
import { useConfig, useMe } from '../../data/session.ts';
import { useForm } from '../../lib/form.ts';
import { pendingInvite, rememberEmail } from '../../lib/pending.ts';
import { Button } from '../../ui/Button.tsx';
import { Field, FormError, PasswordField } from '../../ui/Field.tsx';
import { Frame, GoogleButton, Or, Problem, Splash, useInvite } from './Frame.tsx';
import { ResendButton } from './Resend.tsx';

export function SignUp() {
  const me = useMe();
  const config = useConfig();
  const token = pendingInvite();
  const invite = useInvite(token);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm(SignUpInput, async (value) => {
    await api.post('/auth/sign-up', value);
    // The link may open in another tab. This fills in the address there.
    rememberEmail(value.email);
    setSentTo(value.email);
  });

  if (me.data) return <Navigate to={OPEN_PATH} replace />;
  if (config.isPending || (token && invite.isPending)) return <Splash account />;
  if (config.isError) return <Problem error={config.error} onRetry={() => config.refetch()} />;
  const open = invite.data?.state === 'open' ? invite.data : null;
  const allowed = config.data.publicSignup || config.data.setup || open !== null;

  if (!config.data.email || !allowed) {
    return (
      <Frame title="Create an account" heading={allowed ? 'Create your account' : 'ThreadBuz is invitation-only'} lead={allowed ? undefined : 'Ask your workspace owner for an invitation, then open the link in it.'}>
        {config.data.google && allowed ? <GoogleButton /> : null}
        <p className="switch">Already have an account? <Link to="/signin">Sign in</Link></p>
      </Frame>
    );
  }
  if (sentTo) {
    return (
      <Frame title="Check your email" lead={<>We sent a link to <b>{sentTo}</b>. Open it to confirm your address, then sign in. It works for 24 hours.</>}>
        <p className="switch">Nothing there? Look in spam, or <ResendButton email={sentTo} startWaiting />.</p>
        <p className="switch"><button type="button" className="link" onClick={() => { setSentTo(null); form.reset(); }}>Use a different address</button></p>
      </Frame>
    );
  }
  return (
    <Frame title="Create an account" heading="Create your account" lead={open ? (open.kind === 'owner' ? 'You’re invited to set up a workspace.' : <>You’re joining <b>{open.workspaceName}</b>.</>) : config.data.setup ? 'Nobody has an account here yet. Use the address set as OWNER_EMAIL.' : undefined}>
      {config.data.google ? <><GoogleButton /><Or /></> : null}
      <form onSubmit={form.onSubmit(token && open ? { inviteToken: token } : {})} noValidate>
        <Field label="Your name" name="name" autoComplete="name" required maxLength={80} error={form.fields.name} autoFocus={!config.data.google} />
        <Field label="Email" name="email" type="email" inputMode="email" autoComplete="username" required defaultValue={open?.email} readOnly={open !== null} error={form.fields.email} hint={open ? 'The invitation works only with this address.' : undefined} />
        <PasswordField label="Password" name="password" autoComplete="new-password" required error={form.fields.password} hint={`At least ${PASSWORD_MIN} characters. A few unrelated words work well.`} />
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" wide busy={form.busy}>Create account</Button>
      </form>
      <p className="switch">Already have an account? <Link to="/signin">Sign in</Link></p>
    </Frame>
  );
}
