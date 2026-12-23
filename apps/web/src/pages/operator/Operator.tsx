import { OPEN_PATH, OperatorAction, UnlockInput, type Me, type OperatorHistory, type OperatorOverview, type OperatorState, type OperatorWorkspace, type OperatorWorkspaces, type SessionList } from '@threadbuz/contracts';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { Link } from 'react-router';
import { apiAs, isCode, messageOf } from '../../data/api.ts';
import { useForm } from '../../lib/form.ts';
import { amount, TIER, span } from '../../lib/plan.ts';
import { fullDate, shortDate, when } from '../../lib/time.ts';
import { useTitle } from '../../lib/title.ts';
import { Button } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Field, FormError } from '../../ui/Field.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { Splash } from '../account/Frame.tsx';
import { TwoStep } from '../workspace/TwoStep.tsx';

/** For whoever runs this server: how it is doing, and what each workspace may use. What people write is out of reach here. */
export default function Operator({ me }: { me: Me }) {
  useTitle('Server');
  const api = apiAs(me.user.id);
  const client = useQueryClient();
  const state = useQuery({ queryKey: ['operator'], queryFn: ({ signal }) => api.get<OperatorState>('/operator', { signal }), staleTime: 0 });
  const refresh = () => client.invalidateQueries({ queryKey: ['operator'] });
  return (
    <div className="operator">
      <header className="page-head"><h1>Server</h1><Link className="btn" to={OPEN_PATH}>Back to ThreadBuz</Link></header>
      <main className="page-body">
        {state.isPending ? <Splash /> : state.isError ? <FormError>{messageOf(state.error)}</FormError> : !me.user.mfaEnabled ? <NeedsTwoStep me={me} /> : state.data.until ? <Open me={me} onLocked={refresh} /> : <Unlock me={me} onOpen={refresh} />}
      </main>
    </div>
  );
}

function NeedsTwoStep({ me }: { me: Me }) {
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: ({ signal }) => apiAs(me.user.id).get<SessionList>('/auth/sessions', { signal }) });
  return (
    <>
      <p className="notice">This page can close a workspace, so it needs a code from an authenticator app as well. Turn that on first.</p>
      {sessions.data ? <TwoStep me={me} password={sessions.data.hasPassword} /> : null}
    </>
  );
}

function Unlock({ me, onOpen }: { me: Me; onOpen: () => void }) {
  const form = useForm(UnlockInput, async (value) => {
    await apiAs(me.user.id).post('/operator/unlock', value);
    onOpen();
  });
  return (
    <section className="panel" aria-labelledby="unlock">
      <h2 id="unlock">Confirm it’s you</h2>
      <p className="sub">Enter the code your authenticator app shows. This page then stays open for half an hour.</p>
      <form onSubmit={form.onSubmit()} noValidate>
        <Field label="Code from the app" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={8} error={form.fields.code} autoFocus />
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" busy={form.busy}>Open</Button>
      </form>
    </section>
  );
}

function Open({ me, onLocked }: { me: Me; onLocked: () => void }) {
  const api = apiAs(me.user.id);
  const overview = useQuery({ queryKey: ['operator', 'overview'], queryFn: ({ signal }) => api.get<OperatorOverview>('/operator/overview', { signal }), staleTime: 0 });
  const [retrying, setRetrying] = useState(false);
  const now = overview.data;
  if (overview.isError) return isCode(overview.error, 'mfa_required') ? <><p className="notice">The half hour is over.</p><Button variant="primary" onClick={onLocked}>Enter a new code</Button></> : <FormError>{messageOf(overview.error)}</FormError>;
  if (!now) return <Splash />;
  const old = !now.backupAt || Date.parse(now.backupAt) < overview.dataUpdatedAt - 26 * 3_600_000;
  const facts: [string, string, string?][] = [
    ['Workspaces', String(now.workspaces), `${now.activeWorkspaces} active this week`],
    ['People', String(now.people)],
    ['Messages', now.messages.toLocaleString(), `${now.messagesThisWeek.toLocaleString()} this week`],
    ['Pictures', amount(now.storageBytes), `Database ${amount(now.databaseBytes)}`],
    ['Emails today', `${now.health.mail_signin + now.health.mail_other} of ${now.mailLimit}`, `${now.health.mail_signin} for signing in`],
    ['Last backup', now.backupAt ? when(now.backupAt) : 'Unknown', now.backupAt ? undefined : 'None was made on this machine'],
  ];
  const { measures } = now;
  return (
    <>
      {old ? <p className="notice warn">{now.backupAt ? 'The last backup is more than a day old.' : 'This server doesn’t know of a backup. If one is made on another machine, check it there.'}</p> : null}
      {now.refusedPayments ? <p className="notice warn">{now.refusedPayments} payment {now.refusedPayments === 1 ? 'message' : 'messages'} this week belonged to no workspace or named an unknown price. Compare them with your payment provider.</p> : null}
      <dl className="numbers wide">{facts.map(([label, value, more]) => <div key={label}><dt>{label}</dt><dd>{value}</dd>{more ? <dd className="sub">{more}</dd> : null}</div>)}</dl>
      <section className="panel wide" aria-labelledby="work">
        <h2 id="work">Work in the background</h2>
        <p className="sub">{now.health.queued} waiting{now.health.overdue_seconds > 60 ? `, the oldest for ${Math.round(now.health.overdue_seconds / 60)} minutes` : ''}. {now.health.failed_today} failed today. {now.health.deletions_waiting} {now.health.deletions_waiting === 1 ? 'workspace waits' : 'workspaces wait'} to be deleted.</p>
        {now.failures.length ? <><ul className="log">{now.failures.map((item) => <li key={`${item.kind}${item.reason}`}><span>{item.kind}: {item.reason ?? 'unknown'}</span><b>{item.count}</b></li>)}</ul><Button onClick={() => setRetrying(true)}>Try again</Button></> : null}
      </section>
      <Workspaces me={me} />
      <section className="panel wide" aria-labelledby="how">
        <h2 id="how">How client reviews go</h2>
        <p className="sub">{measures.workspaces ? `From ${measures.workspaces} ${measures.workspaces === 1 ? 'workspace whose owner shares' : 'workspaces whose owners share'} these numbers: ${measures.sent} sent, ${measures.decided} answered, ${measures.unanswered} ran out. The usual time to an answer is ${span(measures.medianHours)}, and a new workspace has its first one after ${span(measures.medianFirstDecisionHours)}. ${measures.returning} came back in a second week.` : 'No owner shares these numbers yet. They can turn it on under Usage and data.'}</p>
      </section>
      <History me={me} />
      {retrying ? <Act me={me} title="Try failed work again" lead="Emails with a code or a link aren’t repeated, because those are gone. People ask for a new one." body={{ action: 'jobs.retry' }} button="Try again" onClose={() => setRetrying(false)} /> : null}
    </>
  );
}

type Chosen = { row: OperatorWorkspace; action: 'plan.grant' | 'workspace.suspend' | 'workspace.reopen' | 'workspace.close' };
const STATUS = { active: 'Open', read_only: 'Read-only', suspended: 'Closed for now', deleting: 'Being deleted' } as const;
function Workspaces({ me }: { me: Me }) {
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim());
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['operator', 'workspaces', query],
    queryFn: ({ pageParam, signal }) => apiAs(me.user.id).get<OperatorWorkspaces>(`/operator/workspaces?${new URLSearchParams({ q: query, ...(pageParam ? { after: pageParam } : {}) }).toString()}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    placeholderData: (before) => before,
  });
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const close = () => setChosen(null);
  const over = (row: OperatorWorkspace) => row.endedAt !== null && Date.parse(row.endedAt) < list.dataUpdatedAt - 30 * 86_400_000;
  return (
    <section className="panel wide" aria-labelledby="workspaces">
      <h2 id="workspaces">Workspaces</h2>
      <Field label="Find by name" name="q" type="search" value={text} onChange={(event) => setText(event.target.value)} />
      {list.isError ? <FormError>{messageOf(list.error)}</FormError> : null}
      <ul className="cards">
        {rows.map((row) => (
          <li key={row.id}>
            <div className="panel-head"><h3>{row.name}</h3><span className={`tag ${row.status === 'active' ? 'ok' : 'warn'}`}>{STATUS[row.status]}</span></div>
            <p className="sub">
              {TIER[row.tier as keyof typeof TIER]}{row.endedAt ? `, ended ${shortDate(row.endedAt)}` : row.state === 'past_due' ? ', payment missing' : row.periodEnd ? ` until ${shortDate(row.periodEnd)}` : ''}. {row.seats} of {row.seatLimit} people, {row.messages === 1 ? '1 message' : `${row.messages.toLocaleString()} messages`}, {amount(row.storageBytes)}. {row.lastActive ? `Last message ${when(row.lastActive)}.` : 'No message yet.'}
              {row.purgeAfter ? ` Deleted for good on ${shortDate(row.purgeAfter)}.` : ''}
            </p>
            {row.wanted ? <p className="notice">The owner asks for {TIER[row.wanted as keyof typeof TIER]}.</p> : null}
            <div className="button-row">
              <Button onClick={() => setChosen({ row, action: 'plan.grant' })}>Set plan</Button>
              {row.status === 'suspended' || row.status === 'deleting' ? <Button onClick={() => setChosen({ row, action: 'workspace.reopen' })}>Open again</Button> : <Button variant="quiet" onClick={() => setChosen({ row, action: 'workspace.suspend' })}>Close for now</Button>}
              {over(row) && row.status !== 'deleting' ? <Button variant="danger" onClick={() => setChosen({ row, action: 'workspace.close' })}>Delete</Button> : null}
            </div>
          </li>
        ))}
      </ul>
      {list.isSuccess && !rows.length ? <p>No workspace has this name.</p> : null}
      {list.hasNextPage ? <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show more</Button> : null}
      {chosen?.action === 'plan.grant' ? <Grant me={me} row={chosen.row} onClose={close} /> : null}
      {chosen?.action === 'workspace.suspend' ? <Act me={me} title={`Close ${chosen.row.name} for now?`} lead="Nobody can open it, and clients’ links stop working. Nothing is deleted." body={{ action: 'workspace.suspend', workspaceId: chosen.row.id }} button="Close it" danger onClose={close} /> : null}
      {chosen?.action === 'workspace.reopen' ? <Act me={me} title={`Open ${chosen.row.name} again?`} lead="Everything is back as it was." body={{ action: 'workspace.reopen', workspaceId: chosen.row.id }} button="Open it" onClose={close} /> : null}
      {chosen?.action === 'workspace.close' ? <Act me={me} title={`Delete ${chosen.row.name}?`} lead="Its plan ended more than 30 days ago. It closes now, and everything in it is deleted for good in a week. Until then you can open it again." body={{ action: 'workspace.close', workspaceId: chosen.row.id }} button="Delete it" danger onClose={close} /> : null}
    </section>
  );
}

const Why = ({ error }: { error: string | undefined }) => <Field label="Why" name="reason" required maxLength={500} autoComplete="off" hint="Kept with the action, where the workspace’s owner can’t read it." error={error} />;
function useAct(me: Me, onClose: () => void) {
  const client = useQueryClient();
  const toast = useToast();
  return useForm(OperatorAction, async (value) => {
    await apiAs(me.user.id).post('/operator/actions', value);
    onClose();
    toast('Done');
    await client.invalidateQueries({ queryKey: ['operator'] });
  });
}
function Act({ me, title, lead, body, button, danger, onClose }: { me: Me; title: string; lead: string; body: Record<string, unknown>; button: string; danger?: boolean; onClose: () => void }) {
  const form = useAct(me, onClose);
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={form.onSubmit(body)} noValidate>
        <p>{lead}</p>
        <Why error={form.fields.reason} />
        <FormError>{form.error}</FormError>
        <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={form.busy}>{button}</Button>
      </form>
    </Dialog>
  );
}
function Grant({ me, row, onClose }: { me: Me; row: OperatorWorkspace; onClose: () => void }) {
  const form = useAct(me, onClose);
  return (
    <Dialog title={`Plan of ${row.name}`} onClose={onClose}>
      <form
        onSubmit={(event) => {
          const day = new FormData(event.currentTarget).get('day');
          form.onSubmit({ action: 'plan.grant', workspaceId: row.id, until: typeof day === 'string' && day ? new Date(`${day}T23:59:59Z`).toISOString() : null })(event);
        }}
        noValidate
      >
        <div className="field">
          <label htmlFor="tier">Plan</label>
          <select id="tier" name="tier" className="select" defaultValue={row.wanted ?? row.tier}>{Object.entries(TIER).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        </div>
        <Field label="Until" name="day" type="date" hint="On the next day the workspace becomes read-only. Leave it empty for a plan without an end." error={form.fields.until} />
        <Why error={form.fields.reason} />
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" busy={form.busy}>Set plan</Button>
      </form>
    </Dialog>
  );
}

const DID: Record<string, string> = { 'plan.grant': 'Set the plan', 'workspace.suspend': 'Closed for now', 'workspace.reopen': 'Opened again', 'workspace.close': 'Deleted', 'jobs.retry': 'Tried failed work again', 'workspace.kept': 'Brought back', 'user.two_step_reset': 'Turned off somebody’s two-step sign-in' };
function History({ me }: { me: Me }) {
  const history = useQuery({ queryKey: ['operator', 'history'], queryFn: ({ signal }) => apiAs(me.user.id).get<OperatorHistory>('/operator/history', { signal }), staleTime: 0 });
  return (
    <section className="panel wide" aria-labelledby="done">
      <h2 id="done">What was done here</h2>
      {history.data && !history.data.items.length ? <p className="sub">Nothing yet.</p> : null}
      <ul className="log">{history.data?.items.map((item) => <li key={item.id}><span><b>{DID[item.action] ?? item.action}</b>{item.workspace ? `, ${item.workspace}` : ''}{item.reason ? `: ${item.reason}` : ''}</span><time dateTime={item.at} title={fullDate(item.at)}>{when(item.at)}</time></li>)}</ul>
    </section>
  );
}
