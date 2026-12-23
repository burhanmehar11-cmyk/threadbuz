import { describe, expect, it } from 'vitest';
import { isQuiet } from '../src/lib/time.ts';

const at = (clock: string) => new Date(`2026-05-06T${clock}:00`);
describe('notifications', () => {
  it('knows quiet hours, also past midnight', () => {
    const night = { from: '19:00', to: '08:00' };
    expect(['18:59', '19:00', '23:30', '00:10', '07:59', '08:00'].map((clock) => isQuiet(night, at(clock)))).toEqual([false, true, true, true, true, false]);
    const lunch = { from: '12:00', to: '13:00' };
    expect(['11:59', '12:00', '12:59', '13:00'].map((clock) => isQuiet(lunch, at(clock)))).toEqual([false, true, true, false]);
    expect(isQuiet(null, at('03:00'))).toBe(false);
    expect(isQuiet({ from: '09:00', to: '09:00' }, at('09:00'))).toBe(false);
  });
});
