import { useRef, useState } from 'react';
import { track } from '../analytics/track.ts';

/** Six checks, kept in memory only and printable without an address or an account. */
export function Checklist({ items }: { items: string[] }) {
  const [checked, setChecked] = useState<readonly number[]>([]);
  const counted = useRef(false);
  const toggle = (index: number) => {
    const next = checked.includes(index) ? checked.filter((item) => item !== index) : [...checked, index];
    setChecked(next);
    if (next.length === items.length && !counted.current) {
      counted.current = true;
      track({ name: 'checklist_complete', checklist: 'client_approval' });
    }
  };
  return (
    <div className="checklist">
      <ul>
        {items.map((item, index) => (
          <li key={item}>
            <label>
              <input type="checkbox" autoComplete="off" checked={checked.includes(index)} onChange={() => toggle(index)} />
              <span>{item}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="checklist-count" role="status">{checked.length} of {items.length} checked</p>
      <div className="actions needs-js">
        <button type="button" className="btn primary" onClick={() => window.print()}>Print or save as PDF</button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setChecked([]);
            counted.current = false;
          }}
        >
          Reset checklist
        </button>
      </div>
    </div>
  );
}
