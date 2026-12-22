import { describe, expect, it } from 'vitest';
import type { Member } from '@threadbuz/contracts';
import { mentionedIds, toggleMarker, togglePrefix, triggerAt } from '../src/lib/compose.ts';

const member = (userId: string, displayName: string) => ({ userId, displayName, status: 'active' }) as Member;

describe('formatting buttons', () => {
  it('wraps and unwraps a selection', () => {
    const on = toggleMarker('make it bold', 8, 12, '**');
    expect(on).toEqual({ text: 'make it **bold**', start: 10, end: 14 });
    expect(toggleMarker(on.text, on.start, on.end, '**')).toEqual({ text: 'make it bold', start: 8, end: 12 });
  });
  it('adds and removes a list prefix on each selected line', () => {
    const on = togglePrefix('a\nb\nc', 0, 3, '• ');
    expect(on.text).toBe('• a\n• b\nc');
    expect(togglePrefix(on.text, 0, on.end, '• ').text).toBe('a\nb\nc');
  });
});

describe('suggestions', () => {
  it.each([
    ['hello @may', 'mention', 'may'],
    ['@', 'mention', ''],
    ['(@Zoe W', 'mention', 'Zoe W'],
    ['nice :fir', 'emoji', 'fir'],
  ])('%j opens %s', (text, kind, query) => expect(triggerAt(text, text.length)).toMatchObject({ kind, query }));
  it.each(['mail me@example', 'time 10:30', ': )', 'a:smile', '@maya\nnext'])('%j opens nothing', (text) => expect(triggerAt(text, text.length)).toBeNull());
});

it('finds mentioned people once and prefers the full name', () => {
  const people = [member('1', 'Ann'), member('2', 'Ann Lee'), member('3', 'Bo')];
  expect(mentionedIds('@Ann Lee, @Ann Lee and @Bo.', people).sort()).toEqual(['2', '3']);
  expect(mentionedIds('x@Bo @Bob', people)).toEqual([]);
});
