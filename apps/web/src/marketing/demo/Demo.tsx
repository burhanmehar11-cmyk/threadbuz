import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { ArrowRight, Copy, Icon, RefreshCw } from '../../ui/Icon.tsx';
import { resolveActions, type Offer } from '../actions.ts';
import { arrivedFrom, track } from '../analytics/track.ts';
import { Artwork, ChannelTitle, Frame, Message } from '../components/frame.tsx';
import { useWorkspace } from '../session.ts';
import { ClientReview, DecisionCard } from './ClientReview.tsx';
import { CAPTION_MAX, createRun, draftProblem, NOTE_MAX, stepOf, type Decision, type Move, type Phase, type Run } from './run.ts';
import { AYAAN, CAPTIONS, MAYA, reviewOf, ZOE } from './sample.ts';

const HEADING: Record<Phase, string> = {
  thread: 'The team’s thread',
  review: 'What the client sees',
  request: 'What should change?',
  confirm1: 'Approve version 1?',
  revise: 'Write version 2',
  review2: 'Show version 2 to the client',
  confirm2: 'Approve version 2?',
  record: 'The decision, on record',
};
/** Said aloud after a step, for people who can't see the page change. */
const SAID: Partial<Record<Phase, string>> = { revise: 'The sample feedback is back with the team.', record: 'Sample approval recorded.' };

/** The second half of a double click arrives when the page has already changed. It must not press what lies there now. */
function ignoreSecondClick(): void {
  const stop = (event: MouseEvent) => {
    if (event.detail < 2) return;
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener('click', stop, true);
  setTimeout(() => document.removeEventListener('click', stop, true), 600);
}

export function Demo({ offer }: { offer: Offer }) {
  const [store] = useState(() => createRun(typeof document === 'undefined' ? 'direct' : arrivedFrom(), track));
  const run = useSyncExternalStore(store.subscribe, store.get, store.get);
  const heading = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState('');
  const [turns, setTurns] = useState(0);
  // The new step takes the focus, so a keyboard or a screen reader continues where the page does. This happens before
  // the next key press can arrive, or a quick one would start from the old place.
  useLayoutEffect(() => {
    if (!turns) return;
    heading.current?.focus({ preventScroll: true });
    // Pages here scroll at once and never gently. In Safari a movement that has begun, for example with Tab, would go on and
    // end somewhere else.
    heading.current?.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [turns]);
  const send = (move: Move) => {
    const before = store.get().phase;
    if (!store.send(move)) return;
    const { phase } = store.get();
    if (phase === before && move.do !== 'reset') return;
    setSaid(move.do === 'reset' ? 'The demo starts over.' : (SAID[phase] ?? ''));
    setTurns(turns + 1);
    ignoreSecondClick();
  };
  const step = stepOf(run.phase);
  return (
    <div className="demo needs-js" data-phase={run.phase}>
      <div className="demo-head">
        <p className="demo-step">Step {step} of 4</p>
        <h2 ref={heading} tabIndex={-1}>{HEADING[run.phase]}</h2>
        <button type="button" className="text-button demo-reset" disabled={run.phase === 'thread'} onClick={() => send({ do: 'reset' })}><Icon as={RefreshCw} size={16} />Start over</button>
      </div>
      <ol className="demo-dots" aria-hidden="true">{[1, 2, 3, 4].map((dot) => <li key={dot} className={dot === step ? 'on' : dot < step ? 'done' : ''} />)}</ol>
      <div className="demo-body" key={run.phase}><Step run={run} send={send} offer={offer} /></div>
      <p className="sr" role="status">{said}</p>
    </div>
  );
}

function Step({ run, send, offer }: { run: Run; send: (move: Move) => void; offer: Offer }) {
  switch (run.phase) {
    case 'thread':
      return (
        <>
          <Frame label="Team thread" title={<ChannelTitle />}>
            <div className="thread-pair">
              <figure className="shared"><Artwork eager /><figcaption><b>Version 1</b>{CAPTIONS[1]}</figcaption></figure>
              <div className="panel"><Message note={MAYA} /><Message note={AYAAN} /><Message note={ZOE} /></div>
            </div>
          </Frame>
          <div className="demo-next">
            <p>Maya shares the first draft and the team talks it over. The client never sees this thread.</p>
            <button type="button" className="btn primary" onClick={() => send({ do: 'preview' })}>Preview client view<Icon as={ArrowRight} /></button>
          </div>
        </>
      );
    case 'review':
      return (
        <div className="client-page">
          <ClientReview item={reviewOf(1)}>
            <div className="actions stretch">
              <button type="button" className="btn primary" onClick={() => send({ do: 'request' })}>Request changes</button>
              <button type="button" className="btn" onClick={() => send({ do: 'approve' })}>Approve version 1</button>
            </div>
          </ClientReview>
        </div>
      );
    case 'request':
      return <Feedback run={run} send={send} />;
    case 'confirm1':
      return <Confirm decision={{ version: 1, caption: CAPTIONS[1] }} label="Confirm sample approval" backLabel="Back to the review" send={send} />;
    case 'revise':
      return <Revision run={run} send={send} />;
    case 'review2':
      return (
        <div className="client-page">
          <ClientReview item={reviewOf(2, run.submitted!)}>
            <div className="actions stretch">
              <button type="button" className="btn primary" onClick={() => send({ do: 'approve' })}>Approve version 2</button>
              <button type="button" className="btn" onClick={() => send({ do: 'back' })}>Back to edit</button>
            </div>
          </ClientReview>
        </div>
      );
    case 'confirm2':
      return <Confirm decision={{ version: 2, caption: run.submitted! }} label="Confirm sample approval" backLabel="Back to edit" send={send} />;
    case 'record':
      return <Record run={run} decision={run.decision!} send={send} offer={offer} />;
  }
}

function Feedback({ run, send }: { run: Run; send: (move: Move) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  return (
    <form
      className="client-page form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        send({ do: 'send' });
        if (!run.note.trim()) field.current?.focus();
      }}
    >
      <p className="quiet">You’re answering as the client. This is the caption in version 1.</p>
      <p className="caption">{CAPTIONS[1]}</p>
      <label htmlFor="demo-note">Feedback for the team</label>
      <textarea
        id="demo-note" ref={field} rows={3} maxLength={NOTE_MAX} value={run.note} autoComplete="off" required
        aria-invalid={run.noteMissing || undefined} aria-describedby={run.noteMissing ? 'demo-note-error' : undefined}
        onChange={(event) => send({ do: 'note', text: event.target.value })}
      />
      {run.noteMissing && <p className="error" id="demo-note-error" role="alert">Add a short note about what to change.</p>}
      <div className="actions stretch">
        <button type="submit" className="btn primary">Send sample feedback</button>
        <button type="button" className="btn" onClick={() => send({ do: 'back' })}>Back to the review</button>
      </div>
    </form>
  );
}

/** The exact words about to be approved, once more, before anything is recorded. */
function Confirm({ decision, label, backLabel, send }: { decision: Decision; label: string; backLabel: string; send: (move: Move) => void }) {
  return (
    <div className="client-page">
      <p className="quiet">You’re answering as the client. This image and exactly these words count as approved:</p>
      <Artwork />
      <p className="caption">{decision.caption}</p>
      <div className="actions stretch">
        <button type="button" className="btn primary" onClick={() => send({ do: 'confirm' })}>{label}</button>
        <button type="button" className="btn" onClick={() => send({ do: 'back' })}>{backLabel}</button>
      </div>
    </div>
  );
}

function Revision({ run, send }: { run: Run; send: (move: Move) => void }) {
  const problem = draftProblem(run.draft);
  return (
    <form
      className="revision form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        send({ do: 'previewRevision' });
      }}
    >
      <div className="revision-before">
        <p className="label">Feedback from the client</p>
        <blockquote>{run.feedback}</blockquote>
        <p className="label">Caption in version 1</p>
        <p className="caption old">{CAPTIONS[1]}</p>
      </div>
      <div className="revision-after">
        <label htmlFor="demo-draft">Caption for version 2</label>
        <textarea
          id="demo-draft" rows={4} maxLength={CAPTION_MAX} value={run.draft} autoComplete="off" aria-describedby="demo-draft-hint demo-draft-count"
          onChange={(event) => send({ do: 'draft', text: event.target.value })}
        />
        <p className="hint" id="demo-draft-count">{run.draft.length} of {CAPTION_MAX} characters</p>
        <button type="button" className="btn small" onClick={() => send({ do: 'useFriday' })}>Use Friday caption</button>
        <p className="hint" id="demo-draft-hint" role="status">{problem ?? 'Ready to preview.'}</p>
        <button type="submit" className="btn primary" disabled={problem !== null}>Preview version 2<Icon as={ArrowRight} /></button>
      </div>
    </form>
  );
}

function Record({ run, decision, send, offer }: { run: Run; decision: Decision; send: (move: Move) => void; offer: Offer }) {
  const next = resolveActions(offer, useWorkspace(), '/demo').afterDemo;
  return (
    <div className="record">
      <DecisionCard item={reviewOf(decision.version, decision.caption)}>
        <CopyCaption caption={decision.caption} />
      </DecisionCard>
      <div className="record-side">
        {run.feedback && (
          <>
            <p className="label">Earlier feedback on version 1</p>
            <blockquote>{run.feedback}</blockquote>
          </>
        )}
        <p>When it’s time to publish, this record shows the image, the exact words and who said yes. A later edit would need a new review.</p>
        <div className="actions">
          <a className="btn primary" href={next.href} data-cta={`example:${next.to}`}>{next.label}</a>
          <button type="button" className="btn" onClick={() => send({ do: 'reset' })}>Start over</button>
        </div>
      </div>
    </div>
  );
}

function CopyCaption({ caption }: { caption: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const field = useRef<HTMLTextAreaElement>(null);
  useSelected(field, state === 'manual');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(caption);
      setState('copied');
    } catch {
      setState('manual');
    }
  };
  return (
    <div className="copy-caption">
      <button type="button" className="btn" onClick={() => void copy()}><Icon as={Copy} />Copy approved caption</button>
      <p role="status" className={state === 'copied' ? 'good' : ''}>{state === 'copied' ? 'Caption copied' : state === 'manual' ? 'Select the caption to copy it.' : ''}</p>
      {state === 'manual' && <textarea ref={field} readOnly rows={3} value={caption} aria-label="Approved caption" />}
    </div>
  );
}
/** Selects the text for people whose browser keeps the clipboard closed. */
function useSelected(field: RefObject<HTMLTextAreaElement | null>, when: boolean) {
  useEffect(() => {
    if (!when) return;
    field.current?.focus();
    field.current?.select();
  }, [field, when]);
}
