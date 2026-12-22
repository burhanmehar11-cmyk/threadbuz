import { describe, expect, it } from 'vitest';
import { BrowserEvent } from '@threadbuz/contracts';
import { advance, CAPTION_MAX, createRun, draftProblem, FRESH, NOTE_MAX, stepOf, type Move, type Phase, type Run } from '../../src/marketing/demo/run.ts';
import { CAPTIONS, FEEDBACK, reviewOf } from '../../src/marketing/demo/sample.ts';

const play = (moves: Move[], from: Run = FRESH) => moves.reduce(advance, from);
const does = (...names: Exclude<Move['do'], 'note' | 'draft'>[]): Move[] => names.map((name) => ({ do: name }));
const toRevision = does('preview', 'request', 'send');
const DIRECT = does('preview', 'approve', 'confirm');
const REVISED = [...toRevision, ...does('useFriday', 'previewRevision', 'approve', 'confirm')];

describe('the client’s decision', () => {
  it('can be made on the first version, with its original words', () => {
    const run = play(DIRECT);
    expect(run).toMatchObject({ phase: 'record', decision: { version: 1, caption: CAPTIONS[1] }, feedback: null, revised: false });
    expect(stepOf(run.phase)).toBe(4);
  });
  it('can follow a change, with the words of the second version', () => {
    const run = play(REVISED);
    expect(run).toMatchObject({ phase: 'record', decision: { version: 2, caption: CAPTIONS[2] }, feedback: FEEDBACK, revised: true });
  });
  it('needs a confirmation', () => {
    expect(play(does('preview', 'approve'))).toMatchObject({ phase: 'confirm1', decision: null });
    expect(play(REVISED.slice(0, -1))).toMatchObject({ phase: 'confirm2', decision: null });
    expect(play(does('preview', 'approve', 'back'))).toMatchObject({ phase: 'review', decision: null });
  });
  it('is recorded once and never changes afterwards', () => {
    const run = play(REVISED);
    for (const move of [...does('confirm', 'approve', 'back', 'useFriday', 'previewRevision', 'send'), { do: 'draft', text: 'Something else' } as const]) expect(advance(run, move)).toBe(run);
    expect(Object.isFrozen(run.decision)).toBe(true);
  });
});

describe('asking for a change', () => {
  it('suggests feedback but needs some', () => {
    expect(play(does('preview', 'request')).note).toBe(FEEDBACK);
    const empty = play([...does('preview', 'request'), { do: 'note', text: '  \n ' }, { do: 'send' }]);
    expect(empty).toMatchObject({ phase: 'request', noteMissing: true, feedback: null });
    expect(advance(empty, { do: 'note', text: 'Add Friday' })).toMatchObject({ noteMissing: false });
  });
  it('passes on what was written, not the suggestion', () => {
    expect(play([...does('preview', 'request'), { do: 'note', text: ' Make it shorter ' }, { do: 'send' }]).feedback).toBe('Make it shorter');
    expect(play([...does('preview', 'request'), { do: 'note', text: 'x'.repeat(NOTE_MAX + 50) }]).note).toHaveLength(NOTE_MAX);
  });
});

describe('writing version 2', () => {
  const draft = (text: string) => play([...toRevision, { do: 'draft', text }]);
  it.each([['unchanged', CAPTIONS[1]], ['unchanged but for spaces', `  ${CAPTIONS[1]}\n`], ['blank', ''], ['only spaces', '   ']])('can’t be shown while it is %s', (_, text) => {
    const run = draft(text);
    expect(draftProblem(run.draft)).not.toBeNull();
    expect(advance(run, { do: 'previewRevision' })).toBe(run);
  });
  it('takes other words, exactly as written', () => {
    const text = 'Sola <b>arrives</b> “Friday” & stays 🍊';
    expect(play([...does('previewRevision', 'approve', 'confirm')], draft(`${text} `)).decision).toEqual({ version: 2, caption: text });
  });
  it('stops at 280 characters', () => {
    expect(draft('a'.repeat(CAPTION_MAX)).draft).toHaveLength(280);
    expect(draft('a'.repeat(CAPTION_MAX + 1)).draft).toHaveLength(280);
  });
  it('is kept when the visitor goes back, and shown again with later edits', () => {
    const shown = play(does('previewRevision'), draft('First try'));
    for (const back of [does('back'), does('approve', 'back')]) {
      const run = play(back, shown);
      expect(run).toMatchObject({ phase: 'revise', draft: 'First try' });
      expect(play([{ do: 'draft', text: 'Second try' }, ...does('previewRevision', 'approve', 'confirm')], run).decision?.caption).toBe('Second try');
    }
  });
});

describe('every step', () => {
  const REACHED: Record<Phase, Move[]> = {
    thread: [], review: does('preview'), request: does('preview', 'request'), confirm1: does('preview', 'approve'), revise: toRevision,
    review2: REVISED.slice(0, 5), confirm2: REVISED.slice(0, 6), record: REVISED,
  };
  it.each(Object.entries(REACHED))('%s starts over completely', (phase, moves) => {
    const run = play(moves);
    expect(run.phase).toBe(phase);
    expect(advance(run, { do: 'reset' })).toEqual(FRESH);
  });
  it('shows the client a title, a picture, a caption and a version, and has room for nothing else', () => {
    expect(Object.keys(reviewOf(1)).sort()).toEqual(['art', 'caption', 'title', 'version']);
    expect(JSON.stringify([reviewOf(1), reviewOf(2)])).not.toMatch(/budget|Zoe|Maya|Ayaan/i);
  });
});

describe('counting', () => {
  const recorded = (runs: Move[][]) => {
    const events: BrowserEvent[] = [];
    const store = createRun('pricing', (event) => events.push(BrowserEvent.parse(event)));
    runs.forEach((moves, index) => {
      if (index) store.send({ do: 'reset' });
      moves.forEach((move) => store.send(move));
    });
    return events;
  };
  it('reports a start and one end', () => {
    expect(recorded([DIRECT])).toEqual([{ name: 'demo_start', source: 'pricing' }, { name: 'demo_complete', branch: 'direct' }]);
    expect(recorded([REVISED])).toEqual([{ name: 'demo_start', source: 'pricing' }, { name: 'demo_revision', source: 'pricing' }, { name: 'demo_complete', branch: 'revised' }]);
  });
  it('counts a repeated step once, until the visitor starts over', () => {
    const wandering = [...toRevision, ...does('useFriday', 'previewRevision', 'back', 'previewRevision', 'approve', 'back', 'previewRevision', 'approve', 'confirm', 'confirm')];
    expect(recorded([wandering]).map((event) => event.name)).toEqual(['demo_start', 'demo_revision', 'demo_complete']);
    expect(recorded([wandering, DIRECT]).map((event) => event.name)).toEqual(['demo_start', 'demo_revision', 'demo_complete', 'demo_start', 'demo_complete']);
  });
  it('says nothing about what somebody typed', () => {
    const typed = play([]) && [...does('preview', 'request'), { do: 'note', text: 'secret-note' } as const, { do: 'send' } as const, { do: 'draft', text: 'secret-caption' } as const, ...does('previewRevision', 'approve', 'confirm')];
    expect(JSON.stringify(recorded([typed]))).not.toContain('secret');
  });
  it('tells listeners about real changes only', () => {
    let calls = 0;
    const store = createRun('direct', () => undefined);
    const stop = store.subscribe(() => calls++);
    expect(store.send({ do: 'confirm' })).toBe(false);
    expect(store.send({ do: 'preview' })).toBe(true);
    stop();
    store.send({ do: 'reset' });
    expect(calls).toBe(1);
  });
});
