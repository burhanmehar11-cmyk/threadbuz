import { useState } from 'react';
import { ClientReview, DecisionCard } from '../demo/ClientReview.tsx';
import { AYAAN, MAYA, reviewOf, ZOE } from '../demo/sample.ts';
import { ArrowRight, Icon } from '../../ui/Icon.tsx';
import { Artwork, ChannelTitle, Disclosure, Frame, Message } from './frame.tsx';
import { useTabs } from './useTabs.ts';

const STEPS = {
  discuss: { title: 'Discuss the draft', text: 'Keep feedback on the artwork in one thread.' },
  show: { title: 'Show the client', text: 'Preview the image and caption the reviewer will see.' },
  check: { title: 'Check the decision', text: 'Open the record and read the approved wording.' },
} as const;
const KEYS = Object.keys(STEPS) as (keyof typeof STEPS)[];

/** Three fixed states to look at. Opening the last one is reading an example, not finishing a review. */
export function Walkthrough() {
  const [step, setStep] = useState<keyof typeof STEPS>('discuss');
  const { tab, panel } = useTabs('walk', KEYS, step, setStep);
  return (
    <div className="split walk">
      <div>
        <div className="steps" role="tablist" aria-label="Steps of a review" aria-orientation="vertical">
          {KEYS.map((key, index) => (
            <button key={key} {...tab(key)}>
              <span className="step-number">{index + 1}</span>
              <span><b>{STEPS[key].title}</b><span className="step-text">{STEPS[key].text}</span></span>
            </button>
          ))}
        </div>
        <a className="onward" href="/demo" data-cta="example:demo">Try the full review<Icon as={ArrowRight} /></a>
      </div>
      <div>
        <Frame label="Sample review, step by step" title={<ChannelTitle />}>
          <div className="stack">
            <div className="panel" {...panel('discuss')}>
              <Message note={MAYA}><Artwork /></Message>
              <Message note={AYAAN} />
              <Message note={ZOE} />
            </div>
            <div className="panel shade" {...panel('show')}><ClientReview item={reviewOf(2)} /></div>
            <div className="panel shade" {...panel('check')}><DecisionCard item={reviewOf(2)} /></div>
          </div>
        </Frame>
        <Disclosure />
      </div>
    </div>
  );
}
