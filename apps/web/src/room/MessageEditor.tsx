import { LIMITS, type Member } from '@threadbuz/contracts';
import { useEffect, useRef, useState } from 'react';
import { mentionedIds } from '../lib/compose.ts';
import { useEscapeLayer } from '../lib/escape.ts';
import type { TimelineMessage } from '../lib/view.ts';
import { Button } from '../ui/Button.tsx';
import { useEditor } from './editor.tsx';

interface MessageEditorProps {
  message: TimelineMessage;
  members: Member[];
  allowEveryone?: boolean;
  /** Rejects with a message for the person. The text stays in the box. */
  onSave: (body: string, mentionIds: string[], revision: number) => Promise<void>;
  onClose: () => void;
}

export function MessageEditor({ message, members, allowEveryone, onSave, onClose }: MessageEditorProps) {
  const box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(message.body);
  // The version this edit started from. Saving over a newer one is refused by the server.
  const [revision] = useState(message.revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const body = text.trim();
  const over = body.length > LIMITS.messageChars;
  const empty = !body && !message.files.length;
  const save = async () => {
    if (busy || empty || over) return;
    if (body === message.body) return onClose();
    setBusy(true);
    setError(null);
    try {
      await onSave(body, mentionedIds(body, members), revision);
      onClose();
    } catch (failure) {
      setBusy(false);
      setError(failure instanceof Error ? failure.message : 'Couldn’t save. Try again.');
    }
  };
  const { area, field, popup } = useEditor({ text, setText, members, allowEveryone, onSubmit: () => void save() });
  useEscapeLayer(true, onClose, () => box.current);
  useEffect(() => {
    const element = area.current;
    element?.focus();
    element?.setSelectionRange(element.value.length, element.value.length);
    element?.scrollIntoView({ block: 'nearest' });
  }, [area]);
  return (
    <div className="edit" ref={box}>
      <div className="composer">
        {popup}
        <textarea {...field} aria-label="Edit message" aria-invalid={over || undefined} enterKeyHint="done" />
      </div>
      {error || over ? <p className="form-error" role="alert">{error ?? `${body.length - LIMITS.messageChars} characters over the ${LIMITS.messageChars} limit`}</p> : null}
      <div className="edit-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={empty || over} onClick={() => void save()}>Save</Button>
        <small className="keys">Esc to cancel, Enter to save</small>
      </div>
    </div>
  );
}
