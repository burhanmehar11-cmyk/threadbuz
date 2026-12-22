import { useRef, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { Icon, Search, X } from '../../ui/Icon.tsx';
import { DecisionCard } from '../demo/ClientReview.tsx';
import { AYAAN, CAPTIONS, CHANNEL, MAYA, PEOPLE, reviewOf, ZOE, type Note } from '../demo/sample.ts';
import { Artwork, Message } from './frame.tsx';
import { useTabs } from './useTabs.ts';

const THREAD = [MAYA, AYAAN, ZOE];
const DIRECT: Note = { from: 'maya', text: 'Is the launch still on Friday?' };
interface Hit { id: string; note: Note; place: string; around: Note[] }
const MESSAGES: Hit[] = [
  ...THREAD.map((note) => ({ id: note.from, note, place: `#${CHANNEL}`, around: THREAD })),
  { id: 'direct', note: DIRECT, place: 'Direct message', around: [DIRECT] },
];
const DECISION = { title: 'Sola citrus launch · Version 2 approved', text: CAPTIONS[2] };

const matches = (query: string, ...texts: string[]) => texts.some((text) => text.toLocaleLowerCase('en').includes(query));
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** Filters the sample campaign in the page. Nothing typed here leaves it. */
export function SearchExample() {
  const [text, setText] = useState('Friday');
  const [kind, setKind] = useState<'messages' | 'decisions'>('messages');
  const [opened, setOpened] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const query = text.trim().toLocaleLowerCase('en');
  const messages = query ? MESSAGES.filter((hit) => matches(query, hit.note.text, hit.place, PEOPLE[hit.note.from].name)) : [];
  const decisions = query && matches(query, DECISION.title, DECISION.text) ? 1 : 0;
  const { tab, panel } = useTabs('search', ['messages', 'decisions'], kind, setKind);
  const type = (next: string) => {
    setText(next);
    setOpened(null);
  };
  const toggle = (id: string) => setOpened(opened === id ? null : id);
  const summary = !query ? 'Type a word you remember, such as Friday.' : messages.length + decisions === 0 ? 'No sample matches. Try Friday or Sola.' : `${plural(messages.length, 'message')} and ${plural(decisions, 'decision')} found`;
  const none = (what: string) => <p className="quiet">No {what} match this word.</p>;

  return (
    <div className="frame search-example" role="group" aria-label="Sample search">
      <form
        className="search-form"
        role="search"
        onSubmit={(event) => event.preventDefault()}
      >
        <label htmlFor="sample-search">Search the sample campaign</label>
        <div className="search-field">
          <Icon as={Search} />
          <input ref={field} id="sample-search" type="text" value={text} maxLength={60} autoComplete="off" enterKeyHint="search" onChange={(event) => type(event.target.value)} />
          {text !== '' && (
            <button
              type="button"
              className="text-button"
              aria-label="Clear search"
              onClick={() => {
                type('');
                field.current?.focus();
              }}
            >
              <span className="wide-only">Clear search</span>
              <span className="phone-only"><Icon as={X} size={20} /></span>
            </button>
          )}
        </div>
        <p className="hint">Suggested: <button type="button" className="chip" onClick={() => type('Friday')}>Friday</button></p>
      </form>
      <div className="switch" role="tablist" aria-label="Kind of result">
        <button {...tab('messages')}>Messages</button>
        <button {...tab('decisions')}>Decisions</button>
      </div>
      <p className="search-count" role="status">{summary}</p>
      <div className="stack">
        <div {...panel('messages')} className="results">
          {query && !messages.length && decisions > 0 ? none('messages') : null}
          <ul>
            {messages.map(({ id, note, place, around }) => (
              <li key={id}>
                <button type="button" className="result" aria-expanded={opened === id} onClick={() => toggle(id)}>
                  <b>{PEOPLE[note.from].name} · {place}</b><span>{note.text}</span>
                </button>
                {opened === id && <div className="context">{around.map((item) => <Message key={item.from} note={item}>{item === MAYA && <Artwork />}</Message>)}</div>}
              </li>
            ))}
          </ul>
        </div>
        <div {...panel('decisions')} className="results">
          {query && !decisions && messages.length > 0 ? none('decisions') : null}
          {decisions > 0 && (
            <ul>
              <li>
                <button type="button" className="result" aria-expanded={opened === 'decision'} onClick={() => toggle('decision')}>
                  <b><Icon as={ClipboardCheck} size={16} />{DECISION.title}</b><span>{DECISION.text}</span>
                </button>
                {opened === 'decision' && <div className="context"><DecisionCard item={reviewOf(2)} /></div>}
              </li>
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
