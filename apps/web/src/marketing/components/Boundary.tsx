import { EyeOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Icon, LockKeyhole } from '../../ui/Icon.tsx';
import { AYAAN, CAPTIONS, ZOE } from '../demo/sample.ts';
import { Artwork, Avatar, Message } from './frame.tsx';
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

/** Who looks at it, and what is missing there on purpose. */
const Client = () => (
  <>
    <div className="msg"><Avatar who="alex" /><div className="msg-body"><p className="msg-by"><b>Alex</b></p><p>Reads the caption under the picture.</p></div></div>
    <ul className="kept">{['No thread', 'No team notes', 'No other channels'].map((text) => <li key={text}><Icon as={EyeOff} size={15} />{text}</li>)}</ul>
  </>
);

/** The line between them. The selected version crosses it, and a note for the team is stopped. */
const Line = () => (
  <div className="line" aria-hidden="true">
    <span className="line-pass">Version 2</span>
    <span className="line-lock"><Icon as={LockKeyhole} size={22} /></span>
    <span className="line-stay"><Icon as={LockKeyhole} size={13} />Team only</span>
  </div>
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
        <Line />
        {box('client', <><Shared /><Client /></>)}
      </div>
    </div>
  );
}
