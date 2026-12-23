import { describe, expect, it } from 'vitest';
import type { Member } from '@threadbuz/contracts';
import { mentionsIn, named, toggleMarker, togglePrefix, triggerAt } from '../src/lib/compose.ts';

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

describe('whom a text names', () => {
  const people = [member('1', 'Ann'), member('2', 'Ann Lee'), member('3', 'Bo')];
  it('finds people once and prefers the full name', () => {
    expect(named('@Ann Lee, @Ann Lee and @Bo.', people)).toEqual({ mentionIds: ['2', '3'], mentionEveryone: false });
    expect(named('x@Bo @Bob me@Bo.example', people).mentionIds).toEqual([]);
  });
  it('looks into emphasis, lists and quotes, but not into code', () => {
    expect(named('**ask @Bo** about it\n> @Ann said\n• @Ann Lee', people).mentionIds).toEqual(['1', '2', '3']);
    expect(named('Type `@Bo`\n```\n@Ann @channel\n```', people)).toEqual({ mentionIds: [], mentionEveryone: false });
  });
  it('knows when everyone is meant', () => {
    expect(named('Lunch, @channel?', people)).toEqual({ mentionIds: [], mentionEveryone: true });
    expect(named('@channels', people).mentionEveryone).toBe(false);
    expect(mentionsIn('@channel', people)).toEqual([{ userId: null, label: 'channel' }]);
  });
  it('means both of two people with one name', () => {
    expect(named('Thanks @Bo', [...people, member('4', 'Bo')]).mentionIds).toEqual(['3', '4']);
  });
});
