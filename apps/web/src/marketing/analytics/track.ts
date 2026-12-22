import { sourceGroup } from '../actions.ts';
import type { BrowserEvent, RouteKey, SourceGroup } from '@threadbuz/contracts';

type Report = (event: BrowserEvent) => void;
let report: Report | null = null;

/** Without a reporter every call ends here: nothing is stored, sent or loaded. That is the default. */
export function track(event: BrowserEvent): void {
  try {
    report?.(event);
  } catch {
    // Counting never gets in the way of the page.
  }
}
export const reportTo = (next: Report | null): void => {
  report = next;
};

/** The broad kind of page this visit came from, on this site only. Any other address counts as direct. */
export function arrivedFrom(referrer = document.referrer, origin = location.origin): SourceGroup {
  const from = URL.parse(referrer);
  return from && from.origin === origin ? sourceGroup(from.pathname) : 'direct';
}

/** Counts deliberate clicks on marketing actions. The link itself says what it is, so its address is never read. */
export function trackClicks(route: RouteKey): void {
  const onClick = (event: MouseEvent) => {
    // The second half of a double click isn't a second decision, and a right click only opens a menu.
    if (event.detail > 1 || event.button > 1) return;
    const link = (event.target as Element | null)?.closest<HTMLElement>('[data-cta]');
    const [placement, destination] = link?.dataset.cta?.split(':') ?? [];
    if (placement && destination) track({ name: 'cta_click', route, placement, destination } as BrowserEvent);
  };
  document.addEventListener('click', onClick);
  document.addEventListener('auxclick', onClick);
}
