import { Dialog } from '../ui/Dialog.tsx';
import { modKey } from './TopBar.tsx';

const SHORTCUTS: readonly (readonly [string, string])[] = [
  ['Search or jump to a conversation', `${modKey} K`],
  ['Send', 'Enter'],
  ['New line', 'Shift Enter'],
  ['Edit your last message', '↑ in an empty box'],
  ['Bold, italic, code', `${modKey} B, I, E`],
  ['From message to message', '↑ ↓'],
  ['Open thread, react, save, pin', 'T, R, A, P'],
  ['Mark unread, edit, delete', 'U, E, Del'],
  ['All message actions', 'Shift F10'],
  ['Close the top panel, menu or thread', 'Esc'],
  ['Hide or show the sidebar', `${modKey} Shift D`],
  ['Previous or next unread conversation', 'Alt Shift ↑ ↓'],
  ['This help', `${modKey} /`],
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Help and shortcuts" onClose={onClose}>
      <dl className="shortcut-list">
        {SHORTCUTS.map(([label, keys]) => (
          <div key={label} style={{ display: 'contents' }}>
            <dt>{label}</dt>
            <dd><kbd>{keys}</kbd></dd>
          </div>
        ))}
      </dl>
      <p className="sub" style={{ marginTop: 18 }}>
        The single letters work while a message has the focus: move into the conversation with Tab, then pick a message with the arrows.
      </p>
      <p className="sub" style={{ marginTop: 8 }}>
        Pictures: choose them with +, drop them on the conversation or paste them. PNG, JPEG and WebP work.
      </p>
      <p className="sub" style={{ marginTop: 8 }}>
        Formatting: **bold**, _italic_, ~strikethrough~, `code`, and lines that start with • or &gt;.
      </p>
    </Dialog>
  );
}
