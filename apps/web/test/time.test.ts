import { afterEach, expect, it } from 'vitest';
import { clock, clockFace, dayKey, dayLabel, setTimeZone } from '../src/lib/time.ts';

afterEach(() => setTimeZone(undefined));

it('groups by the viewer’s day, not the UTC day', () => {
  const late = '2026-12-22T20:30:00.000Z';
  setTimeZone('Asia/Karachi');
  expect(dayKey(new Date(late))).toContain('23');
  setTimeZone('America/New_York');
  expect(dayKey(new Date(late))).toContain('22');
});
it('names today and yesterday in the chosen zone', () => {
  setTimeZone('Asia/Karachi');
  const now = new Date('2026-12-22T19:30:00.000Z'); // 00:30 on the 23rd in Karachi
  expect(dayLabel('2026-12-22T19:10:00.000Z', now)).toBe('Today');
  expect(dayLabel('2026-12-22T18:50:00.000Z', now)).toBe('Yesterday');
});
it('shows the local clock', () => {
  setTimeZone('UTC');
  expect(clock('2026-12-22T09:05:00.000Z')).toMatch(/9:05/);
  expect(clockFace('2026-12-22T21:05:00.000Z')).toMatch(/^(?:9|21):05$/);
});
