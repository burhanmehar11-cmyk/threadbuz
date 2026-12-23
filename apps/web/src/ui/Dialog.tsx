import { useId, type ReactNode } from 'react';
import { IconButton } from './Button.tsx';
import { X } from './Icon.tsx';
import { useModal } from './modal.ts';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** Turn off for a dialog that must be answered. */
  dismissable?: boolean;
}

export function Dialog({ title, onClose, children, wide, dismissable = true }: DialogProps) {
  const modal = useModal(dismissable ? onClose : null);
  const titleId = useId();
  return (
    <dialog
      {...modal}
      className={`modal surface ${wide ? 'wide' : ''}`}
      aria-labelledby={titleId}
      onMouseDown={(event) => {
        if (dismissable && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal-body">
        <header className="modal-head">
          <h2 id={titleId}>{title}</h2>
          {dismissable ? <IconButton icon={X} label="Close" onClick={onClose} /> : null}
        </header>
        {children}
      </div>
    </dialog>
  );
}
