import { DeleteWorkspaceInput, ExportInput, type AuditEntry, type AuditPage, type DeleteWorkspaceResult, type ExportResult, type SessionList, type Usage } from '@threadbuz/contracts';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { apiAs, messageOf } from '../../data/api.ts';
import { refreshMe } from '../../data/session.ts';
import { useForm } from '../../lib/form.ts';
import { fullDate, shortDate, when } from '../../lib/time.ts';
import { useWorkspaceView } from '../../lib/view.ts';
import { Button } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Field, FormError, PasswordField } from '../../ui/Field.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { useShell } from './context.ts';
import { ImportSlack } from './Import.tsx';
import { PlanSettings, ReviewMeasures } from './Plan.tsx';
import { amount, TIER } from '../../lib/plan.ts';


function Meter({ label, used, limit, show = String, full }: { label: string; used: number; limit: number; show?: (n: number) => string; full: string }) {
  const share = limit ? used / limit : 1;
  return (
    <div className="meter">
      <div className="meter-top"><span id={`meter-${label}`}>{label}</span><b>{show(used)} <span className="sub">of {show(limit)}</span></b></div>
      <progress max={1} value={Math.min(1, share)} aria-labelledby={`meter-${label}`} data-level={share >= 1 ? 'full' : share >= 0.8 ? 'near' : undefined} />
      {share >= 0.8 ? <p className="hint">{share >= 1 ? full : 'Nearly used up.'}</p> : null}
    </div>
  );
}

function Used() {
  const { store } = useShell();
  const usage = useQuery({ queryKey: ['usage', store.id], queryFn: ({ signal }) => store.api.get<Usage>('/usage', { signal }), staleTime: 0 });
  const now = usage.data;
  return (
    <section className="panel" aria-labelledby="usage" aria-busy={usage.isPending}>
      <div className="panel-head"><h2 id="usage">What you use</h2>{now ? <span className="tag">{TIER[now.tier]}</span> : null}</div>
      {usage.isError ? <FormError>{messageOf(usage.error)}</FormError> : null}
      {now ? (
        <>
          <Meter label="People" {...now.seats} full="Remove somebody before the next person joins." />
          <Meter label="Active clients" {...now.projects} full="Archive a client before you add another. Nothing is lost." />
          <Meter label="Client reviews this month" {...now.reviews} full="No further version can be sent before the next month." />
          <Meter label="Pictures" {...now.storage} show={amount} full="No further picture can be added. Messages still work, and everything stays where it is." />
          <p className="sub">{now.messages === 1 ? '1 message' : `${now.messages.toLocaleString()} messages`}. ThreadBuz keeps every one, on every plan.</p>
        </>
      ) : null}
    </section>
  );
}

const ACTION: Record<string, string> = {
  'workspace.updated': 'changed the workspace’s settings', 'workspace.exported': 'exported their conversations', 'workspace.kept': 'brought the workspace back', 'workspace.deletion_requested': 'deleted the workspace',
  'member.joined': 'joined', 'member.left': 'left', 'member.changed': 'changed what somebody may do', 'member.removed': 'removed somebody',
  'plan.requested': 'asked for another plan', 'plan.grant': 'set the plan', 'plan.active': 'renewed the plan', 'plan.past_due': 'didn’t receive a payment', 'plan.ending': 'canceled the plan', 'plan.canceled': 'ended the plan', 'plan.ended': 'ended the plan',
  'workspace.suspend': 'closed the workspace for now', 'workspace.reopen': 'opened the workspace again', 'workspace.close': 'closed the workspace',
  'app.installed': 'connected an app or a workflow', 'app.changed': 'changed an app or a workflow', 'app.removed': 'removed an app or a workflow', 'app.started': 'switched on an app', 'app.stopped': 'switched off an app', 'app.key_replaced': 'replaced a key of an app',
  'access.changed': 'changed who gets in', 'access.sign_on': 'connected the company’s sign-in', 'access.sign_on_removed': 'disconnected the company’s sign-in',
  'import.started': 'began to import conversations', 'import.undone': 'took back an import',
  'invite.created': 'invited somebody', 'invite.revoked': 'took back an invitation',
  'room.updated': 'changed a channel', 'room.archived': 'archived a channel', 'room.restored': 'brought back a channel',
  'project.renamed': 'renamed a client', 'project.archived': 'archived a client', 'project.restored': 'brought back a client',
  'client.opened': 'opened a page for a client', 'client.changed': 'changed the page of a client', 'client.closed': 'closed the page of a client', 'client.invited': 'gave a client’s mailbox access to a page', 'client.removed': 'took a mailbox off a client’s page', 'client.told': 'told a client about news on their page', 'client.answered': 'answered a question on their page', 'client.wrote': 'wrote on their page', 'client.uploaded': 'added a picture to their page', 'client.branded': 'changed how client pages look',
  'review.sent': 'sent work to a client', 'review.resent': 'sent a client’s link again', 'review.withdrawn': 'withdrew work from a client', 'review.code': 'asked for a code', 'review.decided': 'answered', 'review.expired': 'closed a review after its time ran out', 'review.closed': 'closed a review',
};
const WHO = { reviewer: 'A client', operator: 'ThreadBuz’s operator', system: 'ThreadBuz' } as const;

function History() {
  const { store } = useShell();
  const { members } = useWorkspaceView();
  const log = useInfiniteQuery({
    queryKey: ['audit', store.id],
    queryFn: ({ pageParam, signal }) => store.api.get<AuditPage>(`/audit${pageParam ? `?before=${pageParam}` : ''}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    staleTime: 0,
  });
  const nameOf = (id: string | null) => members.find((member) => member.userId === id)?.displayName;
  const line = (entry: AuditEntry) => {
    const about = entry.actorId === entry.resourceId ? undefined : nameOf(entry.resourceId);
    const what = ACTION[entry.action] ?? entry.action.replace('.', ' ');
    return <><b>{entry.actorKind === 'staff' ? (nameOf(entry.actorId) ?? 'Somebody who left') : WHO[entry.actorKind]}</b> {about ? what.replace('somebody', about) : what}</>;
  };
  const entries = log.data?.pages.flatMap((page) => page.entries) ?? [];
  return (
    <section className="panel wide" aria-labelledby="history">
      <h2 id="history">What was done</h2>
      <p className="sub">Changes to people, channels and client reviews in the last year. What anybody wrote isn’t part of it.</p>
      {log.isError ? <FormError>{messageOf(log.error)}</FormError> : null}
      {log.isSuccess && !entries.length ? <p>Nothing yet.</p> : null}
      <ul className="log">
        {entries.map((entry) => <li key={entry.id}><span>{line(entry)}</span><time dateTime={entry.at} title={fullDate(entry.at)}>{when(entry.at)}</time></li>)}
      </ul>
      {log.hasNextPage ? <Button busy={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>Show earlier</Button> : null}
    </section>
  );
}

/** Either the password, or for an account without one a recent sign-in. */
function useProof() {
  const { me } = useShell();
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: ({ signal }) => apiAs(me.user.id).get<SessionList>('/auth/sessions', { signal }) });
  return sessions.data?.hasPassword ?? true;
}
const Proof = ({ has, error }: { has: boolean; error: string | undefined }) =>
  has ? <PasswordField label="Your password" name="password" autoComplete="current-password" required error={error} />
    : <p className="hint">You sign in with Google. If you signed in more than 15 minutes ago, sign out and in again first.</p>;

function Export() {
  const { store } = useShell();
  const toast = useToast();
  const has = useProof();
  const [round, setRound] = useState(0);
  const form = useForm(ExportInput, async ({ pictures, ...value }) => {
    const { id } = await store.api.post<ExportResult>('/exports', { ...value, pictures });
    const link = Object.assign(document.createElement('a'), { href: `/api/v1/workspaces/${store.id}/exports/${id}`, download: '' });
    link.click();
    setRound((n) => n + 1);
    toast('Your download has started. Your browser shows when it’s complete.');
  });
  return (
    <section className="panel" aria-labelledby="export">
      <h2 id="export">Take your data with you</h2>
      <p className="sub">A ZIP file with everyone in the workspace, the conversations you can read, client reviews with every decision, and the pictures. Private channels and direct messages you’re not part of stay out of it.</p>
      <form key={round} onSubmit={(event) => form.onSubmit({ pictures: new FormData(event.currentTarget).has('pictures') })(event)} noValidate>
        <label className="check"><input type="checkbox" name="pictures" defaultChecked /> Include the pictures</label>
        <Proof has={has} error={form.fields.password} />
        <FormError>{form.error}</FormError>
        <Button type="submit" variant="primary" busy={form.busy}>Download</Button>
      </form>
    </section>
  );
}

function Remove() {
  const { store } = useShell();
  const { workspace } = useWorkspaceView();
  const has = useProof();
  const [open, setOpen] = useState(false);
  const toast = useToast();
  // The server tells every open page, this one included, so the workspace closes by itself.
  const form = useForm(DeleteWorkspaceInput, async (value) => {
    const { purgeAfter } = await store.api.post<DeleteWorkspaceResult>('/deletion', value);
    toast(`${workspace.name} is closed. Everything in it is deleted for good on ${shortDate(purgeAfter)}.`);
    await refreshMe();
  });
  return (
    <section className="panel" aria-labelledby="remove">
      <h2 id="remove">Delete this workspace</h2>
      <p className="sub">Nobody can open it from that moment on, and clients’ links stop working. A week later everything in it is deleted for good. Until then, whoever runs this server can bring it back.</p>
      <Button variant="danger" onClick={() => setOpen(true)}>Delete workspace</Button>
      {open ? (
        <Dialog title={`Delete ${workspace.name}?`} onClose={() => setOpen(false)}>
          <form onSubmit={form.onSubmit()} noValidate>
            <p>This ends access for everyone in the workspace. Download your data first if you may need it.</p>
            <Field label={`Type “${workspace.name}” to confirm`} name="name" autoComplete="off" required error={form.fields.name} autoFocus />
            <Proof has={has} error={form.fields.password} />
            <FormError>{form.error}</FormError>
            <Button type="submit" variant="danger" busy={form.busy}>Delete for everyone</Button>
          </form>
        </Dialog>
      ) : null}
    </section>
  );
}

export function DataSettings() {
  const { me } = useWorkspaceView();
  return <><PlanSettings /><Used /><ReviewMeasures /><Export />{me.role === 'owner' ? <ImportSlack /> : null}<History />{me.role === 'owner' ? <Remove /> : null}</>;
}
