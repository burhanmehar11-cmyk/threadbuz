import { Hash } from 'lucide-react';
import { useState } from 'react';
import { ArrowLeft, Icon } from '../../ui/Icon.tsx';
import type { Note } from '../demo/sample.ts';
import { Avatar, ChannelTitle, Message } from './frame.tsx';

type Channel = 'sola-launch' | 'design';
const NOTES: Record<Channel | 'maya', Note> = {
  'sola-launch': { from: 'maya', text: 'The artwork is ready for review.' },
  design: { from: 'zoe', text: 'Can we crop the image for mobile?' },
  maya: { from: 'maya', text: 'Is the launch still on Friday?' },
};
const CHANNELS: Channel[] = ['sola-launch', 'design'];

export function ChannelsExample() {
  const [channel, setChannel] = useState<Channel>('sola-launch');
  const [direct, setDirect] = useState(false);
  const place = direct ? 'maya' : channel;
  const open = (next: Channel) => {
    setChannel(next);
    setDirect(false);
  };
  return (
    <div className="frame places" role="group" aria-label="Sample conversations">
      <div className="places-list">
        <p className="frame-group" id="places-channels">Channels</p>
        <ul aria-labelledby="places-channels">
          {CHANNELS.map((name) => (
            <li key={name}><button type="button" className="frame-row" aria-current={place === name ? 'true' : undefined} onClick={() => open(name)}><Icon as={Hash} size={16} />{name}</button></li>
          ))}
        </ul>
        <p className="frame-group" id="places-directs">Direct messages</p>
        <ul aria-labelledby="places-directs">
          <li><button type="button" className="frame-row" aria-current={direct ? 'true' : undefined} onClick={() => setDirect(true)}><Avatar who="maya" />Maya</button></li>
        </ul>
      </div>
      <div className="frame-main">
        <div className="frame-head">
          <p className="frame-title" role="status">{direct ? <><Avatar who="maya" /><span>Maya</span></> : <ChannelTitle name={channel} />}</p>
          {direct && <button type="button" className="text-button" onClick={() => setDirect(false)}><Icon as={ArrowLeft} size={16} />Back to #{channel}</button>}
        </div>
        <div className="panel"><Message key={place} note={NOTES[place]} /></div>
      </div>
    </div>
  );
}
