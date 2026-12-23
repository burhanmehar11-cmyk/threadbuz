import { AppInput, WorkflowInput, type App, type AppDelivery, type AppKeys, type Room, type WorkflowStep } from '@threadbuz/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { messageOf } from '../../data/api.ts';
import { appsQuery, deliveriesQuery, roomAppsQuery } from '../../data/apps.ts';
import { useForm } from '../../lib/form.ts';
import { fullDate } from '../../lib/time.ts';
import { useWorkspaceView } from '../../lib/view.ts';
import { Button, IconButton } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Field, FormError } from '../../ui/Field.tsx';
import { X } from '../../ui/Icon.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { useShell } from './context.ts';

const MAY = {
  write: ['Write messages', 'It posts under its own name.'],
  read: ['Read new messages', 'Everything people write in the chosen channels from now on is sent to its address.'],
  command: ['Answer a command', 'It gets the words that people type after its command, and their name.'],
} as const;
const EVENT = { message: 'New message', command: 'Command', test: 'Test', run: 'Workflow' } as const;
const STATE = { waiting: 'Waiting', done: 'Arrived', failed: 'Didn’t arrive', skipped: 'Not sent' } as const;
const PROBLEM: Record<string, string> = {
  timeout: 'no answer in time', refused: 'the app refused it', redirect: 'the address leads somewhere else', address_refused: 'the address isn’t public', answer_too_long: 'the answer was too long',
  closed: 'the app, the channel or the message was gone', enotfound: 'the address doesn’t exist', econnrefused: 'nothing answers at this address',
};

export function AppSettings() {
  const { store } = useShell();
  const { apps } = useQuery(appsQuery(store)).data ?? { apps: null };
  const [dialog, setDialog] = useState<{ kind: 'app' | 'workflow'; app: App | null } | { kind: 'keys'; keys: AppKeys } | { kind: 'look'; id: string } | null>(null);
  const close = () => setDialog(null);
  const keep = (keys: AppKeys) => setDialog(keys.token || keys.secret ? { kind: 'keys', keys } : null);
  const looking = dialog?.kind === 'look' ? apps?.find((app) => app.id === dialog.id) : undefined;
  const list = (kind: App['kind'], empty: string) => {
    const mine = apps?.filter((app) => app.kind === kind);
    if (!mine?.length) return <p className="sub">{mine ? empty : 'Loading…'}</p>;
    return (
      <ul className="app-list">
        {mine.map((app) => (
          <li key={app.id}>
            <button type="button" className="app-row" onClick={() => setDialog({ kind: 'look', id: app.id })}>
              <span className="grow"><b>{app.name}</b><small className="sub"><Where app={app} /></small></span>
              {app.state === 'off' ? <span className="tag warn">Off</span> : <span className="tag ok">On</span>}
            </button>
          </li>
        ))}
      </ul>
    );
  };
  return (
    <>
      <section className="panel" aria-labelledby="apps">
        <div className="panel-head"><h2 id="apps">Apps</h2><Button onClick={() => setDialog({ kind: 'app', app: null })}>Connect an app</Button></div>
        <p className="sub">Let your own programs write messages, hear about new ones or answer a command. Each app works only in the channels you choose.</p>
        {list('app', 'No app is connected.')}
      </section>
      <section className="panel" aria-labelledby="workflows">
        <div className="panel-head"><h2 id="workflows">Workflows</h2><Button onClick={() => setDialog({ kind: 'workflow', app: null })}>New workflow</Button></div>
        <p className="sub">Small routines without a program: welcome somebody new, or make a task when a word comes up.</p>
        {list('workflow', 'There is no workflow yet.')}
      </section>
      {dialog?.kind === 'app' ? <AppDialog app={dialog.app} onClose={close} onDone={keep} /> : null}
      {dialog?.kind === 'workflow' ? <WorkflowDialog flow={dialog.app} onClose={close} /> : null}
      {dialog?.kind === 'keys' ? <Keys keys={dialog.keys} onClose={close} /> : null}
      {looking ? <Look app={looking} onClose={close} onEdit={() => setDialog({ kind: looking.kind, app: looking })} onKeys={keep} /> : null}
    </>
  );
}

function Where({ app }: { app: App }) {
  const { rooms } = useWorkspaceView();
  const known = app.roomIds.flatMap((id) => rooms.find((room) => room.id === id && room.name)?.name ?? []);
  const hidden = app.roomIds.length - known.length;
  // A channel that this manager isn't in keeps its name to itself.
  return <>{[...known.map((name) => `#${name}`), ...(hidden ? [`${hidden} private`] : [])].join(', ') || 'In no channel'}</>;
}

function Rooms({ chosen, onChange, error }: { chosen: ReadonlySet<string>; onChange: (next: ReadonlySet<string>) => void; error: string | undefined }) {
  const { rooms } = useWorkspaceView();
  return (
    <fieldset className="field">
      <legend className="label">In these channels</legend>
      <div className="choose-rooms">
        {rooms.filter((room) => room.kind !== 'dm' && !room.archivedAt).map((room) => (
          <label key={room.id} className="check">
            <input type="checkbox" checked={chosen.has(room.id)} onChange={(event) => { const next = new Set(chosen); if (event.target.checked) next.add(room.id); else next.delete(room.id); onChange(next); }} />
            <span>#{room.name}{room.kind === 'private' ? <small> private</small> : null}</span>
          </label>
        ))}
      </div>
      <p className={error ? 'error' : 'hint'}>{error ?? 'It never gets into direct messages.'}</p>
    </fieldset>
  );
}

function AppDialog({ app, onClose, onDone }: { app: App | null; onClose: () => void; onDone: (keys: AppKeys) => void }) {
  const { store } = useShell();
  const client = useQueryClient();
  const [value, setValue] = useState({ name: app?.name ?? '', url: app?.url ?? '', command: app?.command ?? '', hint: app?.hint ?? '' });
  const [scopes, setScopes] = useState<ReadonlySet<App['scopes'][number]>>(new Set(app?.scopes ?? ['write']));
  const [rooms, setRooms] = useState<ReadonlySet<string>>(new Set(app?.roomIds));
  const form = useForm(AppInput, async (input) => {
    const keys = await (app ? store.api.put<AppKeys>(`/apps/${app.id}`, input) : store.api.post<AppKeys>('/apps', input));
    await Promise.all(['apps', 'room-apps'].map((key) => client.invalidateQueries({ queryKey: [key, store.id] })));
    onDone(keys);
  });
  const set = (name: keyof typeof value) => ({ name, value: value[name], error: form.fields[name], onChange: (event: { target: { value: string } }) => { setValue({ ...value, [name]: event.target.value }); form.change(name); } });
  const hears = scopes.has('read') || scopes.has('command');
  return (
    <Dialog title={app ? `Change ${app.name}` : 'Connect an app'} onClose={onClose}>
      <form noValidate onSubmit={(event) => {
        event.preventDefault();
        form.run({ name: value.name, scopes: [...scopes], roomIds: [...rooms], url: hears ? value.url || null : null, command: scopes.has('command') ? value.command || null : null, hint: value.hint }, event.currentTarget);
      }}>
        <Field label="Name" maxLength={60} placeholder="Build robot" hint="It stands beside everything the app writes." data-autofocus {...set('name')} />
        <fieldset className="field">
          <legend className="label">What it may do</legend>
          {(Object.keys(MAY) as (keyof typeof MAY)[]).map((scope) => (
            <label key={scope} className="check">
              <input type="checkbox" checked={scopes.has(scope)} onChange={(event) => { const next = new Set(scopes); if (event.target.checked) next.add(scope); else next.delete(scope); setScopes(next); form.change('scopes'); }} />
              <span>{MAY[scope][0]}<br /><small>{MAY[scope][1]}</small></span>
            </label>
          ))}
          {form.fields.scopes ? <p className="error">{form.fields.scopes}</p> : null}
        </fieldset>
        {hears ? <Field label="Address of the app" type="url" placeholder="https://" maxLength={500} hint="ThreadBuz sends to this address, signed with a secret that you get next." {...set('url')} /> : null}
        {scopes.has('command') ? <><Field label="Command" placeholder="/deploy" maxLength={32} {...set('command')} /><Field label="What people write after it (optional)" placeholder="name of the project" maxLength={100} {...set('hint')} /></> : null}
        <Rooms chosen={rooms} onChange={(next) => { setRooms(next); form.change('roomIds'); }} error={form.fields.roomIds} />
        <FormError>{form.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={form.busy}>{app ? 'Save' : 'Allow and connect'}</Button></div>
      </form>
    </Dialog>
  );
}

function WorkflowDialog({ flow, onClose }: { flow: App | null; onClose: () => void }) {
  const { store } = useShell();
  const client = useQueryClient();
  const [name, setName] = useState(flow?.name ?? '');
  const [on, setOn] = useState<'joined' | 'message'>(flow?.trigger?.on ?? 'joined');
  const [contains, setContains] = useState(flow?.trigger?.on === 'message' ? flow.trigger.contains : '');
  const [steps, setSteps] = useState<WorkflowStep[]>(flow?.steps ?? [{ do: 'post', text: 'Welcome, {name}! ' }]);
  const [rooms, setRooms] = useState<ReadonlySet<string>>(new Set(flow?.roomIds));
  const form = useForm(WorkflowInput, async (input) => {
    await (flow ? store.api.put(`/workflows/${flow.id}`, input) : store.api.post('/workflows', input));
    await client.invalidateQueries({ queryKey: ['apps', store.id] });
    onClose();
  });
  const change = (index: number, step: Partial<WorkflowStep>) => { setSteps(steps.map((item, at) => (at === index ? { ...item, ...step } : item))); form.change('steps.text'); };
  return (
    <Dialog title={flow ? `Change ${flow.name}` : 'New workflow'} onClose={onClose}>
      <form noValidate onSubmit={(event) => { event.preventDefault(); form.run({ name, roomIds: [...rooms], trigger: on === 'joined' ? { on } : { on, contains }, steps }, event.currentTarget); }}>
        <Field label="Name" name="name" maxLength={60} placeholder="Welcome" value={name} error={form.fields.name} data-autofocus onChange={(event) => { setName(event.target.value); form.change('name'); }} />
        <fieldset className="field">
          <legend className="label">When</legend>
          <label className="check"><input type="radio" name="when" checked={on === 'joined'} onChange={() => setOn('joined')} /><span>somebody joins the channel</span></label>
          <label className="check"><input type="radio" name="when" checked={on === 'message'} onChange={() => setOn('message')} /><span>a new message contains certain words</span></label>
        </fieldset>
        {on === 'message' ? <Field label="These words" name="trigger.contains" maxLength={100} placeholder="urgent" value={contains} error={form.fields['trigger.contains']} hint="Capital letters don’t matter. Replies in threads don’t count." onChange={(event) => { setContains(event.target.value); form.change('trigger.contains'); }} /> : null}
        <fieldset className="field">
          <legend className="label">Then</legend>
          {steps.map((step, index) => (
            <div key={index} className="flow-step">
              <select className="select" aria-label={`Step ${index + 1}`} value={step.do} onChange={(event) => change(index, { do: event.target.value as WorkflowStep['do'] })}><option value="post">Write</option><option value="task">Make a task</option></select>
              <input className="input" aria-label={`Text of step ${index + 1}`} maxLength={500} value={step.text} onChange={(event) => change(index, { text: event.target.value })} />
              {steps.length > 1 ? <IconButton icon={X} size={15} label={`Remove step ${index + 1}`} onClick={() => setSteps(steps.filter((_, at) => at !== index))} /> : null}
            </div>
          ))}
          <p className={form.fields['steps.text'] ? 'error' : 'hint'}>{form.fields['steps.text'] ?? '{name} becomes the name of the person who joined or wrote.'}</p>
          {steps.length < 5 ? <Button variant="quiet" onClick={() => setSteps([...steps, { do: 'post', text: '' }])}>Add a step</Button> : null}
        </fieldset>
        <Rooms chosen={rooms} onChange={(next) => { setRooms(next); form.change('roomIds'); }} error={form.fields.roomIds} />
        <FormError>{form.error}</FormError>
        <div className="modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={form.busy}>Save</Button></div>
      </form>
    </Dialog>
  );
}

function Keys({ keys, onClose }: { keys: AppKeys; onClose: () => void }) {
  const [copied, setCopied] = useState('');
  const example = `curl ${location.origin}/api/v1/hooks/messages \\\n  -H "Authorization: Bearer $TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"text":"Hello"}'`;
  const line = (label: string, value: string, hint: string) => (
    <div className="field">
      <label htmlFor={label}>{label}</label>
      <div className="flow-step"><input id={label} className="input mono" readOnly value={value} onFocus={(event) => event.target.select()} /><Button onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(label))}>{copied === label ? 'Copied' : 'Copy'}</Button></div>
      <p className="hint">{hint}</p>
    </div>
  );
  return (
    <Dialog title="Keep these safe" onClose={onClose}>
      <p>They are shown this one time. Store them where your program keeps its passwords, and never in a chat.</p>
      {keys.token ? <>{line('Token', keys.token, 'Your program sends it along. Whoever has it can write as this app.')}<pre className="example" tabIndex={0} aria-label="Example">{example}</pre></> : null}
      {keys.secret ? line('Signing secret', keys.secret, 'With it your program checks that a request really comes from ThreadBuz.') : null}
      <div className="modal-actions"><Button variant="primary" onClick={onClose}>I’ve stored them</Button></div>
    </Dialog>
  );
}

function Look({ app, onClose, onEdit, onKeys }: { app: App; onClose: () => void; onEdit: () => void; onKeys: (keys: AppKeys) => void }) {
  const { store } = useShell();
  const client = useQueryClient();
  const toast = useToast();
  const [asking, setAsking] = useState<'remove' | 'token' | 'secret' | null>(null);
  const deliveries = useQuery(deliveriesQuery(store, app.id)).data?.deliveries;
  const act = async <T,>(work: () => Promise<T>, done?: string): Promise<T | null> => {
    try {
      const result = await work();
      if (done) toast(done);
      return result;
    } catch (error) {
      toast(messageOf(error), { tone: 'error' });
      return null;
    } finally {
      await client.invalidateQueries({ queryKey: ['apps', store.id] });
    }
  };
  const path = `/apps/${app.id}`;
  if (asking) {
    const [title, text, action] = {
      remove: [`Remove ${app.name}?`, 'It stops at once and its keys no longer work. What it wrote stays.', 'Remove'],
      token: ['Replace the token?', 'The current one stops working at once. Your program can write again as soon as it has the new one.', 'Replace'],
      secret: ['Replace the signing secret?', 'For 24 hours every request carries a signature with the old and the new secret, so nothing gets lost while you change it.', 'Replace'],
    }[asking] as [string, string, string];
    return (
      <Dialog title={title} onClose={() => setAsking(null)}>
        <p>{text}</p>
        <div className="modal-actions">
          <Button onClick={() => setAsking(null)}>Cancel</Button>
          <Button variant={asking === 'remove' ? 'danger' : 'primary'} data-autofocus onClick={() => void (asking === 'remove' ? act(() => store.api.del(path), `${app.name} is removed.`).then((done) => done && onClose()) : act(() => store.api.post<AppKeys>(`${path}/rotate`, { what: asking })).then((keys) => keys && onKeys(keys)))}>{action}</Button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={app.name} onClose={onClose}>
      <p className="sub"><Where app={app} /></p>
      {app.kind === 'app'
        ? <p>{app.scopes.map((scope) => MAY[scope][0]).join(' · ')}{app.command ? ` (/${app.command})` : ''}</p>
        : <p>When {app.trigger?.on === 'message' ? `a message contains “${app.trigger.contains}”` : 'somebody joins'}: {app.steps?.map((step) => `${step.do === 'post' ? 'write' : 'make the task'} “${step.text}”`).join(', then ')}.</p>}
      {app.state === 'off' && app.failures ? <p className="error">ThreadBuz switched it off because {app.failures} deliveries in a row didn’t arrive.</p> : null}
      {app.oldUntil ? <p className="sub">The old signing secret works until {fullDate(app.oldUntil)}.</p> : null}
      <div className="button-row">
        <Button onClick={() => void act(() => store.api.patch(path, { state: app.state === 'on' ? 'off' : 'on' }))}>{app.state === 'on' ? 'Switch off' : 'Switch on'}</Button>
        <Button onClick={onEdit}>Change</Button>
        {app.url ? <Button onClick={() => void act(() => store.api.post(`${path}/test`), 'A test is on its way.')}>Send a test</Button> : null}
        {app.scopes.includes('write') ? <Button onClick={() => setAsking('token')}>New token</Button> : null}
        {app.url ? <Button onClick={() => setAsking('secret')}>New secret</Button> : null}
        <Button variant="danger" onClick={() => setAsking('remove')}>Remove</Button>
      </div>
      {app.url || app.kind === 'workflow' ? (
        <section aria-labelledby="deliveries">
          <h3 id="deliveries">Last 30 days</h3>
          {deliveries?.length ? <ul className="deliveries" tabIndex={0} aria-labelledby="deliveries">{deliveries.map((item) => <Delivery key={item.id} item={item} />)}</ul> : <p className="sub">{deliveries ? 'Nothing was sent yet.' : 'Loading…'}</p>}
          <p className="hint">This list never holds what was written.</p>
        </section>
      ) : null}
    </Dialog>
  );
}
function Delivery({ item }: { item: AppDelivery }) {
  const why = [item.status, item.problem ? (PROBLEM[item.problem] ?? 'no connection') : null, item.attempts > 1 ? `${item.attempts} tries` : null].filter(Boolean).join(', ');
  return <li><span><b>{EVENT[item.event]}</b> <small className="sub">{fullDate(item.createdAt)}</small></span><span className={item.state === 'failed' ? 'error' : 'sub'}>{item.state === 'done' && item.event === 'run' ? 'Done' : STATE[item.state]}{why ? ` (${why})` : ''}</span></li>;
}

/** For everybody in a channel: which programs are here, and which of them read along. */
export function AppsHere({ room }: { room: Room }) {
  const { store } = useShell();
  const apps = useQuery(roomAppsQuery(store, room.id)).data?.apps ?? [];
  if (!apps.length) return null;
  return (
    <section aria-labelledby="apps-here">
      <h3 id="apps-here">Apps in this channel</h3>
      <ul className="deliveries">
        {apps.map((app) => <li key={app.id}><b>{app.name}</b><span className="sub">{[app.kind === 'workflow' ? 'Workflow' : null, app.reads ? 'Reads new messages' : null, app.writes && app.kind === 'app' ? 'Writes' : null, app.command ? `/${app.command}` : null].filter(Boolean).join(' · ')}</span></li>)}
      </ul>
    </section>
  );
}
