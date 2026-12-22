import { describe, expect, it } from 'vitest';
import { Rest } from '../src/lib/rest.ts';

const MINUTE = 60_000;
/** Steps once per second, as the workspace does, and notes what happens in which minute. */
function run(rest: Rest, minutes: number, active: (minute: number) => boolean) {
  const seen: [string, number][] = [];
  for (let now = 0; now <= minutes * MINUTE; now += 1000) {
    const step = rest.step(now, active(now / MINUTE));
    if (step !== 'stay') seen.push([step, now / MINUTE]);
  }
  return seen;
}

describe('hanging up while nobody is there', () => {
  it('never happens where open connections cost nothing', () => {
    expect(run(new Rest(0), 24 * 60, () => false)).toEqual([]);
  });
  it('starts when nobody has been active for as long as the server says', () => {
    const rest = new Rest(0);
    rest.after = 5 * MINUTE;
    expect(run(rest, 12, (minute) => minute < 3)).toEqual([['rest', expect.closeTo(8, 1)]]);
    expect(rest.resting).toBe(true);
  });
  it('waits as long as one colleague is still active', () => {
    const rest = new Rest(0);
    rest.after = 5 * MINUTE;
    expect(run(rest, 480, () => true)).toEqual([]);
  });
  it('looks for news less and less often', () => {
    const rest = new Rest(0);
    rest.after = 5 * MINUTE;
    // A night of twelve hours needs five looks.
    expect(run(rest, 720, () => false).map(([step, minute]) => [step, Math.round(minute)])).toEqual([['rest', 5], ['look', 20], ['look', 50], ['look', 110], ['look', 230], ['look', 470]]);
  });
  it('ends with the first movement, and starts over the next time', () => {
    const rest = new Rest(0);
    rest.after = 5 * MINUTE;
    const back = (minute: number) => minute >= 60 && minute < 61;
    expect(run(rest, 85, back).map(([step, minute]) => [step, Math.round(minute)])).toEqual([['rest', 5], ['look', 20], ['look', 50], ['wake', 60], ['rest', 66], ['look', 81]]);
  });
  it('is over at once when the clock jumps, as after closing a laptop', () => {
    const rest = new Rest(0);
    rest.after = 5 * MINUTE;
    expect(rest.step(9 * 60 * MINUTE, false)).toBe('rest');
    expect(rest.step(9 * 60 * MINUTE + 10, true)).toBe('wake');
    expect(rest.step(9 * 60 * MINUTE + 20, false)).toBe('stay');
  });
});
