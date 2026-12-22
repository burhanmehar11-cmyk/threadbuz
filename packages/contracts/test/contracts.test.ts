import { describe, expect, it } from 'vitest';
import { compareSeq, Email, maxSeq, normalizeRoomName, SendMessageInput, TimeZone } from '../src/index.ts';

describe('sequences', () => {
  it('compares 64-bit values without rounding', () => {
    expect(compareSeq('9007199254740993', '9007199254740992')).toBeGreaterThan(0);
    expect(compareSeq('10', '9')).toBeGreaterThan(0);
    expect(compareSeq('7', '7')).toBe(0);
    expect(maxSeq('99', '100')).toBe('100');
  });
});

describe('room names', () => {
  it.each([
    ['  #Sola Launch! ', 'sola-launch'],
    ['Design & Copy', 'design-copy'],
    ['ڈیزائن ٹیم', 'ڈیزائن-ٹیم'],
    ['--__x__--', 'x'],
    ['a/b:c', 'abc'],
    ['\u0000bad\u200b', 'bad'],
  ])('normalizes %j to %j', (input, expected) => expect(normalizeRoomName(input)).toBe(expected));
  it('is stable when applied twice', () => {
    for (const name of ['Sola Launch', 'Émile & Co.', '🎧 music']) expect(normalizeRoomName(normalizeRoomName(name))).toBe(normalizeRoomName(name));
  });
});

describe('message input', () => {
  const base = { clientMessageId: '72bcf844-53ca-4f3d-bf8b-7dac6ec75afa' };
  it('normalizes line endings and trims', () => {
    expect(SendMessageInput.parse({ ...base, body: ' a\r\nb \n' }).body).toBe('a\nb');
  });
  it('rejects an empty message without files', () => {
    expect(SendMessageInput.safeParse({ ...base, body: '   ' }).success).toBe(false);
    expect(SendMessageInput.safeParse({ ...base, body: '', fileIds: ['405d69bc-37ab-426b-b5d6-7e078396c70e'] }).success).toBe(true);
  });
  it('rejects more than 4,000 characters', () => {
    expect(SendMessageInput.safeParse({ ...base, body: 'x'.repeat(4000) }).success).toBe(true);
    expect(SendMessageInput.safeParse({ ...base, body: 'x'.repeat(4001) }).success).toBe(false);
  });
});

it('lowercases and trims email addresses', () => {
  expect(Email.parse('  Maya@Northstar.EXAMPLE ')).toBe('maya@northstar.example');
  expect(Email.safeParse('not-an-address').success).toBe(false);
});
it('accepts only real time zones', () => {
  expect(TimeZone.safeParse('Asia/Karachi').success).toBe(true);
  expect(TimeZone.safeParse('Mars/Olympus').success).toBe(false);
});
