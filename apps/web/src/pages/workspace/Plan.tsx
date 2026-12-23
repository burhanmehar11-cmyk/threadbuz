import { PLANS, type FirstSteps, type Measures, type PlanPage, type Usage } from '@threadbuz/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { messageOf } from '../../data/api.ts';
import { amount, TIER, planLine, planNotice, planOf, span } from '../../lib/plan.ts';
import { useStore } from '../../lib/store.ts';
import { shortDate } from '../../lib/time.ts';
import { reviewStatus } from '../../lib/reviews.ts';
import { Button } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { FormError } from '../../ui/Field.tsx';
import { Check, Circle, Icon } from '../../ui/Icon.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { isManager, useShell } from './context.ts';

export function PlanBanner() {
  const { store, go } = useShell();
  const boot = useStore(store).boot!;
  const manager = isManager(boot.me.role);
  const text = planNotice(planOf(boot), manager);
  if (!text) return null;
  return <div className="banner" role="status"><span>{text}</span>{manager ? <button type="button" onClick={() => go('settings/data')}>See your plan</button> : null}</div>;
}

export function PlanSettings() {
  const { store } = useShell();
  const boot = useStore(store).boot!;
  const plan = planOf(boot);
  const client = useQueryClient();
  const toast = useToast();
  const key = ['plan', store.id];
  const page = useQuery({ queryKey: key, queryFn: ({ signal }) => store.api.get<PlanPage>('/plan', { signal }), staleTime: 0 });
  const usage = useQuery({ queryKey: ['usage', store.id], queryFn: ({ signal }) => store.api.get<Usage>('/usage', { signal }) });
  const [chosen, setChosen] = useState<'studio' | 'agency' | null>(null);
  const ask = useMutation({
    mutationFn: (tier: 'studio' | 'agency') => store.api.post('/plan/requests', { tier }),
    onSuccess: () => {
      setChosen(null);
      toast('Your request is on its way.');
      return client.invalidateQueries({ queryKey: key });
    },
  });
  if (!plan) return null;
  const over = (tier: 'studio' | 'agency') => {
    const next = PLANS.find((item) => item.id === tier)!;
    const now = usage.data;
    if (!now) return [];
    return [
      now.seats.used > next.seats && `You have ${now.seats.used} people, and this plan has room for ${next.seats}. Nobody is removed, but nobody new can join until there is room.`,
      now.projects.used > next.projects && `You have ${now.projects.used} active clients, and this plan has room for ${next.projects}. They stay, but you can’t add another until there is room.`,
      now.storage.used > next.storageBytes && `Your pictures take more than ${amount(next.storageBytes)}. They stay, but you can’t add more.`,
    ].filter((line): line is string => Boolean(line));
  };
  return (
    <section className="panel wide" aria-labelledby="plan">
      <div className="panel-head"><h2 id="plan">Your plan</h2><span className={`tag ${plan.state === 'active' ? 'ok' : plan.state === 'trialing' ? '' : 'warn'}`}>{TIER[plan.tier]}</span></div>
      <p className="sub">{planLine(plan)}{page.data?.exportUntil ? ` Download what you need before ${shortDate(page.data.exportUntil)}.` : ''}</p>
      {boot.me.role === 'owner' ? (
        <ul className="plans">
          {PLANS.filter((item) => item.id !== 'trial').map((item) => {
            const id = item.id as 'studio' | 'agency';
            const current = plan.tier === id && plan.state === 'active';
            return (
              <li key={id}>
                <h3>{item.name}</h3>
                <p className="sub">{item.seats} people · {item.projects} active clients · {item.reviews} client reviews a month · {amount(item.storageBytes)} of pictures</p>
                {current ? <span className="tag ok">Your plan</span> : page.data?.wanted === id ? <span className="tag accent">Requested</span> : <Button onClick={() => setChosen(id)}>Ask for {item.name}</Button>}
              </li>
            );
          })}
        </ul>
      ) : <p className="sub">An owner of the workspace can change the plan.</p>}
      {chosen ? (
        <Dialog title={`Ask for ${TIER[chosen]}?`} onClose={() => setChosen(null)}>
          <p>Nothing is charged here. Whoever runs this server gets your request, agrees the details with you, and then switches your workspace over.</p>
          {over(chosen).map((line) => <p key={line} className="notice warn">{line}</p>)}
          {ask.isError ? <FormError>{messageOf(ask.error)}</FormError> : null}
          <div className="modal-actions"><Button onClick={() => setChosen(null)}>Cancel</Button><Button variant="primary" busy={ask.isPending} onClick={() => ask.mutate(chosen)}>Send request</Button></div>
        </Dialog>
      ) : null}
    </section>
  );
}

export function ReviewMeasures() {
  const { store } = useShell();
  const { me } = useStore(store).boot!;
  const client = useQueryClient();
  const toast = useToast();
  const key = ['measures', store.id];
  const measures = useQuery({ queryKey: key, queryFn: ({ signal }) => store.api.get<Measures>('/measures', { signal }), staleTime: 0 });
  const share = useMutation({
    mutationFn: (measuresShared: boolean) => store.api.patch('', { measuresShared }),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
  });
  const now = measures.data;
  if (!now) return null;
  const closed = now.decided + now.unanswered;
  return (
    <section className="panel" aria-labelledby="measures">
      <h2 id="measures">How client reviews go</h2>
      {now.sent ? (
        <dl className="numbers">
          <div><dt>Answered</dt><dd>{closed ? `${Math.round((now.decided / closed) * 100)}%` : '–'}</dd><dd className="sub">{now.decided} of {closed} that ended</dd></div>
          <div><dt>Usual time to an answer</dt><dd>{span(now.medianHours)}</dd><dd className="sub">half are faster</dd></div>
          <div><dt>First answer</dt><dd>{span(now.firstDecisionHours)}</dd><dd className="sub">after the workspace began</dd></div>
          <div><dt>Weeks with reviews</dt><dd>{now.reviewWeeks}</dd><dd className="sub">of the last 12</dd></div>
        </dl>
      ) : <p className="sub">Numbers appear here once work has gone to a client.</p>}
      {me.role === 'owner' ? (
        <label className="check">
          <input type="checkbox" checked={share.isPending ? share.variables : now.shared} disabled={share.isPending} onChange={(event) => share.mutate(event.target.checked)} />
          <span>Share these numbers to help improve ThreadBuz<br /><small className="sub">Only these numbers, added up with those of others. Never names, addresses, messages or what clients wrote.</small></span>
        </label>
      ) : null}
    </section>
  );
}

const hideKey = (workspace: string, user: string) => `threadbuz.first-steps.hidden.v1:${user}:${workspace}`;
/** What makes a new workspace useful, for whoever sets it up. It goes when it is done or closed. */
export function Steps({ begun }: { begun: boolean }) {
  const { store, go, open } = useShell();
  const boot = useStore(store).boot!;
  const manager = isManager(boot.me.role) && boot.workspace.status === 'active';
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(hideKey(store.id, boot.me.userId)) !== null;
    } catch {
      return false;
    }
  });
  const steps = useQuery({ queryKey: ['first-steps', store.id, boot.members.length], queryFn: ({ signal }) => store.api.get<FirstSteps>('/first-steps', { signal }), enabled: manager && !hidden, placeholderData: (before) => before, staleTime: 0 });
  const done = steps.data;
  const reviews = reviewStatus(boot).ready;
  if (!manager || hidden || !done) return null;
  const list = [
    { label: 'Invite the people you work with', done: done.people, act: () => open({ kind: 'invite' }) },
    { label: 'Write the first message', done: done.message || begun, act: () => document.querySelector<HTMLElement>('.composer textarea')?.focus() },
    ...(reviews ? [{ label: 'Add a client', done: done.client, act: () => go('reviews/clients') }, { label: 'Send work to a client: open a message’s menu and choose “Request review”', done: done.review, act: null }] : []),
  ];
  if (list.every((step) => step.done)) return null;
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem(hideKey(store.id, boot.me.userId), '1');
    } catch {
      // Then it is back after the next visit.
    }
  };
  return (
    <section className="first-steps" aria-labelledby="steps">
      <div className="panel-head"><h3 id="steps">First steps</h3><Button variant="quiet" onClick={hide}>Hide</Button></div>
      <ol>
        {list.map((step) => (
          <li key={step.label} data-done={step.done || undefined}>
            <Icon as={step.done ? Check : Circle} />
            {step.done || !step.act ? <span>{step.label}{step.done ? <span className="sr-only"> (done)</span> : null}</span> : <button type="button" className="link" onClick={step.act}>{step.label}</button>}
          </li>
        ))}
      </ol>
    </section>
  );
}
