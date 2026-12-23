import { useEffect, useId, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { LIMITS, PICTURE_TYPES, type FileRef, type Member, type RoomApp } from '@threadbuz/contracts';
import { commandIn } from '../data/apps.ts';
import type { Attachment, Attachments } from '../data/attachments.ts';
import { IconButton } from '../ui/Button.tsx';
import { EmojiPicker } from '../ui/Emoji.tsx';
import { AtSign, Clock, Icon, Mic, Plus, RefreshCw, SendHorizontal, Smile, Type, X } from '../ui/Icon.tsx';
import type { Anchor } from '../ui/Menu.tsx';
import { named } from '../lib/compose.ts';
import { useDraft } from '../lib/drafts.ts';
import { fileSize } from '../lib/files.ts';
import { setPrefs, usePrefs } from '../lib/prefs.ts';
import { useStore } from '../lib/store.ts';
import { canRecord, isSound, Recorder } from './Sound.tsx';
import { FORMATS, useEditor } from './editor.tsx';

export interface Outgoing {
  body: string;
  files: FileRef[];
  mentionIds: string[];
  mentionEveryone: boolean;
}
export interface ComposerHandle {
  focus: () => void;
  addFiles: (files: File[]) => void;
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
  /** Those that answer to a word after a slash, and what happens when somebody uses one. */
  apps?: readonly RoomApp[] | undefined;
  onCommand?: ((call: { command: string; text: string }, text: string) => void) | undefined;
  /** Asks when to send it. `done` empties the box. */
  onLater?: (message: Outgoing, done: () => void) => void;
  attachments: Attachments;
  onTyping?: () => void;
  onEditLast?: () => void;
  footer?: ReactNode;
  compactBar?: boolean;
}

const stateOf = ({ state, progress, smaller, error, ref }: Attachment) =>
  state === 'failed' ? error : state === 'uploading' ? (progress < 1 ? `Uploading ${Math.round(progress * 100)}%` : 'Checking…') : smaller ? 'Made smaller to fit' : fileSize(ref!.bytes);
/** Some programs put a picture of the text beside the text they copy. Then the text is what was meant. */
function picturesIn(clipboard: DataTransfer): File[] {
  const files = [...clipboard.files];
  const text = clipboard.getData('text/plain').trim();
  return !text || files.some((file) => file.name === text) ? files : [];
}

export function Composer({ ref, ...props }: ComposerProps) {
  const { draftKey, label, placeholder, members, locked, onSend, attachments, onTyping } = props;
  const [text, setText] = useDraft(draftKey);
  const prefs = usePrefs();
  const picker = useRef<HTMLInputElement>(null);
  const [emoji, setEmoji] = useState<Anchor | null>(null);
  /** Why some of the last files weren't taken. */
  const [problems, setProblems] = useState<string[]>([]);
  const [recording, setRecording] = useState(false);
  const { items: files } = useStore(attachments);
  const limitId = useId();
  const showBar = prefs.formatBar && !props.compactBar;
  const { area, field, popup, format, insert, mention, closePopup } = useEditor({
    text,
    setText,
    members,
    allowEveryone: props.allowEveryone,
    apps: props.apps,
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

  const addFiles = (incoming: File[]) => {
    if (locked) return;
    setProblems(attachments.add(incoming));
    area.current?.focus();
  };
  useImperativeHandle(ref, () => ({ focus: () => area.current?.focus(), addFiles }));

  const body = text.trim();
  const over = body.length > LIMITS.messageChars;
  const canSend = !over && files.every((file) => file.state === 'ready') && (body.length > 0 || files.length > 0);

  const send = () => {
    if (!canSend) return;
    const call = files.length || !props.onCommand ? null : commandIn(body, props.apps ?? []);
    if (call) props.onCommand!(call, body);
    else onSend({ body, files: attachments.take(), ...named(body, members) });
    setText('');
    setProblems([]);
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
      <div className="composer">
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
            const pasted = picturesIn(event.clipboardData);
            if (pasted.length) {
              event.preventDefault();
              addFiles(pasted);
            }
          }}
        />
        {files.length ? (
          <ul className="attachments" aria-label="Attached pictures">
            {files.map((file) => (
              <li key={file.key} className={`attachment ${file.state}`}>
                {isSound({ mime: file.file.type }) ? <Icon as={Mic} size={20} /> : <img src={file.url} alt="" />}
                <span className="facts">
                  <span className="truncate">{file.file.name}</span>
                  <small role={file.state === 'failed' ? 'alert' : undefined}>{stateOf(file)}</small>
                </span>
                {file.state === 'failed' ? <IconButton icon={RefreshCw} size={14} label={`Try ${file.file.name} again`} onClick={() => attachments.retry(file.key)} /> : null}
                <IconButton
                  icon={X}
                  size={14}
                  label={`Remove ${file.file.name}`}
                  onClick={() => {
                    attachments.remove(file.key);
                    area.current?.focus();
                  }}
                />
                {file.state === 'uploading' ? <span className="progress" style={{ transform: `scaleX(${file.progress})` }} /> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {problems.length ? (
          <div className="problems">
            <ul role="alert">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
            <IconButton
              icon={X}
              size={14}
              label="Dismiss"
              onClick={() => {
                setProblems([]);
                area.current?.focus();
              }}
            />
          </div>
        ) : null}
        {recording ? <Recorder onDone={(file) => addFiles([file])} onProblem={(text) => setProblems([text])} onClose={() => setRecording(false)} /> : null}
        <div className="bar">
          <IconButton icon={Plus} className="attach" label="Attach pictures" onClick={() => picker.current?.click()} />
          <input
            ref={picker}
            type="file"
            hidden
            multiple
            accept={PICTURE_TYPES.join(',')}
            onChange={(event) => {
              addFiles([...(event.target.files ?? [])]);
              event.target.value = '';
            }}
          />
          {props.compactBar ? null : <IconButton icon={Type} label={showBar ? 'Hide formatting' : 'Show formatting'} active={showBar} aria-pressed={showBar} onClick={() => setPrefs({ formatBar: !prefs.formatBar })} />}
          <IconButton icon={Smile} label="Emoji" aria-haspopup="dialog" onClick={(event) => setEmoji({ element: event.currentTarget })} />
          <IconButton icon={AtSign} label="Mention someone" onPointerDown={(event) => event.preventDefault()} onClick={mention} />
          {canRecord() ? <IconButton icon={Mic} label="Record a voice message" disabled={recording} onClick={() => setRecording(true)} /> : null}
          {props.onLater ? <IconButton icon={Clock} className="later" label={files.length ? 'Pictures can’t be sent later yet' : 'Send later'} disabled={!canSend || files.length > 0} onClick={() => props.onLater!({ body, files: [], ...named(body, members) }, () => setText(''))} /> : null}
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
