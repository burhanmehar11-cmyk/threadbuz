/** All timestamps are stored in UTC and shown in the viewer's chosen or detected time zone. */
let zone: string | undefined;
let cache = new Map<string, Intl.DateTimeFormat>();

export function setTimeZone(timeZone: string | undefined): void {
  if (timeZone === zone) return;
  zone = timeZone;
  cache = new Map();
}

function format(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let formatter = cache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(undefined, { ...options, timeZone: zone });
    cache.set(key, formatter);
  }
  return formatter;
}

const clockFormat = () => format('clock', { hour: 'numeric', minute: '2-digit' });
export const clock = (iso: string) => clockFormat().format(new Date(iso));
/** Without AM or PM, for the narrow column in front of a message. */
export const clockFace = (iso: string) => clockFormat().formatToParts(new Date(iso)).map((part) => (part.type === 'dayPeriod' ? '' : part.value)).join('').trim();
/** The day alone, for something that lasts until its end. */
export const dateOf = (iso: string) => format('date', { dateStyle: 'medium' }).format(new Date(iso));
export const fullDate = (iso: string) => format('full', { dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso));
export const shortDate = (iso: string) => format('short', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
/** A day in a calendar, such as a deadline: the same everywhere. */
export const calendarDay = (day: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
const dayFormat = () => format('day', { year: 'numeric', month: '2-digit', day: '2-digit' });

export const dayKey = (date: Date) => dayFormat().format(date);

export function dayLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const key = dayKey(date);
  if (key === dayKey(now)) return 'Today';
  if (key === dayKey(new Date(now.getTime() - 86_400_000))) return 'Yesterday';
  const recent = now.getTime() - date.getTime() < 300 * 86_400_000;
  return format(recent ? 'dayRecent' : 'dayOld', recent
    ? { weekday: 'long', month: 'long', day: 'numeric' }
    : { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(date);
}

/** "9:12 AM" today, "Dec 21, 9:12 AM" otherwise. */
export function when(iso: string, now = new Date()): string {
  return dayKey(new Date(iso)) === dayKey(now) ? clock(iso) : `${format('md', { month: 'short', day: 'numeric' }).format(new Date(iso))}, ${clock(iso)}`;
}

/** What a clock shows elsewhere. */
export function localTime(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone }).format(now);
  } catch {
    return '';
  }
}

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
/** Quiet hours may go past midnight. */
export function isQuiet(quiet: { from: string; to: string } | null, now = new Date(), days: readonly number[] = []): boolean {
  if (days.includes(now.getDay())) return true;
  if (!quiet || quiet.from === quiet.to) return false;
  const [at, from, to] = [now.getHours() * 60 + now.getMinutes(), minutes(quiet.from), minutes(quiet.to)];
  return from < to ? at >= from && at < to : at >= from || at < to;
}
