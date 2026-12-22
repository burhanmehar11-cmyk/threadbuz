import { useMemo, useState } from 'react';
import { EMOJI, QUICK_REACTIONS } from '../lib/emoji.ts';
import { Popover, type Anchor } from './Menu.tsx';

export function EmojiPicker({ anchor, onPick, onClose, label = 'Choose an emoji' }: { anchor: Anchor; onPick: (emoji: string) => void; onClose: () => void; label?: string }) {
  const [query, setQuery] = useState('');
  const found = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? EMOJI.filter(([, names]) => words.every((word) => names.includes(word))) : EMOJI;
  }, [query]);
  const cell = ([emoji, names]: readonly [string, string]) => (
    <button key={emoji} type="button" title={names.split(' ')[0]} aria-label={names.split(' ')[0]?.replaceAll('_', ' ')} onClick={() => onPick(emoji)}>
      {emoji}
    </button>
  );
  return (
    <Popover anchor={anchor} onClose={onClose} label={label} className="emoji-panel">
      <input
        data-autofocus
        className="input"
        type="search"
        placeholder="Search emoji"
        aria-label="Search emoji"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && found[0]) {
            event.preventDefault();
            onPick(found[0][0]);
          }
        }}
      />
      {query ? null : (
        <>
          <h3>Quick reactions</h3>
          <div className="emoji-grid">{EMOJI.filter(([emoji]) => QUICK_REACTIONS.includes(emoji)).map(cell)}</div>
          <h3>All</h3>
        </>
      )}
      <div className="emoji-grid">{found.map(cell)}</div>
      {found.length ? null : <p className="sub" role="status">No emoji match “{query}”.</p>}
    </Popover>
  );
}
