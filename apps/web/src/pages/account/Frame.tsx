import { useMutation } from '@tanstack/react-query';
import type { GoogleResult, InvitePeek } from '@threadbuz/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import googleG from '../../assets/google-g.png';
import { api, isCode, messageOf } from '../../data/api.ts';
import { keepInvite, pendingInvite } from '../../lib/pending.ts';
import { useTitle } from '../../lib/title.ts';
import { FormError } from '../../ui/Field.tsx';
import { Button } from '../../ui/Button.tsx';

/** The card every account screen uses. */
export function Frame({ title, heading = title, lead, children, footer }: { title: string; heading?: ReactNode; lead?: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  useTitle(title);
  return (
    <div className="account">
      <header className="account-brand">
        <img src="/ThreadBuz.svg" alt="" width={30} height={30} />
        <span>ThreadBuz</span>
      </header>
      <main className="account-card surface">
        <h1>{heading}</h1>
        {lead ? <p className="lead">{lead}</p> : null}
        {children}
      </main>
      <footer className="account-foot">{footer ?? 'Team chat. Clear decisions.'}</footer>
    </div>
  );
}

/** Appears only if the answer takes long enough to notice. */
export function Splash({ label = 'Loading' }: { label?: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 250);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="account splash" role="status" aria-label={label}>
      {shown ? <><img src="/ThreadBuz.svg" alt="" width={44} height={44} /><span className="spinner" /></> : null}
    </div>
  );
}

export function Problem({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const waiting = isCode(error, 'not_configured');
  return (
    <Frame title={waiting ? 'Almost ready' : 'Can’t connect'} lead={messageOf(error)}>
      <Button variant="primary" wide onClick={onRetry}>Try again</Button>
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
