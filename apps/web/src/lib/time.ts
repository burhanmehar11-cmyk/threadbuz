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

export const clock = (iso: string) => format('clock', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
export const fullDate = (iso: string) => format('full', { dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso));
export const shortDate = (iso: string) => format('short', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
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
