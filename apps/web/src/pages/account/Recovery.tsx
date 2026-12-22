import { EmailInput, PASSWORD_MIN, ResetPasswordInput } from '@threadbuz/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, messageOf } from '../../data/api.ts';
import { queryClient, refreshMe } from '../../data/session.ts';
import { useForm } from '../../lib/form.ts';
import { linkToken, rememberedEmail, rememberEmail } from '../../lib/pending.ts';
import { Button } from '../../ui/Button.tsx';
import { Field, FormError, PasswordField } from '../../ui/Field.tsx';
import { Frame } from './Frame.tsx';
import { ResendButton } from './Resend.tsx';

export function Forgot() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm(EmailInput, async (value) => {
    await api.post('/auth/recovery', value);
    rememberEmail(value.email);
    setSentTo(value.email);
  });
  if (sentTo) {
    // The same words whether or not the address has an account.
    return (
      <Frame title="Check your email" lead={<>If <b>{sentTo}</b> has an account, a link to choose a new password is on its way. It works for one hour.</>}>
        <p className="switch">Nothing there? Look in spam, or <ResendButton email={sentTo} path="/auth/recovery" startWaiting />.</p>
        <p className="switch"><Link to="/signin">Back to sign in</Link></p>
      </Frame>
    );
  }
  return (
    <Frame title="Reset your password" lead="Enter your email and we’ll send you a link to choose a new one.">
      <form onSubmit={form.onSubmit()} noValidate>
        <Field label="Email" name="email" type="email" inputMode="email" autoComplete="username" required defaultValue={rememberedEmail()} error={form.fields.email} autoFocus />
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" wide busy={form.busy}>Send the link</Button>
      </form>
      <p className="switch"><Link to="/signin">Back to sign in</Link></p>
    </Frame>
  );
}

const Unusable = ({ what, again }: { what: string; again: string }) => (
  <Frame title="This link doesn’t work" lead={`${what} Links work once and only for a short time.`}>
    <Link className="btn primary wide" to={again}>{again === '/forgot' ? 'Get a new link' : 'Go to sign in'}</Link>
  </Frame>
);

export function Reset() {
  const token = linkToken();
  const form = useForm(ResetPasswordInput, async (value) => {
    await api.post('/auth/reset', value);
    // Every session of the account ended with the old password, this browser's included.
    await refreshMe();
  });
  if (!token) return <Unusable what="It may have been used already, or copied without its last part." again="/forgot" />;
  if (form.done) {
    return (
      <Frame title="Password changed" lead="You’ve been signed out everywhere else. Sign in with your new password.">
        <Link className="btn primary wide" to="/signin">Sign in</Link>
      </Frame>
    );
  }
  return (
    <Frame title="Choose a new password">
      <form onSubmit={form.onSubmit({ token })} noValidate>
        <PasswordField label="New password" name="password" autoComplete="new-password" required error={form.fields.password} hint={`At least ${PASSWORD_MIN} characters. A few unrelated words work well.`} autoFocus />
        <FormError>{form.error ? <span>{form.error} <Link to="/forgot">Get a new link</Link></span> : null}</FormError>
        <Button type="submit" variant="primary" wide busy={form.busy}>Save password</Button>
      </form>
    </Frame>
  );
}

/** A press of the button confirms the address. Mail scanners open links by themselves, and that must not count. */
export function Verify() {
  const token = linkToken();
  const confirm = useMutation({
    mutationFn: () => api.post('/auth/verify', { token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['me'] }),
  });
  if (!token) return <Unusable what="It may have been used already, or copied without its last part." again="/signin" />;
  if (confirm.isSuccess) {
    return (
      <Frame title="Email confirmed" lead="Your address is confirmed. You can sign in now.">
        <Link className="btn primary wide" to="/signin">Continue to sign in</Link>
      </Frame>
    );
  }
  return (
    <Frame title="Confirm your email" lead="One press and your ThreadBuz account is ready.">
      <FormError>{confirm.error ? <span>{messageOf(confirm.error)} <Link to="/signin">Sign in to get another.</Link></span> : null}</FormError>
      <Button variant="primary" wide busy={confirm.isPending} onClick={() => confirm.mutate()}>Confirm my email</Button>
    </Frame>
  );
}
