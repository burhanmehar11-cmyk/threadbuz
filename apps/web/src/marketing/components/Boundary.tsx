import { useState, type ReactNode } from 'react';
import { AYAAN, CAPTIONS, ZOE } from '../demo/sample.ts';
import { Artwork, Message } from './frame.tsx';
import { useMedia } from './useMedia.ts';
import { useTabs } from './useTabs.ts';

const SIDES = { team: 'Inside the team', client: 'Sent for review' } as const;
const KEYS = ['team', 'client'] as const;

/** The part both sides see, drawn the same way on each. */
const Shared = () => (
  <figure className="shared">
    <Artwork />
    <figcaption><b>Version 2</b>{CAPTIONS[2]}</figcaption>
  </figure>
);

/** Both views next to each other, or one at a time behind tabs on a phone. */
export function Boundary() {
  const [side, setSide] = useState<(typeof KEYS)[number]>('team');
  const { tab, panel } = useTabs('sides', KEYS, side, setSide);
  const phone = useMedia('(max-width: 767px)');
  const box = (key: (typeof KEYS)[number], children: ReactNode) => {
    const { role, ...rest } = panel(key);
    return (
      <div className={`side ${key}`} {...rest} role={phone ? role : 'group'}>
        <h3 className="side-title">{SIDES[key]}</h3>
        {children}
      </div>
    );
  };
  return (
    <div className="sides">
      <div className="switch phone-only" role="tablist" aria-label="View">
        {KEYS.map((key) => <button key={key} {...tab(key)}>{SIDES[key]}</button>)}
      </div>
      <div className="sides-body">
        {box('team', <><Shared /><Message note={AYAAN} /><Message note={ZOE} /></>)}
        {box('client', <Shared />)}
      </div>
    </div>
  );
}
