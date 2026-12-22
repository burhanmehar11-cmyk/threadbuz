import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PresenceRows, type PresenceStore } from '../src/realtime/presence.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** A database that applies a change when its answer arrives, which can be in another order than it was asked. */
function database(delay: () => number = () => 0, fails: () => boolean = () => false) {
  const rows = new Map<string, boolean>();
  const calls: string[] = [];
  const answer = async (apply: () => void) => {
    await new Promise((resolve) => setTimeout(resolve, delay()));
    if (fails()) throw new Error('connection lost');
    apply();
  };
  const store: PresenceStore = {
    set: (_, userId, active) => (calls.push(`${userId} ${active}`), answer(() => void (active === null ? rows.delete(userId) : rows.set(userId, active)))),
    extend: () => (calls.push('extend'), answer(() => undefined)),
    clear: () => (calls.push('clear'), answer(() => rows.clear())),
  };
  return { rows, calls, present: new PresenceRows(store) };
}

it('writes one change at a time and skips what is already outdated', async () => {
  const { rows, calls, present } = database(() => 100);
  present.update('w', 'maya', true);
  for (const active of [false, true, false]) present.update('w', 'maya', active);
  await pass(1000);
  expect(calls).toEqual(['maya true', 'maya false']);
  expect(rows).toEqual(new Map([['maya', false]]));
  present.update('w', 'maya', false);
  expect(calls).toHaveLength(2);
});

it('treats a reload as staying and a closed tab as leaving', async () => {
  const { rows, calls, present } = database();
  present.update('w', 'maya', true);
  present.update('w', 'maya', null);
  await pass(3000);
  present.update('w', 'maya', true);
  await pass(10_000);
  expect(calls).toEqual(['maya true']);
  present.update('w', 'maya', null);
  await pass(3900);
  expect(rows.size).toBe(1);
  await pass(200);
  expect(rows.size).toBe(0);
  // Nobody was here, so there is nothing to remove.
  present.update('w', 'zoe', null);
  await pass(5000);
  expect(calls).toEqual(['maya true', 'maya null']);
});

it('repeats a failed change with the next beat', async () => {
  let down = true;
  const { rows, calls, present } = database(() => 10, () => down);
  present.update('w', 'maya', true);
  await pass(100);
  down = false;
  await Promise.all([present.beat(), pass(100)]);
  expect(calls).toEqual(['maya true', 'maya true', 'extend']);
  expect(rows.get('maya')).toBe(true);
  await Promise.all([present.beat(), pass(100)]);
  expect(calls.slice(3)).toEqual(['extend']);
});

it('writes everybody again when the rows may be gone', async () => {
  const { rows, calls, present } = database();
  present.update('w', 'maya', true);
  present.update('w', 'zoe', false);
  await pass(10);
  rows.clear();
  present.renew();
  await pass(10);
  expect(rows).toEqual(new Map([['maya', true], ['zoe', false]]));
  // The process slept longer than a row lives.
  rows.clear();
  vi.setSystemTime(Date.now() + 3_600_000);
  calls.length = 0;
  await Promise.all([present.beat(), pass(10)]);
  expect(calls).toEqual(['maya true', 'zoe false', 'extend']);
});

it('stops only after the changes under way, and leaves nobody behind', async () => {
  const { rows, calls, present } = database(() => 100);
  present.update('w', 'maya', true);
  const closed = present.close();
  present.update('w', 'zoe', true);
  await pass(1000);
  await closed;
  expect(calls).toEqual(['maya true', 'clear']);
  expect(rows.size).toBe(0);
});

it('always ends with what was said last, whatever the database does', async () => {
  for (let seed = 1; seed <= 300; seed++) {
    let state = seed;
    const random = () => ((state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
    let rough = true;
    const { rows, present } = database(() => random() * 400, () => rough && random() < 0.2);
    const last = new Map<string, boolean | null>();
    for (let step = 0; step < 40; step++) {
      const who = random() < 0.5 ? 'maya' : 'zoe';
      const active = [true, false, null][Math.floor(random() * 3)]!;
      present.update('w', who, active);
      last.set(who, active);
      if (random() < 0.1) void present.beat().catch(() => undefined);
      if (random() < 0.05) present.renew();
      await pass(random() * 500);
    }
    rough = false;
    await pass(10_000);
    void present.beat();
    await pass(10_000);
    expect(rows, `seed ${seed}`).toEqual(new Map([...last].filter((entry): entry is [string, boolean] => entry[1] !== null)));
  }
});
