/** Small pictures for the opening page, made of the same parts as the workspace. They repeat what the text beside them says. */
import { CircleCheck, Hash, LockKeyhole, Search } from 'lucide-react';
import { Fragment } from 'react';
import { Icon } from '../../ui/Icon.tsx';
import { Artwork, Avatar, Message } from '../components/frame.tsx';
import { CAPTIONS } from '../demo/sample.ts';

const ROWS = [
  ['sola-launch', 'halden-packaging', 'tidewater-website', 'design', 'mono-tickets', 'sola-captions', 'new-business', 'halden-shop'],
  ['general', 'tidewater-photos', 'mono-poster', 'client-feedback', 'halden-labels', 'sola-social', 'studio-ideas', 'tidewater-launch'],
];
const FACES = ['maya', 'ayaan', 'zoe', 'alex', 'noor', 'leo'] as const;
/** Channels and people of an invented studio drifting by. Each row exists twice, so that it can run without a visible seam. */
export const River = () => (
  <div className="river" aria-hidden="true">
    {ROWS.map((names, row) => (
      <div key={row} className="river-row">
        {[...names, ...names].map((name, index) => {
          const place = index % names.length;
          return (
            <Fragment key={index}>
              <span className={`tint-${(place + row * 3) % 6}`}><Icon as={Hash} size={18} />{name}</span>
              {place % 2 === row && <Avatar who={FACES[((place >> 1) + row * 3) % FACES.length]!} />}
            </Fragment>
          );
        })}
      </div>
    ))}
  </div>
);

export const ChannelsScene = () => (
  <div className="mini mini-channels" aria-hidden="true">
    <div className="mini-side">
      <p>Channels</p>
      <ul>
        <li><Icon as={Hash} size={16} />halden-packaging</li>
        <li><Icon as={Hash} size={16} />sola-launch<b>2</b></li>
        <li><Icon as={Hash} size={16} />tidewater-website</li>
        <li><Icon as={LockKeyhole} size={15} />mono-lineup</li>
      </ul>
    </div>
    <div className="mini-chat">
      <div className="pop d1"><Message note={{ from: 'ayaan', text: 'Where’s the launch brief?' }} /></div>
      <div className="pop d3"><Message note={{ from: 'maya', text: 'In the channel topic. We go live on Friday.' }} /></div>
    </div>
  </div>
);

export const ThreadScene = () => (
  <div className="mini mini-thread" aria-hidden="true">
    <Message note={{ from: 'maya', text: 'The Friday caption is ready.' }}>
      <p className="mini-replies"><Avatar who="ayaan" /><Avatar who="zoe" />2 replies</p>
    </Message>
    <div className="mini-answers">
      <div className="pop d2"><Message note={{ from: 'ayaan', text: 'Reads well on a phone.' }} /></div>
      <div className="pop d4"><Message note={{ from: 'zoe', text: 'Agreed. Let’s use this one.' }} /></div>
    </div>
  </div>
);

export const ApprovalScene = () => (
  <div className="mini mini-approval" aria-hidden="true">
    <div className="ticket old"><Artwork /><p><b>Version 1</b><span>Changes requested</span></p></div>
    <div className="ticket new"><Artwork /><p><b>Version 2</b><span>{CAPTIONS[2]}</span></p><i className="stamp"><Icon as={CircleCheck} size={18} />Approved</i></div>
  </div>
);

export const SearchScene = () => (
  <div className="mini mini-search" aria-hidden="true">
    <p className="mini-field"><Icon as={Search} size={18} /><span className="typed">{[...'Friday'].map((letter, index) => <i key={index}>{letter}</i>)}</span></p>
    <div className="pop d5 mini-hit"><Avatar who="ayaan" /><p><b>Ayaan · #sola-launch</b><mark>Friday</mark> works. Please add the day.</p></div>
    <div className="pop d6 mini-hit"><span className="mini-icon"><Icon as={CircleCheck} size={18} /></span><p><b>Version 2 approved</b>Sola arrives <mark>Friday</mark>.</p></div>
  </div>
);
