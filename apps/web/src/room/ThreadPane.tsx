import type { ReactNode } from 'react';
import { IconButton } from '../ui/Button.tsx';
import { Bell, BellOff, X } from '../ui/Icon.tsx';
import { useEscapeLayer } from '../lib/escape.ts';

interface ThreadPaneProps {
  roomLabel: string;
  /** Whether new replies are reported to this person. */
  following?: boolean;
  onFollow?: (following: boolean) => void;
  onClose: () => void;
  children: ReactNode;
}
export function ThreadPane({ roomLabel, following = false, onFollow, onClose, children }: ThreadPaneProps) {
  useEscapeLayer(true, onClose);
  return (
    <aside className="thread surface" aria-label={`Thread in ${roomLabel}`}>
      <header className="thread-head">
        <h2>Thread</h2>
        <small className="truncate">{roomLabel}</small>
        <span className="push" />
        {onFollow ? <IconButton icon={following ? Bell : BellOff} label={following ? 'You hear about new replies. Turn off' : 'Tell me about new replies'} onClick={() => onFollow(!following)} /> : null}
        <IconButton icon={X} label="Close thread" onClick={onClose} />
      </header>
      {children}
    </aside>
  );
}
