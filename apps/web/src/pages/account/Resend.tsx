import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../../data/api.ts';

const WAIT_SECONDS = 60;

/** Sends the confirmation link again, at most once a minute. */
export function ResendButton({ email, path = '/auth/verification', startWaiting = false }: { email: string; path?: string; startWaiting?: boolean }) {
  const [wait, setWait] = useState(startWaiting ? WAIT_SECONDS : 0);
  const send = useMutation({ mutationFn: () => api.post(path, { email }), onSuccess: () => setWait(WAIT_SECONDS) });
  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setWait((left) => Math.max(0, left - 1)), 1000);
    return () => clearInterval(timer);
  }, [waiting]);
  return (
    <>
      <button type="button" className="link" disabled={waiting || send.isPending} onClick={() => send.mutate()}>
        {waiting ? `Send again in ${wait} s` : 'Send a new link'}
      </button>
      <span className="sr-only" role="status">{send.isSuccess ? 'A new link is on its way.' : ''}</span>
      {send.error ? <span role="alert"> {messageOf(send.error)}</span> : null}
    </>
  );
}
