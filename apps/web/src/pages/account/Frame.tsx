import { useMutation } from '@tanstack/react-query';
import type { GoogleResult, InvitePeek } from '@threadbuz/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import googleG from '../../assets/google-g.png';
import { api, ApiError, isCode, messageOf } from '../../data/api.ts';
import { keepInvite, pendingInvite } from '../../lib/pending.ts';
import { useTitle } from '../../lib/title.ts';
import { FormError } from '../../ui/Field.tsx';
import { Icon, Shield } from '../../ui/Icon.tsx';
import { Button } from '../../ui/Button.tsx';
import { Scene } from './Scene.tsx';

interface FrameProps {
  title: string;
  heading?: ReactNode;
  lead?: ReactNode;
  /** Opposite the name, for people who are in the wrong place. */
  corner?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}
/** Every account page: what to do, and beside it a glimpse of what it is for. */
export function Frame({ title, heading = title, lead, corner, children, footer }: FrameProps) {
  useTitle(title);
  return (
    <div className="account">
      <Head corner={corner} />
      <main className="account-card surface">
        <h1>{heading}</h1>
        {lead ? <p className="lead">{lead}</p> : null}
        {children}
      </main>
      {footer ? <footer className="account-foot">{footer}</footer> : null}
      <Scene />
    </div>
  );
}

const Head = ({ corner }: { corner?: ReactNode }) => (
  <header className="account-head">
    {/* The public pages are separate documents, so this leaves the application. */}
    <a className="account-brand" href="/" aria-label="ThreadBuz home">
      <img src="/ThreadBuz.svg" alt="" width={32} height={32} />
      <span>ThreadBuz</span>
    </a>
    {corner ? <p className="account-corner">{corner}</p> : null}
  </header>
);

/** Appears only if the answer takes long enough to notice. In front of an account page the picture is already there. */
export function Splash({ label = 'Loading', account }: { label?: string; account?: boolean }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 250);
    return () => clearTimeout(timer);
  }, []);
  if (account) {
    return (
      <div className="account">
        <Head />
        <main className="account-card surface" role="status" aria-label={label}>{shown ? <span className="spinner" /> : null}</main>
        <Scene />
      </div>
    );
  }
  return (
    <div className="splash" role="status" aria-label={label}>
      {shown ? <><img src="/ThreadBuz.svg" alt="" width={44} height={44} /><span className="spinner" /></> : null}
    </div>
  );
}

/** What a new installation still needs, in the order to do it. The server says which of these are open. */
const STEP: Record<string, string> = { database: 'Connect a database', signin: 'Turn on sign-in', owner: 'Say who the owner is', settings: 'Correct a setting' };

const LOOK_AGAIN_MS = 6000;
/** Asks quietly whether the server works again, so nobody has to sit there pressing the button. */
function useRecovery(error: unknown, recovered: () => void) {
  const again = useEffectEvent(recovered);
  const passing = error instanceof ApiError && error.passing;
  useEffect(() => {
    if (!passing) return;
    // Being signed out is an answer too.
    const look = () => void api.get('/me').then(again, (reason: unknown) => reason instanceof ApiError && !reason.passing && again());
    const timer = setInterval(() => document.visibilityState === 'visible' && look(), LOOK_AGAIN_MS);
    window.addEventListener('online', look);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', look);
    };
  }, [passing]);
}

export function Problem({ error, onRetry }: { error: unknown; onRetry: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const waiting = isCode(error, 'not_configured');
  const open = waiting && error instanceof ApiError ? Object.keys(STEP).filter((key) => error.fields[key]) : [];
  const retry = () => {
    setBusy(true);
    void onRetry().finally(() => setBusy(false));
  };
  useRecovery(error, retry);
  return (
    <Frame title={waiting ? 'Almost ready' : isCode(error, 'rate_limited') ? 'One moment' : 'Can’t connect'} lead={messageOf(error)}>
      {open.length ? (
        <>
          <ol className="steps">{open.map((key) => <li key={key}><b>{STEP[key]}</b><p>{(error as ApiError).fields[key]}</p></li>)}</ol>
          <p>Settings are in your Vercel project under Settings, then Environment Variables. A change takes effect with the next deployment.</p>
        </>
      ) : null}
      <Button variant="primary" wide busy={busy} onClick={retry}>{waiting ? 'Check again' : 'Try again'}</Button>
    </Frame>
  );
}

/** Follows Google's branding rules: its own colors, logo and wording, at least as prominent as other ways in. */
export function GoogleButton() {
  const start = useMutation({
    mutationFn: () => api.post<GoogleResult>('/auth/google', pendingInvite() ? { inviteToken: pendingInvite() } : {}),
    onSuccess: ({ url }) => location.assign(url),
  });
  // Coming back with the browser's Back button restores this page as it was, including its spinner.
  const { reset } = start;
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) reset();
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [reset]);
  const busy = start.isPending || start.isSuccess;
  return (
    <>
      <button type="button" className="google-btn" disabled={busy} aria-busy={busy || undefined} onClick={() => start.mutate()}>
        <img src={googleG} alt="" width={20} height={20} />
        <span>Continue with Google</span>
      </button>
      <FormError>{start.error ? messageOf(start.error) : null}</FormError>
      <p className="assure"><Icon as={Shield} size={18} />Google confirms who you are. ThreadBuz never sees your Google password, mail, files or contacts.</p>
    </>
  );
}

export const Or = () => <div className="or" role="separator"><span>or</span></div>;

/** What the invitation in this browser is for. An invitation that no longer exists is dropped. */
export function useInvite(token: string | null) {
  const query = useQuery({
    queryKey: ['invite', token],
    queryFn: ({ signal }) => api.post<InvitePeek>('/invites/peek', { token }, { signal }),
    enabled: token !== null,
    staleTime: 60_000,
  });
  const gone = isCode(query.error, 'invite_invalid', 'validation_failed');
  useEffect(() => {
    if (gone) keepInvite(null);
  }, [gone]);
  return query;
}
