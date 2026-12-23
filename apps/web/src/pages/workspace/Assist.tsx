import type { AssistAnswer, AssistUse } from '@threadbuz/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { messageOf } from '../../data/api.ts';
import type { Sought } from '../../data/lists.ts';
import { pathTo } from '../../lib/activity.ts';
import { plainPreview } from '../../lib/richtext.ts';
import { useStore } from '../../lib/store.ts';
import { Button } from '../../ui/Button.tsx';
import { FormError } from '../../ui/Field.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { useShell } from './context.ts';

/** Asked for, never by itself. Each sentence leads to the message it was taken from. */
export function ShortAnswer({ sought }: { sought: Sought }) {
  const { store, go } = useShell();
  const { boot } = useStore(store);
  const ask = useMutation({ mutationFn: () => store.api.post<AssistAnswer>('/assist', sought) });
  if (!boot?.limits.assist || !boot.workspace.assistEnabled) return null;
  return (
    <section className="short-answer" aria-label="Short answer">
      {ask.data ? (
        ask.data.points.length ? (
          <>
            <h2>In short</h2>
            <ul>{ask.data.points.map((point) => <li key={point.id}>{plainPreview(point.text, 400)} <button type="button" className="link" onClick={() => go(pathTo(point))}>Open the message</button></li>)}</ul>
            <p className="hint">Whole sentences from {ask.data.read === 1 ? 'the message' : `the ${ask.data.read} newest messages`} found, as they were written. It can miss something.</p>
          </>
        ) : <p className="hint" role="status">Nothing here sums up well. The messages below are complete.</p>
      ) : (
        <>
          {ask.isError ? <FormError>{messageOf(ask.error)}</FormError> : null}
          <Button busy={ask.isPending} onClick={() => ask.mutate()}>Give me the short answer</Button>
        </>
      )}
    </section>
  );
}

export function AssistSettings() {
  const { store } = useShell();
  const toast = useToast();
  const { boot } = useStore(store);
  const on = Boolean(boot!.workspace.assistEnabled);
  const use = useQuery({ queryKey: ['assist', store.id], queryFn: ({ signal }) => store.api.get<AssistUse>('/assist', { signal }), enabled: on && Boolean(boot!.limits.assist), staleTime: 0 });
  const change = useMutation({
    mutationFn: async (assistEnabled: boolean) => {
      await store.api.patch('', { assistEnabled });
      await store.refresh();
    },
    onSuccess: (_, enabled) => toast(enabled ? 'Short answers are on.' : 'Short answers are off.'),
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  if (!boot!.limits.assist) return null;
  return (
    <section className="panel" aria-labelledby="assist">
      <div className="panel-head"><h2 id="assist">Short answers in search</h2><span className={`tag ${on ? 'ok' : ''}`}>{on ? 'On' : 'Off'}</span></div>
      <p className="sub">Picks the sentences that say most from what a search found. It reads only what the person who asks may read, and keeps neither question nor answer.</p>
      {on && use.data ? <p className="sub">This month: {use.data.requests} {use.data.requests === 1 ? 'answer' : 'answers'}, {Math.round((use.data.characters / Math.max(1, use.data.limit)) * 100)}% of the limit, cost ${use.data.cost.toFixed(2)}.</p> : null}
      <div className="intro-actions"><Button variant={on ? undefined : 'primary'} busy={change.isPending} onClick={() => change.mutate(!on)}>{on ? 'Turn them off' : 'Turn them on'}</Button></div>
    </section>
  );
}
