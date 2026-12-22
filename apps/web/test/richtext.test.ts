import { describe, expect, it } from 'vitest';
import { isEmojiOnly, parseInline, parseMessage, plainPreview, type Inline } from '../src/lib/richtext.ts';

const flat = (nodes: Inline[]): string => nodes.map((node) => {
  if (node.type === 'text' || node.type === 'code') return node.type === 'code' ? `\`${node.text}\`` : node.text;
  if (node.type === 'link') return `<${node.href}>`;
  if (node.type === 'mention') return `{${node.label}}`;
  return `(${node.type} ${flat(node.children)})`;
}).join('');
const inline = (text: string, mentions: { userId: string | null; label: string }[] = []) => flat(parseInline(text, mentions));

describe('inline formatting', () => {
  it.each([
    ['keep it short: **A little sunshine.**', 'keep it short: (bold A little sunshine.)'],
    ['*bold* _it_ ~no~ `x*y*`', '(bold bold) (italic it) (strike no) `x*y*`'],
    ['**bold _both_**', '(bold bold (italic both))'],
    ['2 * 3 * 4 and snake_case_name', '2 * 3 * 4 and snake_case_name'],
    ['** not bold **', '** not bold **'],
    ['unclosed **bold', 'unclosed **bold'],
    ['~~ ~ ~~', '~~ ~ ~~'],
    ['a`b', 'a`b'],
  ])('%j', (input, expected) => expect(inline(input)).toBe(expected));

  it('keeps markup as text', () => {
    expect(parseInline('<img src=x onerror=alert(1)>', [])).toEqual([{ type: 'text', text: '<img src=x onerror=alert(1)>' }]);
  });
  it('links only http addresses and leaves sentence punctuation outside', () => {
    expect(inline('see https://example.com/a?b=1&c=(d). ok')).toBe('see <https://example.com/a?b=1&c=(d)>. ok');
    expect(inline('(https://example.com)')).toBe('(<https://example.com>)');
    expect(inline('javascript:alert(1) data:text/html,x')).toBe('javascript:alert(1) data:text/html,x');
    expect(inline('https:// http://')).toBe('https:// http://');
    expect(inline('xhttps://example.com')).toBe('xhttps://example.com');
  });
  it('highlights only people the server says were mentioned, longest name first', () => {
    const people = [{ userId: '1', label: 'Ann' }, { userId: '2', label: 'Ann Lee' }, { userId: null, label: 'channel' }];
    expect(inline('@Ann Lee and @Ann, @channel @Nobody a@Ann', people)).toBe('{Ann Lee} and {Ann}, {channel} @Nobody a@Ann');
    expect(inline('@Anne', people)).toBe('@Anne');
  });
  it('stays fast on hostile input', () => {
    const start = performance.now();
    for (const text of ['*'.repeat(4000), '_a'.repeat(2000), '`'.repeat(3999), 'http://'.repeat(570), '@A'.repeat(2000), '**a '.repeat(1000)]) parseMessage(text, [{ userId: '1', label: 'A' }]);
    expect(performance.now() - start).toBeLessThan(400);
  });
});

describe('blocks', () => {
  it('reads code, quotes and lists', () => {
    expect(parseMessage('```js\nconst a = 1;\n```\n> quoted\n• one\n- two\nend').map((block) => block.type)).toEqual(['code', 'quote', 'list', 'line']);
    expect(parseMessage('```\n**raw**\n```')[0]).toEqual({ type: 'code', text: '**raw**' });
    expect(parseMessage('```never closed')[0]?.type).toBe('line');
  });
});

it('makes one-line previews', () => {
  expect(plainPreview('**Hello**\n  _there_ `code`')).toBe('Hello there code');
  expect([...plainPreview('🎧'.repeat(200), 10)]).toHaveLength(10);
});
it('recognizes short emoji-only messages', () => {
  expect(isEmojiOnly('🎉')).toBe(true);
  expect(isEmojiOnly('👍🏽 ❤️')).toBe(true);
  expect(isEmojiOnly('ok 🎉')).toBe(false);
  expect(isEmojiOnly('123')).toBe(false);
  expect(isEmojiOnly('🎉🎉🎉🎉')).toBe(false);
});
