import { PasswordInput, TwoStepInput, TwoStepStartInput, type Me, type TwoStepCodes, type TwoStepSetup } from '@threadbuz/contracts';
import { useEffect, useState } from 'react';
import { apiAs } from '../../data/api.ts';
import { refreshMe, replaceSession } from '../../data/session.ts';
import { useForm } from '../../lib/form.ts';
import { Button } from '../../ui/Button.tsx';
import { Dialog } from '../../ui/Dialog.tsx';
import { Field, FormError, PasswordField } from '../../ui/Field.tsx';
import { useToast } from '../../ui/Toast.tsx';

/** The square an authenticator app scans. Drawn here, so the secret inside it goes nowhere. */
function Square({ text }: { text: string }) {
  const [path, setPath] = useState<{ d: string; size: number } | null>(null);
  useEffect(() => {
    let wanted = true;
    void import('uqr').then(({ encode }) => {
      const { data, size } = encode(text, { border: 3 });
      if (wanted) setPath({ d: data.map((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')).join('')).join(''), size });
    });
    return () => void (wanted = false);
  }, [text]);
  return (
    <svg className="qr" viewBox={`0 0 ${path?.size ?? 1} ${path?.size ?? 1}`} role="img" aria-label="Code to scan with your authenticator app" shapeRendering="crispEdges">
      <rect width="100%" height="100%" fill="#fff" />
      {path ? <path d={path.d} fill="#000" /> : null}
    </svg>
  );
}

function Codes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const toast = useToast();
  const text = codes.join('\n');
  return (
    <>
      <p>If you ever lose your phone, each of these codes signs you in once. Keep them in a password manager or on paper. They’re shown only now.</p>
      <ul className="codes">{codes.map((code) => <li key={code}><code>{code}</code></li>)}</ul>
      <div className="button-row">
        <Button onClick={() => void navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('Your browser doesn’t allow copying. Select the codes instead.', { tone: 'error' }))}>Copy</Button>
        <a className="btn" download="threadbuz-recovery-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(`${text}\n`)}`}>Save as a file</a>
        <Button variant="primary" onClick={onDone}>I’ve kept them</Button>
      </div>
    </>
  );
}

function Setup({ me, password, onClose }: { me: Me; password: boolean; onClose: () => void }) {
  const toast = useToast();
  const api = apiAs(me.user.id);
  const [setup, setSetup] = useState<TwoStepSetup | null>(null);
  const [on, setOn] = useState(false);
  const ask = useForm(TwoStepStartInput, async (value) => setSetup(await api.post<TwoStepSetup>('/auth/two-step/start', value)));
  const confirm = useForm(TwoStepInput, async (value) => {
    await replaceSession(() => api.post('/auth/two-step/confirm', value));
    setOn(true);
  });
  const done = async () => {
    onClose();
    await refreshMe();
    toast('Two-step sign-in is on.');
  };
  return (
    <Dialog title={on ? 'Your recovery codes' : 'Turn on two-step sign-in'} onClose={onClose} dismissable={!on}>
      {on && setup ? <Codes codes={setup.codes} onDone={() => void done()} /> : setup ? (
        <form key="code" onSubmit={confirm.onSubmit()} noValidate>
          <p>Scan this with an authenticator app, such as Google Authenticator, 1Password or Authy. Then enter the six digits it shows.</p>
          <Square text={setup.uri} />
          <details className="manual"><summary>I can’t scan it</summary><p>Add an account in the app by hand and enter this key: <code>{setup.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code></p></details>
          <Field label="Code from the app" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={8} error={confirm.fields.code} autoFocus />
          <FormError>{confirm.error}</FormError>
          <Button type="submit" variant="primary" busy={confirm.busy}>Turn it on</Button>
        </form>
      ) : (
        <form key="password" onSubmit={ask.onSubmit()} noValidate>
          {password ? (
            <>
              <p>After your password, ThreadBuz will also ask for a code from an app on your phone. Somebody who learns your password still can’t get in.</p>
              <PasswordField label="Your password" name="password" autoComplete="current-password" required error={ask.fields.password} autoFocus />
            </>
          ) : <p>You’ll need an authenticator app on your phone. If you signed in more than 15 minutes ago, sign out and in again first.</p>}
          <FormError>{ask.error}</FormError>
          <Button type="submit" variant="primary" busy={ask.busy}>Continue</Button>
        </form>
      )}
    </Dialog>
  );
}

function Change({ me, kind, onClose }: { me: Me; kind: 'codes' | 'off'; onClose: () => void }) {
  const toast = useToast();
  const api = apiAs(me.user.id);
  const [codes, setCodes] = useState<string[] | null>(null);
  const form = useForm(PasswordInput, async (value) => {
    if (kind === 'codes') return setCodes((await api.post<TwoStepCodes>('/auth/two-step/codes', value)).codes);
    await replaceSession(() => api.post('/auth/two-step/off', value));
    onClose();
    await refreshMe();
    toast('Two-step sign-in is off.');
  });
  return (
    <Dialog title={kind === 'off' ? 'Turn off two-step sign-in' : 'New recovery codes'} onClose={onClose} dismissable={!codes}>
      {codes ? <Codes codes={codes} onDone={onClose} /> : (
        <form onSubmit={form.onSubmit()} noValidate>
          <p>{kind === 'off' ? 'From then on, your password alone is enough to sign in.' : 'The codes you have now stop working.'}</p>
          <PasswordField label="Your password" name="password" autoComplete="current-password" required error={form.fields.password} autoFocus />
          <FormError>{form.error}</FormError>
          <Button type="submit" variant={kind === 'off' ? 'danger' : 'primary'} busy={form.busy}>{kind === 'off' ? 'Turn it off' : 'Show new codes'}</Button>
        </form>
      )}
    </Dialog>
  );
}

export function TwoStep({ me, password = true }: { me: Me; password?: boolean }) {
  const [open, setOpen] = useState<'setup' | 'codes' | 'off' | null>(null);
  const close = () => setOpen(null);
  return (
    <section className="panel" aria-labelledby="two-step">
      <div className="panel-head"><h2 id="two-step">Two-step sign-in</h2><span className={`tag ${me.user.mfaEnabled ? 'ok' : ''}`}>{me.user.mfaEnabled ? 'On' : 'Off'}</span></div>
      <p className="sub">{me.user.mfaEnabled ? 'After your password, a code from your authenticator app is needed. Continuing with Google uses Google’s own second step.' : 'Protects your account with a code from an app on your phone, in addition to your password.'}</p>
      <div className="button-row">
        {me.user.mfaEnabled ? <><Button onClick={() => setOpen('codes')}>New recovery codes</Button><Button variant="quiet" onClick={() => setOpen('off')}>Turn off</Button></> : <Button variant="primary" onClick={() => setOpen('setup')}>Turn on</Button>}
      </div>
      {open === 'setup' ? <Setup me={me} password={password} onClose={close} /> : open ? <Change me={me} kind={open} onClose={close} /> : null}
    </section>
  );
}
