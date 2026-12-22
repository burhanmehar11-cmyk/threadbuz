import type { Member } from '@threadbuz/contracts';
import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Avatar } from './Avatar.tsx';
import { Check, Icon } from './Icon.tsx';

const matches = (member: Member, query: string) => `${member.displayName} ${member.title}`.toLowerCase().includes(query);

interface PeoplePickerProps {
  people: Member[];
  label: string;
  /** Ticked people. Without it, choosing someone acts at once. */
  chosen?: ReadonlySet<string>;
  onPick: (member: Member) => void;
  empty?: ReactNode;
  autoFocus?: boolean;
}

/** A filter box over a list of people, usable with the arrow keys alone. */
export function PeoplePicker({ people, label, chosen, onPick, empty = 'Nobody matches.', autoFocus }: PeoplePickerProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const found = useMemo(() => people.filter((member) => matches(member, query.trim().toLowerCase())).sort((a, b) => a.displayName.localeCompare(b.displayName)), [people, query]);
  const index = Math.min(active, found.length - 1);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % Math.max(1, found.length);
      setActive(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && found[index]) {
      event.preventDefault();
      onPick(found[index]);
    }
  };
  return (
    <div className="picker">
      <input
        className="input"
        role="combobox"
        aria-label={label}
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={found[index] ? `${listId}-${index}` : undefined}
        aria-autocomplete="list"
        placeholder="Type a name"
        value={query}
        data-autofocus={autoFocus || undefined}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <div role="listbox" id={listId} aria-label={label} aria-multiselectable={chosen ? true : undefined} className="option-list">
        {found.map((member, position) => (
          <button key={member.userId} id={`${listId}-${position}`} type="button" role="option" tabIndex={-1} className={`option ${position === index ? 'active' : ''}`} aria-selected={chosen ? chosen.has(member.userId) : position === index} onClick={() => onPick(member)} onPointerMove={() => setActive(position)}>
            <Avatar id={member.userId} name={member.displayName} src={member.avatar} size={30} />
            <span className="truncate">{member.displayName}</span>
            {member.title ? <span className="detail truncate">{member.title}</span> : null}
            {chosen?.has(member.userId) ? <span className={member.title ? '' : 'detail'}><Icon as={Check} size={17} /></span> : null}
          </button>
        ))}
        {found.length ? null : <p className="sub picker-empty">{empty}</p>}
      </div>
    </div>
  );
}
