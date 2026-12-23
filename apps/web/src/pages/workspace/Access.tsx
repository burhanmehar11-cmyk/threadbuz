import { SignOnInput, type AccessRules, type AuditReport, type Me, type SignOnStart } from '@threadbuz/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { OPEN_PATH } from '@threadbuz/contracts';
import { apiAs, messageOf } from '../../data/api.ts';
import type { WorkspaceStore } from '../../data/workspace.ts';
import { useForm } from '../../lib/form.ts';
import { useWorkspaceView } from '../../lib/view.ts';
import { Button } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Field, FormError, PasswordField } from '../../ui/Field.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { Frame } from '../account/Frame.tsx';
import { useShell } from './context.ts';
import { TwoStep } from './TwoStep.tsx';

/** Off to the company. The browser comes back to this workspace. */
const useCompany = (userId: string, workspaceId: string) =>
  useMutation({ mutationFn: async () => { location.assign((await apiAs(userId).post<SignOnStart>('/company-sign-in', { workspaceId })).url); return new Promise<never>(() => undefined); } });

const PROBLEM: Record<string, string> = {
  cancelled: 'The sign-in was cancelled.',
  other_person: 'Your company knows you by another email address than ThreadBuz. Sign in there with the address of your ThreadBuz account.',
  not_member: 'You aren’t a member of this workspace. Ask one of its owners for an invitation.',
  full: 'This workspace has no free seat. Ask one of its owners.',
  failed: 'Your company’s sign-in gave an answer that ThreadBuz can’t accept. Try again, or ask a workspace owner.',
};

/** Instead of the workspace, for somebody who first has to do what it asks of everybody. */
export function Door({ me, workspaceId, store, why }: { me: Me; workspaceId: string; store: WorkspaceStore; why: 'sso_required' | 'two_step_required' }) {
  const [query] = useSearchParams();
  const company = useCompany(me.user.id, workspaceId);
  const problem = PROBLEM[query.get('company') ?? ''];
  const elsewhere = <Link to={OPEN_PATH}>Go to another workspace</Link>;
  if (why === 'two_step_required') {
    return (
      <Frame title="One more step to get in" lead="This workspace asks everybody for two-step sign-in. It takes about two minutes, and you need your phone." footer={elsewhere}>
        {me.user.mfaEnabled ? <Button variant="primary" className="wide" onClick={() => void store.refresh()}>Open the workspace</Button> : <TwoStep me={me} />}
      </Frame>
    );
  }
  return (
    <Frame title="Sign in with your company" lead="This workspace asks its members to sign in with their company as well. You come right back." footer={elsewhere}>
      {problem ? <FormError>{problem}</FormError> : null}
      {company.isError ? <FormError>{messageOf(company.error)}</FormError> : null}
      <Button variant="primary" className="wide" busy={company.isPending} onClick={() => company.mutate()}>Continue with your company</Button>
    </Frame>
  );
}

const useRules = () => {
  const { store } = useShell();
  return useQuery({ queryKey: ['access', store.id], queryFn: ({ signal }) => store.api.get<AccessRules>('/access', { signal }), staleTime: 0 });
};
/** One switch that saves itself. */
function Switch({ on, disabled, title, about, save }: { on: boolean; disabled?: boolean; title: string; about: string; save: (on: boolean) => Promise<unknown> }) {
  const { store } = useShell();
  const client = useQueryClient();
  const change = useMutation({ mutationFn: save, onSettled: () => client.invalidateQueries({ queryKey: ['access', store.id] }) });
  return (
    <>
      <label className="check"><input type="checkbox" checked={change.isPending ? change.variables : on} disabled={disabled || change.isPending} onChange={(event) => change.mutate(event.target.checked)} /><span>{title}<br /><small>{about}</small></span></label>
      {change.isError ? <FormError>{messageOf(change.error)}</FormError> : null}
    </>
  );
}

export function AccessSettings() {
  const { store } = useShell();
  const { me } = useWorkspaceView();
  const rules = useRules();
  if (rules.isError) return <FormError>{messageOf(rules.error)}</FormError>;
  if (!rules.data) return <p role="status">Loading…</p>;
  const { requireTwoStep, exportsByOwners, signOn, redirect } = rules.data;
  const owner = me.role === 'owner';
  return (
    <>
      <section className="panel" aria-labelledby="rules">
        <h2 id="rules">Rules for everybody</h2>
        {owner ? null : <p className="hint">Only owners change these.</p>}
        <Switch on={requireTwoStep} disabled={!owner} title="Everybody needs two-step sign-in" about="Whoever hasn’t switched it on gets in once they have. Accounts that only continue with Google are protected there." save={(on) => store.api.patch('/access', { requireTwoStep: on })} />
        <Switch on={exportsByOwners} disabled={!owner} title="Only owners export conversations" about="Otherwise admins can as well." save={(on) => store.api.patch('/access', { exportsByOwners: on })} />
      </section>
      {owner ? <SignOn signOn={signOn} redirect={redirect} /> : null}
      <Report />
    </>
  );
}

function SignOn({ signOn, redirect }: Pick<AccessRules, 'signOn' | 'redirect'>) {
  const { store, me } = useShell();
  const toast = useToast();
  const client = useQueryClient();
  const [open, setOpen] = useState<'connect' | 'remove' | null>(null);
  const company = useCompany(me.user.id, store.id);
  const [query] = useSearchParams();
  const problem = PROBLEM[query.get('company') ?? ''];
  const change = (value: object) => store.api.patch('/access/sign-on', value);
  const remove = useMutation({ mutationFn: () => store.api.del('/access/sign-on'), onSuccess: async () => { await client.invalidateQueries({ queryKey: ['access', store.id] }); setOpen(null); toast('Company sign-in is off.'); } });
  return (
    <section className="panel" aria-labelledby="company">
      <div className="panel-head"><h2 id="company">Company sign-in</h2><span className={`tag ${signOn?.required ? 'ok' : ''}`}>{!signOn ? 'Off' : signOn.required ? 'Required' : 'Being set up'}</span></div>
      {!signOn ? (
        <>
          <p className="sub">Members also sign in with your company’s own service, such as Google Workspace, Microsoft Entra ID or Okta. Whoever leaves the company there no longer gets in here.</p>
          <div className="button-row"><Button variant="primary" onClick={() => setOpen('connect')}>Set up</Button></div>
        </>
      ) : (
        <>
          <p className="sub">Connected with <b>{new URL(signOn.issuer).hostname}</b>. Owners and guests always get in without it, so nobody is locked out when the service fails.</p>
          {problem ? <FormError>{problem}</FormError> : null}
          {company.isError ? <FormError>{messageOf(company.error)}</FormError> : null}
          {signOn.passed ? <p className="notice" role="status">You came through. It works.</p> : <div className="button-row"><Button variant="primary" busy={company.isPending} onClick={() => company.mutate()}>Try it yourself first</Button></div>}
          <Switch on={signOn.required} disabled={!signOn.required && !signOn.passed} title="Members have to use it" about={`Their sign-in counts for ${signOn.hours} hours. Then they do it again.`} save={(required) => change({ required })} />
          <Switch on={signOn.provision} title="Colleagues join by themselves" about="Whoever has a ThreadBuz account with an address of the same company as yours becomes a member, as long as there is a free seat. People you removed stay out." save={(provision) => change({ provision })} />
          {signOn.provision ? <p className="hint">This counts for addresses that end in <b>@{signOn.domain}</b>. Give them this address: <code className="long">{`${location.origin}/w/${store.id}?company=start`}</code></p> : null}
          <div className="button-row"><Button onClick={() => setOpen('connect')}>Change the connection</Button><Button variant="quiet" onClick={() => setOpen('remove')}>Turn off</Button></div>
        </>
      )}
      {open === 'connect' ? <Connect redirect={redirect} known={signOn} onClose={() => setOpen(null)} /> : null}
      {open === 'remove' ? (
        <Dialog title="Turn off company sign-in?" onClose={() => setOpen(null)}>
          <p>Members get in with their ThreadBuz account alone. To switch it on again, you’ll need the client secret.</p>
          {remove.isError ? <FormError>{messageOf(remove.error)}</FormError> : null}
          <div className="modal-actions"><Button onClick={() => setOpen(null)}>Cancel</Button><Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>Turn it off</Button></div>
        </Dialog>
      ) : null}
    </section>
  );
}

function Connect({ redirect, known, onClose }: { redirect: string; known: AccessRules['signOn']; onClose: () => void }) {
  const { store } = useShell();
  const client = useQueryClient();
  const form = useForm(SignOnInput, async (value) => {
    await store.api.put('/access/sign-on', value);
    await client.invalidateQueries({ queryKey: ['access', store.id] });
    onClose();
  });
  return (
    <Dialog title="Connect your company’s sign-in" onClose={onClose}>
      <form onSubmit={form.onSubmit()} noValidate>
        <p>Add ThreadBuz as an application (OpenID Connect, web) in your company’s service. It asks for this redirect address:</p>
        <p><code className="long">{redirect}</code></p>
        <Field label="Issuer" name="issuer" type="url" placeholder="https://login.example.com" defaultValue={known?.issuer} hint="Google: https://accounts.google.com. Others show it beside the application." error={form.fields.issuer} data-autofocus />
        <Field label="Client ID" name="clientId" defaultValue={known?.clientId} error={form.fields.clientId} />
        <PasswordField label="Client secret" name="secret" autoComplete="off" error={form.fields.secret} />
        {known?.required ? <p className="hint">A new connection isn’t required of anybody until you have tried it.</p> : null}
        <FormError>{form.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={form.busy}>Connect</Button></div>
      </form>
    </Dialog>
  );
}

/** A cell that a spreadsheet would run as a formula is shown as text. */
export const cell = (text: string): string => `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
const day = (before = 0) => new Date(Date.now() - before * 86_400_000).toISOString().slice(0, 10);

function Report() {
  const { store } = useShell();
  const toast = useToast();
  const [from, setFrom] = useState(day(30));
  const [to, setTo] = useState(day());
  const get = useMutation({
    mutationFn: async () => {
      const { rows, complete } = await store.api.get<AuditReport>(`/audit/report?from=${from}&to=${to}`);
      const table = [['Time (UTC)', 'Who', 'What', 'About', 'Person'], ...rows.map((row) => [row.at, row.who, row.action, row.what, row.whom])];
      const url = URL.createObjectURL(new Blob([`\uFEFF${table.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`], { type: 'text/csv' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: `threadbuz-record-${from}-${to}.csv` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast(complete ? `${rows.length} ${rows.length === 1 ? 'line' : 'lines'} saved.` : 'These are the first 20,000 lines. Choose a shorter time for the rest.');
    },
  });
  return (
    <section className="panel" aria-labelledby="record">
      <h2 id="record">Record for an audit</h2>
      <p className="sub">Who changed people, channels, rules and client reviews, as a table. It holds no messages and goes back one year.</p>
      <div className="quiet-hours">
        <label>From <input className="input" type="date" value={from} max={to} onChange={(event) => event.target.value && setFrom(event.target.value)} /></label>
        <label>to <input className="input" type="date" value={to} min={from} onChange={(event) => event.target.value && setTo(event.target.value)} /></label>
      </div>
      {get.isError ? <FormError>{messageOf(get.error)}</FormError> : null}
      <div className="button-row"><Button busy={get.isPending} onClick={() => get.mutate()}>Save the table</Button></div>
    </section>
  );
}
