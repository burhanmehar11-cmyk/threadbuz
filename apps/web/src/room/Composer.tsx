import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { LIMITS, type FileRef, type Member } from '@threadbuz/contracts';
import type { LucideIcon } from 'lucide-react';
import { Avatar } from '../ui/Avatar.tsx';
import { IconButton } from '../ui/Button.tsx';
import { EmojiPicker } from '../ui/Emoji.tsx';
import { AtSign, Bold, CodeXml, FileImage, Icon, Italic, Link2, List, Plus, RefreshCw, SendHorizontal, Smile, Strikethrough, Type, X } from '../ui/Icon.tsx';
import type { Anchor } from '../ui/Menu.tsx';
import { useToast } from '../ui/Toast.tsx';
import { mentionedIds, toggleMarker, togglePrefix, triggerAt, type Edit, type Trigger } from '../lib/compose.ts';
import { useDraft } from '../lib/drafts.ts';
import { EMOJI } from '../lib/emoji.ts';
import { useEscapeLayer } from '../lib/escape.ts';
import { setPrefs, usePrefs } from '../lib/prefs.ts';

export interface Outgoing {
  body: string;
  files: FileRef[];
  previews: { name: string; url: string }[];
  mentionIds: string[];
}
export interface ComposerHandle {
  focus: () => void;
  addFiles: (files: File[]) => void;
}

interface PendingFile {
  key: string;
  file: File;
  url: string;
  state: 'uploading' | 'ready' | 'failed';
  progress: number;
  error?: string;
  ref?: FileRef;
}

interface ComposerProps {
  ref?: Ref<ComposerHandle>;
  draftKey: string;
  label: string;
  placeholder: string;
  members: Member[];
  /** Channels can address everyone with @channel. */
  allowEveryone?: boolean;
  autoFocus?: boolean;
  /** Replaces the editor when posting is not possible, with the reason and a way forward. */
  locked?: ReactNode;
  onSend: (message: Outgoing) => void;
  /** Resolves to the stored file. Absent when uploads are unavailable. */
  onUpload?: (file: File, onProgress: (fraction: number) => void) => Promise<FileRef>;
  maxUploadBytes?: number;
  onTyping?: () => void;
  onEditLast?: () => void;
  footer?: ReactNode;
  compactBar?: boolean;
}

const FORMATS: readonly { icon: LucideIcon; label: string; keys?: string; apply: (text: string, start: number, end: number) => Edit }[] = [
  { icon: Bold, label: 'Bold', keys: 'b', apply: (t, s, e) => toggleMarker(t, s, e, '**') },
  { icon: Italic, label: 'Italic', keys: 'i', apply: (t, s, e) => toggleMarker(t, s, e, '_') },
  { icon: Strikethrough, label: 'Strikethrough', apply: (t, s, e) => toggleMarker(t, s, e, '~') },
  { icon: CodeXml, label: 'Code', keys: 'e', apply: (t, s, e) => toggleMarker(t, s, e, '`') },
  { icon: List, label: 'Bulleted list', apply: (t, s, e) => togglePrefix(t, s, e, '• ') },
  { icon: Link2, label: 'Link', apply: (t, s, e) => ({ text: `${t.slice(0, s)}https://${t.slice(s, e)}${t.slice(e)}`, start: s + 8, end: s + 8 + (e - s) }) },
];
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

interface Suggestion {
  id: string;
  insert: string;
  label: string;
  lead: ReactNode;
  detail: string;
}
function suggest(trigger: Trigger, members: readonly Member[], allowEveryone: boolean): Suggestion[] {
  const query = trigger.query.toLowerCase();
  if (trigger.kind === 'emoji') {
    return EMOJI.filter(([, names]) => names.split(' ').some((name) => name.startsWith(query))).slice(0, 7)
      .map(([char, names]) => ({ id: char, insert: `${char} `, label: names.split(' ')[0]!, lead: <span aria-hidden="true">{char}</span>, detail: '' }));
  }
  const people = members
    .filter((member) => member.status === 'active' && [...member.displayName.toLowerCase().split(/\s+/), member.displayName.toLowerCase()].some((part) => part.startsWith(query)))
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .slice(0, 7)
    .map((member) => ({ id: member.userId, insert: `@${member.displayName} `, label: member.displayName, lead: <Avatar id={member.userId} name={member.displayName} src={member.avatar} size={26} />, detail: member.title }));
  return allowEveryone && 'channel'.startsWith(query)
    ? [...people, { id: 'channel', insert: '@channel ', label: '@channel', lead: <Icon as={AtSign} />, detail: 'Notify everyone here' }]
    : people;
}

export function Composer({ ref, ...props }: ComposerProps) {
  const { draftKey, label, placeholder, members, locked, onSend, onUpload, onTyping } = props;
  const [text, setText] = useDraft(draftKey);
  const prefs = usePrefs();
  const toast = useToast();
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [emoji, setEmoji] = useState<Anchor | null>(null);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [active, setActive] = useState(0);
  const listId = useId();
  const limitId = useId();
  const showBar = prefs.formatBar && !props.compactBar;
  const nextSelection = useRef<{ start: number; end: number } | null>(null);

  const suggestions = trigger ? suggest(trigger, members, props.allowEveryone === true) : [];
  const open = trigger !== null && suggestions.length > 0;
  useEscapeLayer(open, () => setTrigger(null), () => area.current);

  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    if (nextSelection.current) {
      element.setSelectionRange(nextSelection.current.start, nextSelection.current.end);
      nextSelection.current = null;
    }
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, window.innerHeight * 0.4)}px`;
  }, [text, showBar]);

  useEffect(() => {
    if (props.autoFocus && !window.matchMedia('(pointer: coarse)').matches) area.current?.focus();
  }, [draftKey, props.autoFocus]);

  // Attachments belong to one conversation. Moving away drops uploads that were not sent.
  const held = useRef<PendingFile[]>([]);
  useEffect(() => {
    held.current = files;
  }, [files]);
  useEffect(() => () => {
    held.current.forEach((item) => URL.revokeObjectURL(item.url));
    setFiles([]);
  }, [draftKey]);

  const upload = (item: PendingFile) => {
    if (!onUpload) return;
    const patch = (change: Partial<PendingFile>) => setFiles((list) => list.map((other) => (other.key === item.key ? { ...other, ...change } : other)));
    patch({ state: 'uploading', progress: 0, error: undefined });
    onUpload(item.file, (progress) => patch({ progress })).then(
      (ref) => patch({ state: 'ready', ref }),
      (error: unknown) => patch({ state: 'failed', error: error instanceof Error ? error.message : 'Upload failed.' }),
    );
  };

  const addFiles = (incoming: File[]) => {
    if (!onUpload || locked) return;
    const limit = props.maxUploadBytes ?? 10_485_760;
    for (const file of incoming) {
      if (!IMAGE_TYPES.includes(file.type)) {
        toast(`${file.name || 'That file'} isn’t supported. Use PNG, JPEG or WebP.`, { tone: 'error' });
        continue;
      }
      if (file.size > limit) {
        toast(`${file.name} is larger than ${Math.floor(limit / 1_048_576)} MB.`, { tone: 'error' });
        continue;
      }
      if (files.length >= LIMITS.filesPerMessage) {
        toast(`Attach up to ${LIMITS.filesPerMessage} images per message.`, { tone: 'error' });
        break;
      }
      const item: PendingFile = { key: crypto.randomUUID(), file, url: URL.createObjectURL(file), state: 'uploading', progress: 0 };
      setFiles((list) => [...list, item]);
      upload(item);
    }
    area.current?.focus();
  };
  useImperativeHandle(ref, () => ({ focus: () => area.current?.focus(), addFiles }));

  const change = (next: string, caret: number) => {
    setText(next);
    setTrigger(triggerAt(next, caret));
    setActive(0);
    if (next.trim()) onTyping?.();
  };
  const applyEdit = (edit: Edit) => {
    nextSelection.current = edit;
    change(edit.text, edit.end);
    area.current?.focus();
  };
  const insertText = (value: string) => {
    const element = area.current;
    const start = element?.selectionStart ?? text.length;
    const end = element?.selectionEnd ?? text.length;
    applyEdit({ text: text.slice(0, start) + value + text.slice(end), start: start + value.length, end: start + value.length });
  };
  const pick = (index: number) => {
    const choice = suggestions[index];
    if (!choice || !trigger) return;
    const caret = area.current?.selectionStart ?? text.length;
    const position = trigger.from + choice.insert.length;
    applyEdit({ text: text.slice(0, trigger.from) + choice.insert + text.slice(caret), start: position, end: position });
    setTrigger(null);
  };

  const body = text.trim();
  const over = body.length > LIMITS.messageChars;
  const uploading = files.some((file) => file.state === 'uploading');
  const ready = files.filter((file) => file.state === 'ready');
  const canSend = !over && !uploading && !files.some((file) => file.state === 'failed') && (body.length > 0 || ready.length > 0);

  const send = () => {
    if (!canSend) return;
    onSend({
      body,
      files: ready.map((file) => file.ref!),
      previews: ready.map((file) => ({ name: file.file.name, url: file.url })),
      mentionIds: mentionedIds(body, members),
    });
    // The sent copy shows these until the stored image arrives.
    const urls = ready.map((file) => file.url);
    window.setTimeout(() => urls.forEach((url) => URL.revokeObjectURL(url)), 120_000);
    held.current = [];
    setFiles([]);
    setText('');
    setTrigger(null);
    area.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter confirms an input-method candidate first. 229 covers browsers that clear isComposing early.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((index) => (index + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        pick(active);
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      send();
      return;
    }
    if (event.key === 'ArrowUp' && !text && !files.length && props.onEditLast) {
      event.preventDefault();
      props.onEditLast();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const format = FORMATS.find((item) => item.keys === event.key.toLowerCase());
      if (format) {
        event.preventDefault();
        applyEdit(format.apply(text, event.currentTarget.selectionStart, event.currentTarget.selectionEnd));
      }
    }
  };

  if (locked) return (
    <>
      <div className="composer locked">{locked}</div>
      <div className="composer-foot">{props.footer}</div>
    </>
  );

  return (
    <>
      <div
        className="composer"
        onDragOver={(event) => {
          if (onUpload && event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          addFiles([...event.dataTransfer.files]);
        }}
      >
        {open ? (
          <div className="suggest" role="listbox" id={listId} aria-label={trigger.kind === 'mention' ? 'People' : 'Emoji'}>
            {suggestions.map((item, index) => (
              <button
                key={item.id}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                className="option"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => pick(index)}
                onPointerMove={() => setActive(index)}
              >
                {item.lead}
                <span className="truncate">{item.label}</span>
                {item.detail ? <span className="detail truncate">{item.detail}</span> : null}
              </button>
            ))}
          </div>
        ) : null}
        {showBar ? (
          <div className="bar format" role="toolbar" aria-label="Formatting">
            {FORMATS.map((format) => (
              <IconButton
                key={format.label}
                icon={format.icon}
                label={format.label}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => applyEdit(format.apply(text, area.current?.selectionStart ?? text.length, area.current?.selectionEnd ?? text.length))}
              />
            ))}
          </div>
        ) : null}
        <textarea
          ref={area}
          rows={1}
          aria-label={label}
          placeholder={placeholder}
          value={text}
          aria-autocomplete="list"
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          aria-describedby={over ? limitId : undefined}
          aria-invalid={over || undefined}
          enterKeyHint="send"
          onChange={(event) => change(event.target.value, event.target.selectionStart)}
          onSelect={(event) => setTrigger(triggerAt(text, event.currentTarget.selectionStart))}
          onBlur={() => setTrigger(null)}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            const pasted = [...event.clipboardData.files];
            if (pasted.length) {
              event.preventDefault();
              addFiles(pasted);
            }
          }}
        />
        {files.length ? (
          <div className="attachments">
            {files.map((file) => (
              <div key={file.key} className={`attachment ${file.state}`}>
                <img src={file.url} alt="" />
                <span className="truncate">
                  <span className="truncate">{file.file.name}</span>
                  <br />
                  <small role="status">{file.state === 'uploading' ? `Uploading ${Math.round(file.progress * 100)}%` : file.state === 'failed' ? file.error : 'Ready'}</small>
                </span>
                {file.state === 'failed' ? <IconButton icon={RefreshCw} size={14} label={`Retry ${file.file.name}`} style={{ right: 26 }} onClick={() => upload(file)} /> : null}
                <IconButton
                  icon={X}
                  size={14}
                  label={`Remove ${file.file.name}`}
                  onClick={() => {
                    URL.revokeObjectURL(file.url);
                    setFiles((list) => list.filter((other) => other.key !== file.key));
                  }}
                />
              </div>
            ))}
          </div>
        ) : null}
        <div className="bar">
          {onUpload ? (
            <>
              <IconButton icon={Plus} className="attach" label="Attach image" onClick={() => picker.current?.click()} />
              <input
                ref={picker}
                type="file"
                hidden
                multiple
                accept={IMAGE_TYPES.join(',')}
                aria-label="Attach image"
                onChange={(event) => {
                  addFiles([...(event.target.files ?? [])]);
                  event.target.value = '';
                }}
              />
            </>
          ) : (
            <IconButton icon={FileImage} className="attach" label="Attachments are unavailable" disabled />
          )}
          {props.compactBar ? null : <IconButton icon={Type} label={showBar ? 'Hide formatting' : 'Show formatting'} active={showBar} aria-pressed={showBar} onClick={() => setPrefs({ formatBar: !prefs.formatBar })} />}
          <IconButton icon={Smile} label="Emoji" aria-haspopup="dialog" onClick={(event) => setEmoji({ element: event.currentTarget })} />
          <IconButton
            icon={AtSign}
            label="Mention someone"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              const at = area.current?.selectionStart ?? text.length;
              insertText(at > 0 && !/\s/.test(text[at - 1]!) ? ' @' : '@');
            }}
          />
          <button type="button" className="send" aria-label="Send" title="Send" disabled={!canSend} onClick={send}>
            <Icon as={SendHorizontal} />
          </button>
        </div>
      </div>
      <div className="composer-foot">
        {body.length > LIMITS.messageChars - 400 ? (
          <span id={limitId} className={over ? 'over' : ''} role="status">
            {over ? `${body.length - LIMITS.messageChars} characters over the ${LIMITS.messageChars} limit` : `${LIMITS.messageChars - body.length} characters left`}
          </span>
        ) : props.footer}
      </div>
      {emoji ? (
        <EmojiPicker
          anchor={emoji}
          label="Insert an emoji"
          onClose={() => setEmoji(null)}
          onPick={(value) => {
            setEmoji(null);
            insertText(value);
          }}
        />
      ) : null}
    </>
  );
}
