import type { Member, RoomApp } from '@threadbuz/contracts';
import type { LucideIcon } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from 'react';
import { toggleMarker, togglePrefix, triggerAt, type Edit, type Trigger } from '../lib/compose.ts';
import { EMOJI } from '../lib/emoji.ts';
import { useEscapeLayer } from '../lib/escape.ts';
import { Avatar } from '../ui/Avatar.tsx';
import { AtSign, Bold, CodeXml, Icon, Italic, Link2, List, Strikethrough, Zap } from '../ui/Icon.tsx';

export interface Format {
  icon: LucideIcon;
  label: string;
  keys?: string;
  apply: (text: string, start: number, end: number) => Edit;
}
export const FORMATS: readonly Format[] = [
  { icon: Bold, label: 'Bold', keys: 'b', apply: (t, s, e) => toggleMarker(t, s, e, '**') },
  { icon: Italic, label: 'Italic', keys: 'i', apply: (t, s, e) => toggleMarker(t, s, e, '_') },
  { icon: Strikethrough, label: 'Strikethrough', apply: (t, s, e) => toggleMarker(t, s, e, '~') },
  { icon: CodeXml, label: 'Code', keys: 'e', apply: (t, s, e) => toggleMarker(t, s, e, '`') },
  { icon: List, label: 'Bulleted list', apply: (t, s, e) => togglePrefix(t, s, e, '• ') },
  { icon: Link2, label: 'Link', apply: (t, s, e) => ({ text: `${t.slice(0, s)}https://${t.slice(s, e)}${t.slice(e)}`, start: s + 8, end: s + 8 + (e - s) }) },
];

interface Suggestion {
  id: string;
  insert: string;
  label: string;
  lead: ReactNode;
  detail: string;
}
function suggest(trigger: Trigger, members: readonly Member[], allowEveryone: boolean, apps: readonly RoomApp[]): Suggestion[] {
  const query = trigger.query.toLowerCase();
  if (trigger.kind === 'command') {
    return apps.flatMap(({ id, name, command, hint }) => (command?.startsWith(query) ? [{ id, insert: `/${command} `, label: `/${command}`, lead: <Icon as={Zap} />, detail: hint ? `${hint} · ${name}` : name }] : [])).slice(0, 7);
  }
  if (trigger.kind === 'emoji') {
    return EMOJI.filter(([, names]) => names.split(' ').some((name) => name.startsWith(query))).slice(0, 7)
      .map(([char, names]) => ({ id: char, insert: `${char} `, label: names.split(' ')[0]!, lead: <span aria-hidden="true">{char}</span>, detail: '' }));
  }
  const people = members
    .filter((member) => member.status === 'active' && [...member.displayName.toLowerCase().split(/\s+/), member.displayName.toLowerCase()].some((part) => part.startsWith(query)))
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .slice(0, 7)
    .map((member) => ({ id: member.userId, insert: `@${member.displayName} `, label: member.displayName, lead: <Avatar id={member.userId} name={member.displayName} src={member.avatar} size={26} />, detail: member.company ? `Guest from ${member.company}` : member.title }));
  return allowEveryone && 'channel'.startsWith(query)
    ? [...people, { id: 'channel', insert: '@channel ', label: '@channel', lead: <Icon as={AtSign} />, detail: 'Notify everyone here' }]
    : people;
}

const NO_APPS: readonly RoomApp[] = [];
interface EditorOptions {
  text: string;
  setText: (text: string) => void;
  members: Member[];
  /** Channels can address everyone with @channel. */
  allowEveryone?: boolean | undefined;
  /** Those that answer to a word after a slash. */
  apps?: readonly RoomApp[] | undefined;
  /** Something besides the text that changes the height. */
  layout?: unknown;
  onType?: (() => void) | undefined;
  onSubmit: () => void;
  /** Keys the editor leaves alone. Return true when handled. */
  onKey?: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

/** The text box shared by writing and editing: suggestions, formatting keys, Enter to send and its own height. */
export function useEditor({ text, setText, members, allowEveryone = false, apps = NO_APPS, layout, onType, onSubmit, onKey }: EditorOptions) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [active, setActive] = useState(0);
  const listId = useId();
  const nextSelection = useRef<{ start: number; end: number } | null>(null);
  const suggestions = trigger ? suggest(trigger, members, allowEveryone, apps) : [];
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
  }, [text, layout]);

  const change = (next: string, caret: number) => {
    setText(next);
    setTrigger(triggerAt(next, caret));
    setActive(0);
    if (next.trim()) onType?.();
  };
  const apply = (edit: Edit) => {
    nextSelection.current = edit;
    change(edit.text, edit.end);
    area.current?.focus();
  };
  const format = (item: Format) => apply(item.apply(text, area.current?.selectionStart ?? text.length, area.current?.selectionEnd ?? text.length));
  const insert = (value: string) => {
    const start = area.current?.selectionStart ?? text.length;
    const end = area.current?.selectionEnd ?? text.length;
    apply({ text: text.slice(0, start) + value + text.slice(end), start: start + value.length, end: start + value.length });
  };
  const mention = () => {
    const at = area.current?.selectionStart ?? text.length;
    insert(at > 0 && !/\s/.test(text[at - 1]!) ? ' @' : '@');
  };
  const pick = (index: number) => {
    const choice = suggestions[index];
    if (!choice || !trigger) return;
    const caret = area.current?.selectionStart ?? text.length;
    const position = trigger.from + choice.insert.length;
    apply({ text: text.slice(0, trigger.from) + choice.insert + text.slice(caret), start: position, end: position });
    setTrigger(null);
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
      onSubmit();
      return;
    }
    if (onKey?.(event)) return event.preventDefault();
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
      const item = FORMATS.find((other) => other.keys === event.key.toLowerCase());
      if (item) {
        event.preventDefault();
        format(item);
      }
    }
  };

  const popup = open ? (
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
  ) : null;
  const field: ComponentPropsWithRef<'textarea'> = {
    ref: area,
    rows: 1,
    value: text,
    'aria-autocomplete': 'list',
    'aria-controls': open ? listId : undefined,
    'aria-activedescendant': open ? `${listId}-${active}` : undefined,
    onChange: (event) => change(event.target.value, event.target.selectionStart),
    onSelect: (event) => setTrigger(triggerAt(text, event.currentTarget.selectionStart)),
    onBlur: () => setTrigger(null),
    onKeyDown,
  };
  return { area, field, popup, format, insert, mention, closePopup: () => setTrigger(null) };
}
