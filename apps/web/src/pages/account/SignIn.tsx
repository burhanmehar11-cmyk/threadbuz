import { OPEN_PATH, SignInInput, TwoStepInput, type SignInResult } from '@threadbuz/contracts';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { api, isCode } from '../../data/api.ts';
import { refreshMe, useConfig, useMe } from '../../data/session.ts';
import { useForm } from '../../lib/form.ts';
import { pendingInvite, rememberedEmail, rememberEmail } from '../../lib/pending.ts';
import { Button } from '../../ui/Button.tsx';
import { Field, FormError, PasswordField } from '../../ui/Field.tsx';
import { Frame, GoogleButton, Or, Problem, Splash, useInvite } from './Frame.tsx';
import { ResendButton } from './Resend.tsx';

/** What Google's answer means for the person. Codes come back in the address after a failed round trip. */
const GOOGLE_ERRORS: Record<string, string> = {
  access_denied: 'You cancelled signing in with Google.',
  account_not_linked: 'This address has an account that isn’t confirmed yet. Reset its password to confirm it’s yours, then continue with Google.',
  invite_required: 'ThreadBuz is invitation-only here. Open the link in your invitation, then sign in with the address it was sent to.',
  email_not_verified: 'Google hasn’t confirmed that email address yet. Confirm it with Google, then try again.',
};

const NOT_THE_OWNER = 'That isn’t the owner’s address. Continue with the one set as OWNER_EMAIL in this site’s settings.';

/** The second step. Its first part is remembered by the browser for ten minutes. */
function CodeStep({ onDone, onBack }: { onDone: () => Promise<unknown>; onBack: () => void }) {
  const [recovery, setRecovery] = useState(false);
  const form = useForm(TwoStepInput, async (value) => {
    await api.post('/auth/two-step', value);
    await onDone();
  });
  const gone = isCode(form.failure, 'unauthenticated');
  return (
    <Frame title="Sign in" heading="One more step" lead={recovery ? 'Enter one of the recovery codes you kept when you turned on two-step sign-in. It works once.' : 'Enter the six digits your authenticator app shows for ThreadBuz.'}>
      <form key={String(recovery)} onSubmit={form.onSubmit({ recovery })} noValidate>
        <Field label={recovery ? 'Recovery code' : 'Code'} name="code" inputMode={recovery ? 'text' : 'numeric'} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} required maxLength={recovery ? 20 : 8} error={form.fields.code} autoFocus />
        <FormError>{gone ? 'That took too long. Go back and enter your password again.' : form.error}</FormError>
        <Button type="submit" variant="primary" wide busy={form.busy}>Sign in</Button>
      </form>
      <p className="switch"><button type="button" className="link" onClick={() => { form.reset(); setRecovery(!recovery); }}>{recovery ? 'Use the app instead' : 'I don’t have my phone'}</button></p>
      <p className="switch"><button type="button" className="link" onClick={onBack}>Back</button></p>
    </Frame>
  );
}

export function SignIn() {
  const me = useMe();
  const config = useConfig();
  const navigate = useNavigate();
  const invite = useInvite(pendingInvite());
  const [params] = useSearchParams();
  // Kept for this visit and removed from the address, so a reload does not repeat an old message.
  const [failed] = useState(() => params.get('error'));
  const [email, setEmail] = useState(rememberedEmail);
  const [codeWanted, setCodeWanted] = useState(false);
  const enter = async () => {
    rememberEmail(null);
    await refreshMe();
    await navigate(OPEN_PATH, { replace: true });
  };
  const form = useForm(SignInInput, async (value) => {
    if ((await api.post<SignInResult>('/auth/sign-in', value)).next === 'two_factor') return setCodeWanted(true);
    await enter();
  });

  if (me.data) return <Navigate to={OPEN_PATH} replace />;
  if (codeWanted) return <CodeStep onDone={enter} onBack={() => setCodeWanted(false)} />;
  if (config.isPending || (me.isPending && !me.isError)) return <Splash account />;
  if (config.isError) return <Problem error={config.error} onRetry={() => config.refetch()} />;
  const { google, email: withEmail, publicSignup, setup } = config.data;
  const open = invite.data?.state === 'open' ? invite.data : null;
  const canSignUp = withEmail && (publicSignup || setup || open !== null);
  const googleError = !failed ? null : failed === 'invite_required' && setup ? NOT_THE_OWNER : (GOOGLE_ERRORS[failed] ?? 'Signing in with Google didn’t finish. Try again.');

  return (
    <Frame
      title="Sign in"
      heading="Sign in to ThreadBuz"
      lead={open ? <>Use <b>{open.email}</b> to {open.kind === 'owner' ? 'set up your workspace' : <>join <b>{open.workspaceName}</b></>}.</> : setup ? 'Nobody has signed in here yet. The owner goes first and creates the workspace.' : 'Pick up the conversation where you left it.'}
      corner={<><span>Just looking?</span> <a href="/demo">Try the demo</a></>}
    >
      <FormError>{googleError && !form.busy && !form.failure ? googleError : null}</FormError>
      {google ? <GoogleButton /> : null}
      {google && withEmail ? <Or /> : null}
      {withEmail ? (
        <form onSubmit={form.onSubmit({ remember: true })} noValidate>
          <Field label="Email" name="email" type="email" autoComplete="username" inputMode="email" required value={email} onChange={(event) => setEmail(event.target.value)} error={form.fields.email} autoFocus={!google && !email} />
          <PasswordField label="Password" name="password" autoComplete="current-password" required error={form.fields.password} aside={<Link to="/forgot" onClick={() => rememberEmail(email || null)}>Forgot password?</Link>} />
          {isCode(form.failure, 'unverified') ? (
            <div className="notice warn" role="alert">
              <span>Confirm your email address first. We sent you a link when you signed up. <ResendButton email={email} /></span>
            </div>
          ) : <FormError>{form.error}</FormError>}
          <Button type="submit" variant="primary" wide busy={form.busy}>Sign in</Button>
        </form>
      ) : null}
      {canSignUp ? <p className="switch">New to ThreadBuz? <Link to="/signup">Create an account</Link></p> : null}
      {!publicSignup && !setup && !open ? <p className="switch sub">New here? Ask your workspace owner for an invitation.</p> : null}
    </Frame>
  );
}
