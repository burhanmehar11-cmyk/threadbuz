import { CircleCheck, Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../ui/Icon.tsx';
import { ClientReview } from '../demo/ClientReview.tsx';
import { AYAAN, MAYA, reviewOf, ZOE, type PersonKey } from '../demo/sample.ts';
import { setPaused, usePaused } from '../motion.ts';
import { Artwork, Avatar, Message } from './frame.tsx';
import { useMedia } from './useMedia.ts';
import { useTabs } from './useTabs.ts';
import { Workspace } from './Workspace.tsx';

const VIEWS = ['team', 'client'] as const;

/** The four chapters, and the moment each one opens with when somebody picks it. */
const STEPS = [
  { title: 'Share the draft', text: 'Maya posts the artwork in the client’s channel.', opens: 0 },
  { title: 'Talk it through', text: 'Replies and notes stay with the team.', opens: 4 },
  { title: 'Show the client', text: 'Alex sees the picture and the caption.', opens: 5 },
  { title: 'Keep the answer', text: 'The decision belongs to one exact version.', opens: 8 },
] as const;

/** What happens in the example, one moment after the other. */
const REPLY = 2;
const NOTE = 4;
const SENT = 5;
const APPROVED = 7;
const MOMENTS: readonly { step: number; ms: number; typing?: PersonKey }[] = [
  { step: 0, ms: 1700 },
  { step: 1, ms: 1300, typing: 'ayaan' },
  { step: 1, ms: 1700 },
  { step: 1, ms: 1300, typing: 'zoe' },
  { step: 1, ms: 2300 },
  { step: 2, ms: 3000 },
  { step: 2, ms: 420 },
  { step: 3, ms: 2200 },
  { step: 3, ms: 0 },
];
const END = MOMENTS.length - 1;

/**
 * The first thing a visitor sees: one draft on its way from the team to the client and back. It plays once while it is on the
 * screen. The visitor can pick a chapter, press the button on the client's phone or change the view, and it waits for them.
 */
export function HeroExample() {
  const [view, setView] = useState<(typeof VIEWS)[number]>('team');
  const [moment, setMoment] = useState(0);
  const [near, setNear] = useState(false);
  const [held, setHeld] = useState(false);
  const [pressed, setPressed] = useState(false);
  const paused = usePaused();
  const still = useMedia('(prefers-reduced-motion: reduce)');
  const stage = useRef<HTMLDivElement>(null);
  const { tab, panel } = useTabs('hero', VIEWS, view, setView);

  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { threshold: 0.3 });
    watch.observe(stage.current!);
    return () => watch.disconnect();
  }, []);
  const running = near && view === 'team' && !held && !paused && !still && moment < END;
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setMoment(moment + 1), MOMENTS[moment]!.ms);
    return () => clearTimeout(timer);
  }, [running, moment]);

  // Where nothing may move, the example rests at its end until somebody picks a chapter.
  const now = still && !held ? END : moment;
  const { step, typing } = MOMENTS[now]!;
  const approved = now >= APPROVED;
  const jump = (to: number) => {
    setView('team');
    setHeld(true);
    setPressed(false);
    setMoment(to);
  };
  const approve = () => {
    if (approved) return;
    setPressed(true);
    setMoment(APPROVED);
    setHeld(still);
  };
  const say = (from: number, extra = '') => `say${extra}${now >= from ? '' : ' later'}`;

  return (
    <>
      <div className={`stage${running ? ' running' : ''}`} data-step={step} data-view={view} data-end={now === END ? true : undefined} ref={stage}>
        <div className="stage-tilt">
          <Workspace
            label="Sample campaign"
            typing={view === 'team' ? (typing ?? null) : null}
            tools={(
              <div className="switch" role="tablist" aria-label="View">
                <button {...tab('team')}>Team view</button>
                <button {...tab('client')}>Client view</button>
              </div>
            )}
          >
            <div className="stack">
              <div className="flow" {...panel('team')}>
                <div className="say intro"><div><b># sola-launch</b><p>Artwork, captions and dates for the Sola citrus launch.</p></div></div>
                <div className="say day"><div><span>Today</span></div></div>
                <div className="say"><div><Message note={MAYA}><Artwork eager /></Message></div></div>
                <div className={say(REPLY)}><div><Message note={AYAAN} /></div></div>
                <div className={say(NOTE)}><div><Message note={ZOE} /></div></div>
                <div className={say(SENT)}>
                  <div>
                    <div className={approved ? 'handoff good' : 'handoff'}>
                      <Artwork />
                      <p><b>Sola citrus launch</b><span>Version 2 · Alex</span></p>
                      <p className="state">{approved ? <><Icon as={CircleCheck} size={16} />Approved</> : 'Waiting'}</p>
                    </div>
                  </div>
                </div>
              </div>
              <div className="panel shade" {...panel('client')}><ClientReview item={reviewOf(1)} /></div>
            </div>
          </Workspace>
        </div>
        <div className={now >= SENT ? 'phone in' : 'phone'} role="group" aria-label="What the client sees">
          <p className="phone-who"><Avatar who="alex" /><span><b>Alex</b>the client</span></p>
          <ClientReview item={reviewOf(2)} state={approved ? 'Approved' : 'Ready for review'}>
            <button type="button" className={approved ? 'btn approved-button' : now === APPROVED - 1 ? 'btn primary tapped' : 'btn primary'} aria-disabled={approved} onClick={approve}>
              {approved ? <><Icon as={CircleCheck} size={18} />Approved</> : 'Approve version 2'}
            </button>
          </ClientReview>
        </div>
        <p className="sr" role="status">{pressed ? 'Version 2 is approved in this example.' : ''}</p>
      </div>
      <div className="story needs-js">
        <ol>
          {STEPS.map(({ title, text, opens }, index) => (
            <li key={title} className={index < step ? 'done' : index === step ? 'on' : undefined}>
              <button type="button" aria-current={index === step ? 'step' : undefined} onClick={() => jump(opens)}><b>{title}</b><span>{text}</span></button>
            </li>
          ))}
        </ol>
        <div className="story-tools">
          <button
            type="button"
            className="round"
            onClick={() => {
              setHeld(false);
              setPressed(false);
              setMoment(0);
              setView('team');
              setPaused(false);
            }}
          >
            <Icon as={RotateCcw} size={18} /><span className="sr">Play the example again</span>
          </button>
          <button type="button" className="round" onClick={() => setPaused(!paused)}>
            <Icon as={paused ? Play : Pause} size={18} /><span className="sr">{paused ? 'Resume all movement' : 'Pause all movement'}</span>
          </button>
        </div>
      </div>
    </>
  );
}
