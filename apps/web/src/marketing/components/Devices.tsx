import { useState } from 'react';
import { Icon, Moon, Sun } from '../../ui/Icon.tsx';
import halden from '../art/halden.svg';
import type { Note } from '../demo/sample.ts';
import { Message } from './frame.tsx';
import { Workspace } from './Workspace.tsx';

const CHANNEL = 'halden-packaging';
const NOTES: readonly Note[] = [
  { from: 'zoe', text: 'Both coffee bags are ready to look at.' },
  { from: 'ayaan', text: 'The green one reads best from a distance.' },
  { from: 'maya', text: 'Then the label is settled. I’ll tell the printer.' },
];
const Talk = () => (
  <div className="flow">
    {NOTES.map((note, index) => (
      <div key={note.from} className="say"><div><Message note={note}>{index === 0 && <img className="art" src={halden} width={960} height={540} alt="" loading="lazy" decoding="async" />}</Message></div></div>
    ))}
  </div>
);

/** One conversation on two screens, in the look the visitor picks. */
export function Devices() {
  const [dark, setDark] = useState(true);
  return (
    <div className={dark ? 'devices night' : 'devices'}>
      <div className="switch needs-js" role="group" aria-label="Look">
        <button type="button" aria-pressed={!dark} onClick={() => setDark(false)}><Icon as={Sun} size={16} />Light</button>
        <button type="button" aria-pressed={dark} onClick={() => setDark(true)}><Icon as={Moon} size={16} />Dark</button>
      </div>
      <div className="screens">
        <div className="laptop"><div className="laptop-lid"><Workspace label="Sample channel on a computer" channel={CHANNEL} dark={dark}><Talk /></Workspace></div><i /></div>
        <div className="handset" aria-hidden="true"><Workspace label="Sample channel on a phone" channel={CHANNEL} dark={dark} bare><Talk /></Workspace></div>
      </div>
    </div>
  );
}
