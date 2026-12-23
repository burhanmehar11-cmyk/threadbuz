import { useSyncExternalStore } from 'react';
import { setTimeZone } from './time.ts';

/** Appearance choices for this browser. They hold no workspace data. */
export interface Prefs {
  theme: 'light' | 'dark' | 'system';
  density: 'comfortable' | 'compact';
  sidebar: boolean;
  formatBar: boolean;
  timeZone: string | null;
  /** Desktop notifications, their sound, and the hours in which there are none. */
  alerts: boolean;
  sound: boolean;
  quiet: { from: string; to: string } | null;
  /** Days without any, from 0 for Sunday. */
  quietDays: number[];
  /** Whether a lock screen may say who wrote. */
  deviceNames: boolean;
}
const KEY = 'threadbuz.appearance.v1';
const DEFAULTS: Prefs = { theme: 'light', density: 'comfortable', sidebar: true, formatBar: true, timeZone: null, alerts: false, sound: false, quiet: null, quietDays: [], deviceNames: false };

function read(): Prefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) };
  } catch {
    return DEFAULTS;
  }
}

let current = read();
const listeners = new Set<() => void>();
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function apply() {
  const dark = current.theme === 'dark' || (current.theme === 'system' && systemDark.matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#24152e' : '#321542');
  setTimeZone(current.timeZone ?? undefined);
}
apply();
systemDark.addEventListener('change', apply);
window.addEventListener('storage', (event) => {
  if (event.key === KEY) {
    current = read();
    apply();
    listeners.forEach((listener) => listener());
  }
});

export const getPrefs = (): Prefs => current;

export function setPrefs(change: Partial<Prefs>): void {
  current = { ...current, ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Storage can be blocked. The choice still applies to this page.
  }
  apply();
  listeners.forEach((listener) => listener());
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
