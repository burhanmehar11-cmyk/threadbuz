import type { BrowserEvent, SourceGroup } from '@threadbuz/contracts';
import { CAPTIONS, FEEDBACK, type Version } from './sample.ts';

export const CAPTION_MAX = 280;
export const NOTE_MAX = 500;

/** Where a visitor is in the four steps. Step 3 covers writing version 2 and showing it to the client. */
export type Phase = 'thread' | 'review' | 'request' | 'confirm1' | 'revise' | 'review2' | 'confirm2' | 'record';
export interface Decision {
  readonly version: Version;
  readonly caption: string;
}
export interface Run {
  readonly phase: Phase;
  /** Feedback being written. */
  readonly note: string;
  readonly noteMissing: boolean;
  /** Feedback as it was sent. */
  readonly feedback: string | null;
  /** The version 2 caption being written. */
  readonly draft: string;
  /** The exact version 2 caption the client was shown. */
  readonly submitted: string | null;
  /** A frozen copy made at the moment of approval. Later typing can't reach it. */
  readonly decision: Decision | null;
  /** Whether a revised version was shown in this run. */
  readonly revised: boolean;
}
export const FRESH: Run = { phase: 'thread', note: FEEDBACK, noteMissing: false, feedback: null, draft: CAPTIONS[1], submitted: null, decision: null, revised: false };

export type Move =
  | { do: 'preview' | 'request' | 'send' | 'approve' | 'confirm' | 'back' | 'useFriday' | 'previewRevision' | 'reset' }
  | { do: 'note' | 'draft'; text: string };

export const stepOf = (phase: Phase): 1 | 2 | 3 | 4 => (phase === 'thread' ? 1 : phase === 'record' ? 4 : phase === 'review' || phase === 'request' || phase === 'confirm1' ? 2 : 3);

/** Why version 2 can't be shown yet, in the words the page uses. */
export function draftProblem(draft: string): string | null {
  if (!draft.trim()) return 'Write a caption to preview version 2.';
  if (draft.trim() === CAPTIONS[1]) return 'Change the caption to preview version 2.';
  return null;
}
const decide = (version: Version, caption: string): Decision => Object.freeze({ version, caption });

/** The next state. A move that makes no sense here, such as a second confirmation, returns the same object. */
export function advance(run: Run, move: Move): Run {
  if (move.do === 'reset') return FRESH;
  switch (run.phase) {
    case 'thread':
      return move.do === 'preview' ? { ...run, phase: 'review' } : run;
    case 'review':
      if (move.do === 'request') return { ...run, phase: 'request' };
      if (move.do === 'approve') return { ...run, phase: 'confirm1' };
      return move.do === 'back' ? { ...run, phase: 'thread' } : run;
    case 'request':
      if (move.do === 'note') return { ...run, note: move.text.slice(0, NOTE_MAX), noteMissing: false };
      if (move.do === 'back') return { ...run, phase: 'review', noteMissing: false };
      if (move.do !== 'send') return run;
      return run.note.trim() ? { ...run, phase: 'revise', feedback: run.note.trim() } : { ...run, noteMissing: true };
    case 'confirm1':
      if (move.do === 'confirm') return { ...run, phase: 'record', decision: decide(1, CAPTIONS[1]) };
      return move.do === 'back' ? { ...run, phase: 'review' } : run;
    case 'revise':
      if (move.do === 'draft') return { ...run, draft: move.text.slice(0, CAPTION_MAX) };
      if (move.do === 'useFriday') return { ...run, draft: CAPTIONS[2] };
      return move.do === 'previewRevision' && !draftProblem(run.draft) ? { ...run, phase: 'review2', submitted: run.draft.trim(), revised: true } : run;
    case 'review2':
      if (move.do === 'approve') return { ...run, phase: 'confirm2' };
      return move.do === 'back' ? { ...run, phase: 'revise' } : run;
    case 'confirm2':
      if (move.do === 'confirm' && run.submitted) return { ...run, phase: 'record', decision: decide(2, run.submitted) };
      return move.do === 'back' ? { ...run, phase: 'revise' } : run;
    case 'record':
      return run;
  }
}

export interface RunStore {
  get(): Run;
  subscribe(listener: () => void): () => void;
  /** Returns whether anything changed. */
  send(move: Move): boolean;
}
/** One visitor's run, held in memory only. Each milestone is reported once until the visitor starts over. */
export function createRun(source: SourceGroup, report: (event: BrowserEvent) => void): RunStore {
  let run = FRESH;
  let reported = new Set<BrowserEvent['name']>();
  const listeners = new Set<() => void>();
  const once = (event: BrowserEvent) => {
    if (reported.has(event.name)) return;
    reported.add(event.name);
    report(event);
  };
  return {
    get: () => run,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(move) {
      const next = advance(run, move);
      if (next === run) return false;
      const before = run;
      run = next;
      if (move.do === 'reset') reported = new Set();
      else if (before.phase === 'thread') once({ name: 'demo_start', source });
      else if (next.phase === 'review2' && before.phase === 'revise') once({ name: 'demo_revision', source });
      else if (next.phase === 'record') once({ name: 'demo_complete', branch: next.revised ? 'revised' : 'direct' });
      for (const listener of listeners) listener();
      return true;
    },
  };
}
