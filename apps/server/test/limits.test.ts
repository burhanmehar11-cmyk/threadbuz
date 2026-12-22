import { describe, expect, it } from 'vitest';
import { AppError } from '../src/lib/errors.ts';
import { createLimiter } from '../src/lib/limits.ts';

const refusal = (work: () => void): AppError | null => {
  try {
    work();
    return null;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
};

describe('the limit inside one process', () => {
  it('lets exactly as many through as it says, and tells how long to wait', () => {
    const limiter = createLimiter();
    const ask = (now: number) => refusal(() => limiter.take('maya', 3, 10_000, now));
    expect([0, 100, 200].map(ask)).toEqual([null, null, null]);
    expect(ask(300)).toMatchObject({ code: 'rate_limited', retryAfter: 10 });
    expect(ask(9_500)).toMatchObject({ code: 'rate_limited', retryAfter: 1 });
    // Being refused does not make the wait longer.
    expect([10_000, 10_001, 10_002].map(ask)).toEqual([null, null, null]);
    expect(ask(10_003)?.code).toBe('rate_limited');
  });
  it('counts everybody for themselves', () => {
    const limiter = createLimiter();
    for (let n = 0; n < 5; n++) refusal(() => limiter.take('noisy', 1, 1000, 0));
    expect(refusal(() => limiter.take('quiet', 1, 1000, 0))).toBeNull();
  });
  it('forgets the oldest first when somebody makes up names, so its memory stays bounded', () => {
    const limiter = createLimiter(100);
    limiter.take('first', 1, 60_000, 0);
    for (let n = 0; n < 1000; n++) limiter.take(`made up ${n}`, 1, 60_000, 1);
    // Still counted: the most recent ones. Forgotten: those from the beginning.
    expect(refusal(() => limiter.take('made up 999', 1, 60_000, 2))?.code).toBe('rate_limited');
    expect(refusal(() => limiter.take('made up 920', 1, 60_000, 2))?.code).toBe('rate_limited');
    expect(refusal(() => limiter.take('first', 1, 60_000, 2))).toBeNull();
    expect(refusal(() => limiter.take('made up 0', 1, 60_000, 2))).toBeNull();
  });
});
