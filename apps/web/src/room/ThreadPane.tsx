import type { ReactNode } from 'react';
import { IconButton } from '../ui/Button.tsx';
import { X } from '../ui/Icon.tsx';
import { useEscapeLayer } from '../lib/escape.ts';

export function ThreadPane({ roomLabel, onClose, children }: { roomLabel: string; onClose: () => void; children: ReactNode }) {
  useEscapeLayer(true, onClose);
  return (
    <aside className="thread surface" aria-label={`Thread in ${roomLabel}`}>
      <header className="thread-head">
        <h2>Thread</h2>
        <small className="truncate">{roomLabel}</small>
        <span className="push" />
        <IconButton icon={X} label="Close thread" onClick={onClose} />
      </header>
      {children}
    </aside>
  );
}
