import type { Message } from '@threadbuz/contracts';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { messageOf } from '../../../data/api.ts';
import { excerptOf } from '../../../lib/activity.ts';
import { REVIEW_TONE } from '../../../lib/reviews.ts';
import { fullDate, when } from '../../../lib/time.ts';
import { authorOf, isGroup, useWorkspaceView, type WorkspaceView } from '../../../lib/view.ts';
import { Avatar } from '../../../ui/Avatar.tsx';
import { Button } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { Check, Icon, PenLine } from '../../../ui/Icon.tsx';

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      <span className="push" />
      {children}
    </header>
  );
}

export const Loading = ({ label }: { label: string }) => <div className="empty"><span className="spinner" role="status" aria-label={label} /></div>;

export function Failed({ icon, title, error, onRetry }: { icon: LucideIcon; title: string; error: unknown; onRetry: () => void }) {
  return <Empty icon={icon} title={title} action={<Button onClick={onRetry}>Try again</Button>}>{messageOf(error)}</Empty>;
}

interface Choice<Id extends string> {
  id: Id;
  label: string;
  count?: number;
}
export function Choices<Id extends string>({ label, options, value, onChoose }: { label: string; options: readonly Choice<Id>[]; value: Id; onChoose: (id: Id) => void }) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map(({ id, label: name, count }) => (
        <button key={id} type="button" className="chip" aria-pressed={id === value} onClick={() => onChoose(id)}>{name}{count ? <> <span>{count}</span></> : null}</button>
      ))}
    </div>
  );
}

/** Where a message stands, within a sentence. */
export function placeOf(view: WorkspaceView, roomId: string): string {
  const room = view.rooms.find((item) => item.id === roomId);
  if (!room) return 'a conversation';
  return room.kind !== 'dm' ? `#${room.name}` : isGroup(room) ? 'a group message' : room.peerId === view.me.userId ? 'your own notes' : 'a direct message';
}

/** Whoever wrote a message, or what a client decided. */
export function Portrait({ message, size = 36 }: { message: Message; size?: number }) {
  const view = useWorkspaceView();
  if (message.notice) return <Decision outcome={message.notice.outcome} size={size} />;
  const person = authorOf(view, message);
  return <Avatar id={message.importedFrom ?? message.senderId} name={person.displayName} src={person.avatar} size={size} />;
}
export function Decision({ outcome, size = 36 }: { outcome: 'approved' | 'changes_requested'; size?: number }) {
  return <span className={`event-mark ${REVIEW_TONE[outcome]}`} style={{ width: size, height: size }}><Icon as={outcome === 'approved' ? Check : PenLine} size={size * 0.5} /></span>;
}

interface EntryProps {
  picture: ReactNode;
  /** What this is, in one line. */
  lead: ReactNode;
  at: string | null;
  text: ReactNode;
  /** A line below the text. */
  note?: ReactNode;
  unread?: boolean;
  onOpen: () => void;
  /** Buttons beside it. */
  tools?: ReactNode;
}
/** One line of a list that leads to a message. */
export function Entry({ picture, lead, at, text, note, unread, onOpen, tools }: EntryProps) {
  return (
    <li className={`entry ${unread ? 'unread' : ''}`}>
      <button type="button" className="entry-open" onClick={onOpen}>
        {picture}
        <span className="entry-what">
          <span className="entry-top">
            <span className="entry-lead">{unread ? <span className="sr-only">Unread: </span> : null}{lead}</span>
            {at ? <time dateTime={at} title={fullDate(at)}>{when(at)}</time> : null}
          </span>
          {text ? <span className="entry-text" dir="auto">{text}</span> : null}
          {note ? <span className="entry-note">{note}</span> : null}
        </span>
      </button>
      {tools ? <span className="entry-tools">{tools}</span> : null}
    </li>
  );
}

/** A message with its author, for lists that show who said what. */
export function MessageEntry({ message, text, note, tools, onOpen, place = true }: { message: Message; text?: ReactNode; note?: ReactNode; tools?: ReactNode; onOpen: () => void; place?: boolean }) {
  const view = useWorkspaceView();
  const { displayName } = authorOf(view, message);
  return (
    <Entry
      picture={<Portrait message={message} />}
      lead={<>{message.notice ? <b>Client review</b> : <b>{displayName}</b>}{place ? <> in {placeOf(view, message.roomId)}</> : null}</>}
      at={message.createdAt}
      text={text ?? excerptOf(message)}
      note={note}
      onOpen={onOpen}
      tools={tools}
    />
  );
}
