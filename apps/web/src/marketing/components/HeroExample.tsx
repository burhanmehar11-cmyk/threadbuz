import { useState } from 'react';
import { ClientReview } from '../demo/ClientReview.tsx';
import { AYAAN, MAYA, reviewOf } from '../demo/sample.ts';
import { Artwork, ChannelTitle, Frame, Message } from './frame.tsx';
import { useTabs } from './useTabs.ts';

const VIEWS = ['team', 'client'] as const;

/** The first thing a visitor can try: the same draft as the team and as the client see it. */
export function HeroExample() {
  const [view, setView] = useState<(typeof VIEWS)[number]>('team');
  const { tab, panel } = useTabs('hero', VIEWS, view, setView);
  return (
    <Frame
      sidebar
      label="Sample campaign"
      title={<ChannelTitle />}
      tools={(
        <div className="switch" role="tablist" aria-label="View">
          <button {...tab('team')}>Team view</button>
          <button {...tab('client')}>Client view</button>
        </div>
      )}
    >
      <div className="stack">
        <div className="panel" {...panel('team')}>
          <Message note={MAYA}><Artwork eager /></Message>
          <Message note={AYAAN} />
        </div>
        <div className="panel shade" {...panel('client')}><ClientReview item={reviewOf(1)} /></div>
      </div>
    </Frame>
  );
}
