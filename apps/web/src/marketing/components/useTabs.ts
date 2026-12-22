import type { KeyboardEvent } from 'react';

const STEP: Record<string, 1 | -1> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * Keyboard and screen-reader behaviour of a set of tabs. Every panel stays in the page: an unselected one is invisible
 * but keeps its place, so choosing another tab never moves what is below.
 */
export function useTabs<K extends string>(id: string, keys: readonly K[], selected: K, select: (key: K) => void) {
  const onKeyDown = (event: KeyboardEvent) => {
    const step = STEP[event.key];
    const next = event.key === 'Home' ? keys[0] : event.key === 'End' ? keys.at(-1) : step ? keys.at((keys.indexOf(selected) + step) % keys.length) : undefined;
    if (!next) return;
    event.preventDefault();
    select(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };
  return {
    tab: (key: K) => ({
      id: `${id}-tab-${key}`,
      type: 'button' as const,
      role: 'tab',
      'aria-selected': key === selected,
      'aria-controls': `${id}-panel-${key}`,
      tabIndex: key === selected ? 0 : -1,
      onClick: () => select(key),
      onKeyDown,
    }),
    panel: (key: K) => ({ id: `${id}-panel-${key}`, role: 'tabpanel', 'aria-labelledby': `${id}-tab-${key}`, 'data-off': key === selected ? undefined : true }),
  };
}
