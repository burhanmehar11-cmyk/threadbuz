import { useEffect, useId, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { LIMITS, type FileRef, type Member } from '@threadbuz/contracts';
import { IconButton } from '../ui/Button.tsx';
import { EmojiPicker } from '../ui/Emoji.tsx';
import { AtSign, FileImage, Icon, Plus, RefreshCw, SendHorizontal, Smile, Type, X } from '../ui/Icon.tsx';
import type { Anchor } from '../ui/Menu.tsx';
import { useToast } from '../ui/Toast.tsx';
import { mentionedIds } from '../lib/compose.ts';
import { useDraft } from '../lib/drafts.ts';
import { setPrefs, usePrefs } from '../lib/prefs.ts';
import { FORMATS, useEditor } from './editor.tsx';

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

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function Composer({ ref, ...props }: ComposerProps) {
  const { draftKey, label, placeholder, members, locked, onSend, onUpload, onTyping } = props;
  const [text, setText] = useDraft(draftKey);
  const prefs = usePrefs();
  const toast = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const [emoji, setEmoji] = useState<Anchor | null>(null);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const limitId = useId();
  const showBar = prefs.formatBar && !props.compactBar;
  const { area, field, popup, format, insert, mention, closePopup } = useEditor({
    text,
    setText,
    members,
    allowEveryone: props.allowEveryone,
    layout: showBar,
    onType: onTyping,
    onSubmit: () => send(),
    onKey: (event) => {
      if (event.key !== 'ArrowUp' || text || files.length || !props.onEditLast) return false;
      props.onEditLast();
      return true;
    },
  });

  useEffect(() => {
    if (props.autoFocus && !window.matchMedia('(pointer: coarse)').matches) area.current?.focus();
  }, [area, draftKey, props.autoFocus]);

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
    closePopup();
    area.current?.focus();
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
        {popup}
        {showBar ? (
          <div className="bar format" role="toolbar" aria-label="Formatting">
            {FORMATS.map((item) => (
              <IconButton key={item.label} icon={item.icon} label={item.label} onPointerDown={(event) => event.preventDefault()} onClick={() => format(item)} />
            ))}
          </div>
        ) : null}
        <textarea
          {...field}
          aria-label={label}
          placeholder={placeholder}
          aria-describedby={over ? limitId : undefined}
          aria-invalid={over || undefined}
          enterKeyHint="send"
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
          <IconButton icon={AtSign} label="Mention someone" onPointerDown={(event) => event.preventDefault()} onClick={mention} />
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
            insert(value);
          }}
        />
      ) : null}
    </>
  );
}
