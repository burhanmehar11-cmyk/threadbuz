import { ArrowRight as Next, ArrowLeft as Back, CircleHelp, Hash, LockKeyhole, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import mark from '../../../../../brand/ThreadBuz.svg';
import { AtSign, Bell, Bold, Bookmark, ClipboardCheck, Ellipsis, File, House, Icon, Italic, List, MessageCircle, MessageSquareText, MessagesSquare, PenLine, Pin, Search, SendHorizontal, Smile, Star } from '../../ui/Icon.tsx';
import { CHANNEL, PEOPLE, WORKSPACE, type PersonKey } from '../demo/sample.ts';
import { Avatar } from './frame.tsx';

const RAIL = [[House, 'Home'], [MessagesSquare, 'DMs'], [Bell, 'Activity'], [File, 'Files'], [Bookmark, 'Later'], [Ellipsis, 'More']] as const;
const LINKS = [[MessageSquareText, 'Threads'], [PenLine, 'Drafts'], [ClipboardCheck, 'All reviews']] as const;
const TABS = [[MessageCircle, 'Messages'], [File, 'Files'], [Pin, 'Pins'], [ClipboardCheck, 'Reviews']] as const;
const FORMAT = [Bold, Italic, List, AtSign, Smile] as const;

/** Channels of the sample studio. A number stands for unread messages, a lock for a private channel. */
const CHANNELS: readonly { name: string; unread?: number; locked?: true }[] = [
  { name: 'general' }, { name: CHANNEL }, { name: 'halden-packaging', unread: 3 }, { name: 'tidewater-website' }, { name: 'mono-lineup', locked: true }, { name: 'design' },
];

/**
 * The real workspace, drawn with the same parts and colours. Only the conversation can be read and used. Everything around
 * it is scenery, so it stays out of the keyboard order and away from screen readers.
 */
export function Workspace({ label, channel = CHANNEL, dark, bare, tools, typing, children }: {
  label: string;
  channel?: string;
  dark?: boolean;
  /** Only the conversation, as on a phone. */
  bare?: boolean;
  tools?: ReactNode;
  /** Who is writing. The line has its place even when it is empty. */
  typing?: PersonKey | null;
  children: ReactNode;
}) {
  return (
    <div className={dark ? 'app dark' : 'app'} role="group" aria-label={label}>
      {!bare && <Surroundings channel={channel} />}
      <div className="app-main">
        <div className="app-head">
          <p className="app-title"><span className="app-star"><Icon as={bare ? Back : Star} size={15} /></span><Icon as={Hash} size={18} /><span>{channel}</span></p>
          {tools}
          {!bare && <span className="app-people" aria-hidden="true"><Avatar who="maya" /><Avatar who="ayaan" /><Avatar who="zoe" />3</span>}
        </div>
        {!bare && <div className="app-tabs" aria-hidden="true">{TABS.map(([icon, name], index) => <span key={name} className={index === 0 ? 'on' : undefined}><Icon as={icon} size={14} />{name}</span>)}</div>}
        <div className="app-flow">{children}</div>
        <p className="app-typing" aria-hidden="true">{typing && <><i /><i /><i />{PEOPLE[typing].name} is typing</>}</p>
        <div className="app-write" aria-hidden="true">
          <span>Message #{channel}</span>
          <span className="app-tools">{FORMAT.map((icon, index) => <Icon key={index} as={icon} size={16} />)}<i><Icon as={SendHorizontal} size={16} /></i></span>
        </div>
      </div>
    </div>
  );
}

const Surroundings = ({ channel }: { channel: string }) => (
  <>
    <div className="app-top" aria-hidden="true">
      <span className="app-mark"><img src={mark} width={22} height={22} alt="" />ThreadBuz</span>
      <span className="app-moves"><Icon as={Back} size={16} /><Icon as={Next} size={16} /></span>
      <span className="app-search"><Icon as={Search} size={14} />Search {WORKSPACE}<kbd>Ctrl K</kbd></span>
      <Icon as={CircleHelp} size={16} />
    </div>
    <div className="app-rail" aria-hidden="true">
      <span className="app-studio">NS</span>
      {RAIL.map(([icon, name], index) => <span key={name} className={index === 0 ? 'on' : undefined}><i><Icon as={icon} size={17} /></i>{name}</span>)}
      <span className="app-me"><Avatar who="maya" /></span>
    </div>
    <div className="app-side" aria-hidden="true">
      <p className="app-space">{WORKSPACE}</p>
      {LINKS.map(([icon, name]) => <p key={name} className="app-row"><Icon as={icon} size={15} />{name}</p>)}
      <p className="app-group">Channels<Icon as={Plus} size={14} /></p>
      {CHANNELS.map(({ name, unread, locked }) => (
        <p key={name} className={name === channel ? 'app-row on' : unread ? 'app-row new' : 'app-row'}><Icon as={locked ? LockKeyhole : Hash} size={15} />{name}{unread && name !== channel ? <b>{unread}</b> : null}</p>
      ))}
      <p className="app-group">Direct messages<Icon as={Plus} size={14} /></p>
      {(['ayaan', 'zoe'] as const).map((who) => <p key={who} className="app-row"><span className="app-who"><Avatar who={who} /></span>{PEOPLE[who].name}</p>)}
    </div>
  </>
);
