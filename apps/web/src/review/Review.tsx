import { LOCATOR, type Outcome, type PublicReview } from '@threadbuz/contracts';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { isCode, messageOf } from '../data/api.ts';
import { useTitle } from '../lib/title.ts';
import { Button } from '../ui/Button.tsx';
import { Door } from './Door.tsx';
import { Opened } from './Opened.tsx';
import { portal } from './portal.ts';

/** What somebody has written so far. A wish for changes is no remark on an approval, so there is one for each answer. */
export type Notes = Record<Outcome, string>;
export const NO_NOTES: Notes = { approved: '', changes_requested: '' };

type Stage =
  | { at: 'loading' }
  | { at: 'broken' }
  | { at: 'away'; error: unknown }
  | { at: 'door'; why: 'over' | 'left' | null }
  | { at: 'open'; review: PublicReview };

/** Coming back to the page asks again what is true now, but not at every glance. */
const FRESH_MS = 10_000;
/** Neutral, because a title also ends up in the browser's history. */
const TITLE: Record<Stage['at'], string> = { loading: 'Open your review', broken: 'Link not complete', away: 'Can’t connect', door: 'Open your review', open: 'Your review' };

export function Review({ locator }: { locator: string }) {
  const [client] = useState(() => portal(locator));
  const [stage, setStage] = useState<Stage>(LOCATOR.test(locator) ? { at: 'loading' } : { at: 'broken' });
  /** Outlives the half hour a code is good for, so nobody has to write the same twice. It never leaves this page otherwise. */
  const [notes, setNotes] = useState(NO_NOTES);
  const loadedAt = useRef(0);
  useTitle(TITLE[stage.at]);

  const show = useCallback((review: PublicReview) => {
    loadedAt.current = Date.now();
    if (review.state !== 'pending') setNotes(NO_NOTES);
    setStage({ at: 'open', review });
  }, []);
  const load = useCallback(
    () =>
      client.read().then(show, (error: unknown) =>
        setStage((now) => {
          if (isCode(error, 'unauthenticated')) return { at: 'door', why: now.at === 'open' ? 'over' : null };
          // What is on the screen stays there. The next answer corrects it.
          return now.at === 'open' ? now : { at: 'away', error };
        }),
      ),
    [client, show],
  );
  const { at } = stage;
  useEffect(() => {
    if (at === 'loading') void load();
  }, [at, load]);
  useEffect(() => {
    if (at !== 'open' && at !== 'away') return;
    const look = () => document.visibilityState === 'visible' && (at === 'away' || Date.now() - loadedAt.current > FRESH_MS) && void load();
    for (const type of ['focus', 'online'] as const) window.addEventListener(type, look);
    document.addEventListener('visibilitychange', look);
    return () => {
      for (const type of ['focus', 'online'] as const) window.removeEventListener(type, look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [at, load]);

  // Whoever listens instead of looking is taken to what is new. The first view needs no such help.
  const first = useRef(true);
  useEffect(() => {
    if (at === 'loading') return;
    if (first.current) first.current = false;
    else document.querySelector<HTMLElement>('h1')?.focus();
  }, [at]);

  const email = stage.at === 'open' ? stage.review.email : null;
  const leave = () => void client.leave().then(() => setStage({ at: 'door', why: 'left' }), () => load());
  let body: ReactNode;
  if (stage.at === 'loading') body = <Waiting />;
  else if (stage.at === 'broken') body = <Message title="This link isn’t complete" text="Part of it is missing. Open it again from the message, or copy all of it into the address bar." />;
  else if (stage.at === 'away') body = <Message title="Can’t connect" text={messageOf(stage.error)}><Button variant="primary" wide onClick={() => setStage({ at: 'loading' })}>Try again</Button></Message>;
  else if (stage.at === 'door') body = <Door key={stage.why} client={client} why={stage.why} onOpen={show} />;
  else body = <Opened client={client} data={stage.review} notes={notes} onNotes={setNotes} onChange={show} onReload={load} onOver={() => setStage({ at: 'door', why: 'over' })} />;

  return <Around email={email} onLeave={leave}>{body}</Around>;
}

/** What stands above and below everything a client sees. */
export function Around({ email, logo, tint, onLeave, children }: { email: string | null; /** The team's own, instead of ours. */ logo?: { src: string; alt: string } | undefined; tint?: string | null | undefined; onLeave: () => void; children: ReactNode }) {
  return (
    <div className={tint ? 'review tinted' : 'review'} style={tint ? ({ '--tint': tint } as CSSProperties) : undefined}>
      <header className="top">
        {logo ? <p className="brand"><img className="team-logo" src={logo.src} alt={logo.alt} /></p> : <p className="brand"><img src="/ThreadBuz.svg" alt="" width={30} height={30} /><span className="name">ThreadBuz</span></p>}
        {email ? (
          <p className="who">
            <span className="truncate" title={email}>{email}</span>
            <Button onClick={onLeave}>Leave</Button>
          </p>
        ) : null}
      </header>
      {children}
      <footer className="foot">You see only what the team chose to send you. Their conversation stays with them.</footer>
    </div>
  );
}

export function Message({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <main className="card">
      <h1 tabIndex={-1}>{title}</h1>
      <p className="lead">{text}</p>
      {children}
    </main>
  );
}

/** Appears only if the answer takes long enough to notice. */
export function Waiting({ label = 'Opening your review' }: { label?: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return <main className="card waiting" role="status" aria-label={label}>{shown ? <span className="spinner" /> : null}</main>;
}
