import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, isCode, messageOf } from '../data/api.ts';
import { Button } from '../ui/Button.tsx';
import { Field, FormError } from '../ui/Field.tsx';
import { Icon, Mail, Shield } from '../ui/Icon.tsx';

/** How often a new code may be asked for. The server decides, this only says so in time. */
const AGAIN_S = 60;
const minutes = (seconds: number) => (seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : 'a minute');

/** Seconds until something may be done again. */
function useCountdown(): [number, (seconds: number) => void] {
  const [left, setLeft] = useState(0);
  const until = useRef(0);
  const running = left > 0;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((until.current - Date.now()) / 1000))), 500);
    return () => clearInterval(timer);
  }, [running]);
  return [
    left,
    (seconds) => {
      until.current = Date.now() + seconds * 1000;
      setLeft(seconds);
    },
  ];
}

const WHY = {
  over: ['One more code, please', 'For your safety a review closes after 30 minutes. What you wrote is still here.'],
  left: ['You’re done here', 'This browser can’t open the review any more. To look at it again, ask for a new code.'],
} as const;

const WHY_PAGE = {
  over: ['One more code, please', 'For your safety the page closes after 30 minutes. What you wrote is still here.'],
  left: ['You’re done here', 'This browser can’t open the page any more. To come back, ask for a new code.'],
} as const;

/**
 * Asks for a code from the mailbox the link was sent to. Up to that moment nobody has proved anything, so this page says
 * nothing about the review, not even whether there is one.
 */
export function Door<T>({ client, why, page = false, onOpen }: { client: { sendCode: () => Promise<unknown>; verify: (code: string) => Promise<T> }; why: keyof typeof WHY | null; /** The page of a client and not a single review. */ page?: boolean; onOpen: (opened: T) => void }) {
  const [asked, setAsked] = useState(false);
  const [left, wait] = useCountdown();
  const [busy, setBusy] = useState<'code' | 'verify' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string>();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (asked) form.current?.querySelector('input')?.focus();
  }, [asked]);

  const send = async () => {
    setBusy('code');
    setProblem(null);
    setWrong(undefined);
    try {
      await client.sendCode();
      wait(AGAIN_S);
      setAsked(true);
    } catch (error) {
      const later = error instanceof ApiError && error.code === 'rate_limited' ? (error.retryAfter ?? AGAIN_S) : null;
      if (later === null) setProblem(messageOf(error));
      else if (later > AGAIN_S) setProblem(`Too many codes were asked for. Try again in about ${minutes(later)}.`);
      else {
        // This page was opened a second time. The code that went out before is still good.
        wait(later);
        setAsked(true);
      }
    } finally {
      setBusy(null);
    }
  };
  const enter = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector('input')!;
    const code = input.value.replace(/\D/g, '');
    const refuse = (text: string) => {
      setWrong(text);
      input.focus();
      input.select();
    };
    if (code.length !== 6) return refuse('Enter the 6 digits from the message.');
    setBusy('verify');
    setProblem(null);
    setWrong(undefined);
    try {
      onOpen(await client.verify(code));
    } catch (error) {
      setBusy(null);
      if (isCode(error, 'code_invalid')) refuse('That code isn’t right, or its time is over. Check the newest message, or ask for a new code.');
      else if (error instanceof ApiError && error.code === 'rate_limited') setProblem(`Too many tries. Wait ${minutes(error.retryAfter ?? AGAIN_S)}, then ask for a new code.`);
      else setProblem(messageOf(error));
    }
  };

  if (!asked) {
    const [title, text] = why ? (page ? WHY_PAGE : WHY)[why] : page ? ['Open your page', 'This link leads to a page that a team keeps for you. To be sure it’s you, we send a code to the mailbox the link was sent to.'] : ['Open your review', 'This link leads to work that somebody would like you to decide on. To be sure it’s you, we send a code to the mailbox the link was sent to.'];
    return (
      <main className="card">
        <span className="card-icon"><Icon as={Mail} size={26} /></span>
        <h1 tabIndex={-1}>{title}</h1>
        <p className="lead">{text}</p>
        <FormError>{problem}</FormError>
        <Button variant="primary" wide busy={busy === 'code'} onClick={() => void send()}>Send me a code</Button>
        <p className="assure"><Icon as={Shield} size={18} />You don’t need an account, and opening this page decides nothing.</p>
      </main>
    );
  }
  return (
    <main className="card">
      <span className="card-icon"><Icon as={Mail} size={26} /></span>
      <h1 tabIndex={-1}>Enter the code</h1>
      <p className="lead">If this link is still good, a message with 6 digits is on its way to the mailbox the link was sent to. They work for 10 minutes.</p>
      <form ref={form} onSubmit={(event) => void enter(event)} noValidate>
        <Field label="Code from the message" name="code" className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={12} placeholder="123 456" error={wrong} />
        <FormError>{problem}</FormError>
        <Button type="submit" variant="primary" wide busy={busy === 'verify'}>{page ? 'Open the page' : 'Open the review'}</Button>
      </form>
      <p className="help">
        Nothing there? Look in your spam folder too.{' '}
        {left > 0 ? `You can ask for a new code in ${left} s.` : <button type="button" className="link" disabled={busy !== null} onClick={() => void send()}>Send a new code</button>}
      </p>
      <p className="help">Did somebody forward this link to you? The code still goes to the first mailbox. {page ? 'Ask the team to add your address as well.' : 'Ask the team to send the request to you.'}</p>
    </main>
  );
}
