import { useEffect, useState } from 'react';

type Result = { state: 'checking' | 'unavailable' } | { state: 'up' | 'down'; at: string };

/**
 * Asks the running service once, when the page opens. Whatever can't be confirmed is called unavailable: the page never
 * assumes that things are fine.
 */
export function StatusCheck() {
  const [result, setResult] = useState<Result>({ state: 'checking' });
  useEffect(() => {
    const stop = new AbortController();
    const slow = setTimeout(() => stop.abort(), 10_000);
    void (async () => {
      let next: Result = { state: 'unavailable' };
      try {
        const response = await fetch('/readyz', { cache: 'no-store', signal: stop.signal });
        const body = (await response.json()) as { status?: unknown };
        const at = new Date().toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
        if (response.ok && body.status === 'ready') next = { state: 'up', at };
        else if (response.status === 503) next = { state: 'down', at };
      } catch {
        // No answer, or one that isn't from the service.
      }
      clearTimeout(slow);
      setResult(next);
    })();
    return () => clearTimeout(slow);
  }, []);
  return (
    <div role="status">
      {result.state === 'up' && <><p className="status-line good">The service and its database answered.</p><p className="quiet">Checked from your browser on {result.at}. This is one check, not a history.</p></>}
      {result.state === 'down' && <><p className="status-line bad">The service answered that it isn’t ready.</p><p className="quiet">Checked from your browser on {result.at}. Try again in a few minutes.</p></>}
      {result.state === 'unavailable' && <p className="status-line">Live status is unavailable.</p>}
      {result.state === 'checking' && <p className="status-line">Checking…</p>}
    </div>
  );
}
