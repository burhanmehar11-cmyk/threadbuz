import type { Outcome, PublicReview } from '@threadbuz/contracts';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, isCode, messageOf } from '../data/api.ts';
import { Button, IconButton } from '../ui/Button.tsx';
import { FormError } from '../ui/Field.tsx';
import { Check, CircleAlert, Icon, PenLine, X } from '../ui/Icon.tsx';
import { useModal } from '../ui/modal.ts';
import { Message, type Notes } from './Review.tsx';
import type { Portal } from './portal.ts';
import { Sheet, type SheetPicture } from './Sheet.tsx';
import { CLOSED, stamp, until } from './words.ts';

type Work = NonNullable<PublicReview['review']>;
const FEEDBACK_CHARS = 2000;

interface OpenedProps {
  client: Pick<Portal, 'decide' | 'picture'>;
  data: PublicReview;
  notes: Notes;
  onNotes: (notes: Notes) => void;
  /** The server's answer to a decision. */
  onChange: (data: PublicReview) => void;
  onReload: () => Promise<void>;
  /** The half hour is over. */
  onOver: () => void;
}

/** What somebody sees after proving their mailbox: the work and two buttons, the record of a decision, or why neither is there. */
export function Opened({ client, data, notes, onNotes, onChange, onReload, onOver }: OpenedProps) {
  const [asking, setAsking] = useState<Outcome | null>(null);
  const [seen, setSeen] = useState(false);
  /** Their click came too late to count. */
  const [late, setLate] = useState(false);
  /** Trying the same answer again sends the same key, so it can't be recorded twice. */
  const last = useRef({ answer: '', key: '' });
  const { state, review } = data;

  if (state !== 'pending' && state !== 'approved' && state !== 'changes_requested') {
    const [title, text] = CLOSED[state];
    return <Message title={title} text={late ? `Your answer came a moment too late and wasn’t recorded. ${text}` : text} />;
  }
  if (!review) return null;
  const picture: SheetPicture | null = review.image && { src: client.picture, width: review.image.width, height: review.image.height, alt: `The picture of “${review.title}”, version ${review.ordinal}` };
  const decide = async (outcome: Outcome) => {
    const feedback = notes[outcome];
    const answer = `${outcome}\n${feedback.trim()}`;
    if (last.current.answer !== answer) last.current = { answer, key: crypto.randomUUID() };
    try {
      const result = await client.decide({ key: last.current.key, version: review.version, outcome, feedback });
      setAsking(null);
      onChange(result);
    } catch (error) {
      if (isCode(error, 'unauthenticated')) onOver();
      else if (isCode(error, 'review_closed')) {
        setLate(true);
        setAsking(null);
        await onReload();
      } else throw error;
    }
  };
  const open = state === 'pending';
  return (
    <main className={open ? 'open' : 'open decided'}>
      <header className="intro">
        <p className="from">{open ? <><b>{review.workspace}</b> asks for your decision</> : <><b>{review.workspace}</b> · Version {review.ordinal}</>}</p>
        <h1 tabIndex={-1} dir="auto">{review.title}</h1>
        {open ? <p className="lead">Version {review.ordinal}. Look at it, then say yes or tell the team what to change.</p> : null}
      </header>
      <section className="work" aria-label="What this is about"><Sheet picture={picture} caption={review.caption} onSeen={setSeen} /></section>
      {open ? (
        <Answer review={review} ready={!picture || seen} onAsk={setAsking} />
      ) : (
        <Recorded state={state} review={review} email={data.email} newer={data.newer} late={late} />
      )}
      {asking ? <Confirm outcome={asking} review={review} picture={picture} email={data.email} feedback={notes[asking]} onFeedback={(text) => onNotes({ ...notes, [asking]: text })} onConfirm={() => decide(asking)} onClose={() => setAsking(null)} /> : null}
    </main>
  );
}

function Answer({ review, ready, onAsk }: { review: Work; ready: boolean; onAsk: (outcome: Outcome) => void }) {
  return (
    <aside className="answer" aria-labelledby="answer">
      <h2 id="answer">Your decision</h2>
      <p className="answer-lead">It counts for version {review.ordinal} only. If the team changes anything, they ask you again.</p>
      <div className="buttons">
        <Button className="yes" disabled={!ready} onClick={() => onAsk('approved')}><Icon as={Check} size={20} />Approve</Button>
        <Button disabled={!ready} onClick={() => onAsk('changes_requested')}><Icon as={PenLine} />Request changes</Button>
      </div>
      <p className="deadline">You can answer until <b>{until(review.expiresAt)}</b>.</p>
    </aside>
  );
}

/** The last step before something is recorded. It repeats what exactly is being decided on. */
function Confirm({ outcome, review, picture, email, feedback, onFeedback, onConfirm, onClose }: { outcome: Outcome; review: Work; picture: SheetPicture | null; email: string; feedback: string; onFeedback: (text: string) => void; onConfirm: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const modal = useModal(busy ? null : onClose);
  const id = useId();
  const approves = outcome === 'approved';
  /** The second click of a double click lands on whatever has just appeared below the pointer. */
  const opened = useRef(Infinity);
  useEffect(() => {
    opened.current = performance.now();
  }, []);
  const confirm = async () => {
    if (performance.now() - opened.current < 400) return;
    if (!approves && !feedback.trim()) {
      setMissing(true);
      modal.ref.current?.querySelector('textarea')?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await onConfirm();
    } catch (error) {
      setProblem(error instanceof ApiError && error.fields.feedback ? error.fields.feedback : `${messageOf(error)} Nothing is lost, so you can press the button again.`);
      setBusy(false);
    }
  };
  const what = picture && review.caption ? 'This picture and exactly these words count' : picture ? 'Exactly this picture counts' : 'Exactly these words count';
  return (
    <dialog {...modal} className="modal surface confirm" aria-labelledby={`${id}-title`}>
      <div className="modal-body">
        <header className="modal-head">
          <h2 id={`${id}-title`}>{approves ? `Approve version ${review.ordinal}?` : 'What should change?'}</h2>
          <IconButton icon={X} label="Close" disabled={busy} onClick={onClose} />
        </header>
        {approves ? (
          <>
            <p>{what} as approved:</p>
            <div className="exact" tabIndex={0} role="group" aria-label="What counts as approved">
              {picture ? <img src={picture.src} alt={picture.alt} width={picture.width} height={picture.height} /> : null}
              <div><b dir="auto">{review.title}</b>{review.caption ? <p dir="auto">{review.caption}</p> : null}</div>
            </div>
          </>
        ) : null}
        <div className="field">
          <label htmlFor={`${id}-note`}>{approves ? 'A note for the team (optional)' : 'Your note for the team'}</label>
          <textarea
            id={`${id}-note`}
            className="textarea"
            dir="auto"
            value={feedback}
            maxLength={FEEDBACK_CHARS}
            required={!approves}
            aria-invalid={missing || undefined}
            aria-describedby={`${id}-hint`}
            placeholder={approves ? undefined : 'For example: please mention Friday in the caption.'}
            data-autofocus={approves ? undefined : true}
            onChange={(event) => {
              setMissing(false);
              onFeedback(event.target.value);
            }}
          />
          <p id={`${id}-hint`} className={missing ? 'error' : 'hint'}>{missing ? 'Tell the team in a few words what to change.' : 'The team reads this next to the work.'}</p>
        </div>
        <FormError>{problem}</FormError>
        <p className="as">It’s recorded for <b>{email}</b> and can’t be changed afterwards. It isn’t an electronic signature.</p>
        <div className="modal-actions">
          <Button disabled={busy} onClick={onClose}>Not yet</Button>
          <Button variant="primary" className={approves ? 'yes' : ''} busy={busy} data-autofocus={approves ? true : undefined} onClick={() => void confirm()}>{approves ? `Approve version ${review.ordinal}` : 'Send to the team'}</Button>
        </div>
      </div>
    </dialog>
  );
}

/** What was decided, by which mailbox and when. Printed, it is the client's own copy. */
function Recorded({ state, review, email, newer, late }: { state: Outcome; review: Work; email: string; newer: boolean; late: boolean }) {
  const approved = state === 'approved';
  const heading = useRef<HTMLHeadingElement>(null);
  // It replaces the buttons, so this is where whoever pressed one goes on.
  useEffect(() => heading.current?.focus(), []);
  if (!review.decision) return null;
  return (
    <aside className="answer" aria-labelledby="recorded">
      <span className={`seal ${approved ? 'yes' : 'no'}`}><Icon as={approved ? Check : PenLine} size={26} /></span>
      <h2 id="recorded" tabIndex={-1} ref={heading}>{approved ? `Version ${review.ordinal} is approved` : `Changes requested for version ${review.ordinal}`}</h2>
      {late ? <p className="notice warn"><Icon as={CircleAlert} />This was already decided, so your last answer didn’t change anything.</p> : null}
      {newer ? <p className="notice"><Icon as={CircleAlert} />There is a newer version now. The newest message in your mailbox has the link to it.</p> : <p className="answer-lead">{approved ? 'Thank you. The team has been told, and you can close this page.' : 'The team has been told. When a new version is ready, you get another message.'}</p>}
      <dl className="record">
        {review.decision.feedback ? <div><dt>Your note</dt><dd className="words" dir="auto">{review.decision.feedback}</dd></div> : null}
        <div><dt>Decided by</dt><dd>{email}</dd></div>
        <div><dt>Decided on</dt><dd>{stamp(review.decision.decidedAt)}</dd></div>
        <div><dt>Sent on</dt><dd>{stamp(review.sentAt)}</dd></div>
        <div className="on-paper"><dt>Fingerprint</dt><dd className="print">{review.sha256}</dd></div>
      </dl>
      <p className="as">This is a record of your decision. It isn’t an electronic signature.</p>
      <Button className="no-print" onClick={() => print()}>Print or save a copy</Button>
    </aside>
  );
}
