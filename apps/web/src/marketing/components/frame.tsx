import { Hash } from 'lucide-react';
import type { ReactNode } from 'react';
import { Icon, LockKeyhole } from '../../ui/Icon.tsx';
import { ART, CHANNEL, PEOPLE, WORKSPACE, type Note, type PersonKey } from '../demo/sample.ts';

export const DISCLOSURE = 'Interactive preview · Sample data only.';
/** Says what an example is, next to the example. */
export const Disclosure = ({ children }: { children?: ReactNode }) => <p className="disclosure">{DISCLOSURE}{children}</p>;

export function Avatar({ who }: { who: PersonKey }) {
  const { initials, tint } = PEOPLE[who];
  return <span className={`face t${tint}`} aria-hidden="true">{initials}</span>;
}

export function Message({ note, children }: { note: Note; children?: ReactNode }) {
  return (
    <div className={note.internal ? 'msg internal' : 'msg'}>
      <Avatar who={note.from} />
      <div className="msg-body">
        <p className="msg-by"><b>{PEOPLE[note.from].name}</b>{note.internal && <span className="tag"><Icon as={LockKeyhole} size={13} />Team only</span>}</p>
        <p>{note.text}</p>
        {children}
      </div>
    </div>
  );
}

/** The sample artwork. Dimensions are set, so nothing moves when it arrives. */
export const Artwork = ({ eager }: { eager?: boolean }) => (
  <img className="art" src={ART.src} width={ART.width} height={ART.height} alt={ART.alt} decoding="async" {...(eager ? { fetchPriority: 'high' as const } : { loading: 'lazy' as const })} />
);

const CHANNELS = ['general', CHANNEL, 'design'];
/** A picture of the sidebar. Nothing in it can be used, so it stays out of the keyboard order and screen readers. */
const Sidebar = ({ current }: { current: string }) => (
  <div className="frame-side" aria-hidden="true">
    <p className="frame-space">{WORKSPACE}</p>
    <p className="frame-group">Channels</p>
    {CHANNELS.map((name) => <p key={name} className={name === current ? 'frame-row on' : 'frame-row'}><Hash size={15} />{name}</p>)}
    <p className="frame-group">Direct messages</p>
    {(['maya', 'ayaan', 'zoe'] as const).map((who) => <p key={who} className="frame-row"><Avatar who={who} />{PEOPLE[who].name}</p>)}
  </div>
);

/** The workspace around an example. Narrow screens drop the sidebar and keep the channel title. */
export function Frame({ title, tools, sidebar, children, label }: { title: ReactNode; tools?: ReactNode; sidebar?: boolean; children: ReactNode; label: string }) {
  return (
    <div className={sidebar ? 'frame with-side' : 'frame'} role="group" aria-label={label}>
      {sidebar && <Sidebar current={CHANNEL} />}
      <div className="frame-main">
        <div className="frame-head"><p className="frame-title">{title}</p>{tools}</div>
        {children}
      </div>
    </div>
  );
}
export const ChannelTitle = ({ name = CHANNEL }: { name?: string }) => <><Icon as={Hash} size={18} /><span>{name}</span></>;
