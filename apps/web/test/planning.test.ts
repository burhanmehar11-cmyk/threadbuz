import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  const kept = new Map<string, string>();
  const localStorage = {
    get length() {
      return kept.size;
    },
    key: (index: number) => [...kept.keys()][index] ?? null,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
  };
  Object.assign(globalThis, { window: { addEventListener: () => undefined, matchMedia: () => ({ matches: false, addEventListener: () => undefined }) }, document: { documentElement: { classList: { toggle: () => undefined } }, querySelector: () => null }, localStorage });
});
import { DraftSync, suggestions, wallClock } from '../src/data/planning.ts';
import type { Api } from '../src/data/api.ts';
import { clearLocal, draftKey, readDraft, writeDraft } from '../src/lib/drafts.ts';
import { isQuiet } from '../src/lib/time.ts';
import { linkedMessage } from '../src/room/shared.ts';

const scope = { userId: 'u1', workspaceId: 'w1' };
const key = draftKey(scope, 'r1');
/** Stands for the server, and for what other devices do there. */
function there() {
  const kept = new Map<string, string>();
  const api = {
    get: () => Promise.resolve({ drafts: [...kept].map(([roomId, body]) => ({ roomId, rootId: null, body })) }),
    put: (_path: string, { roomId, body }: { roomId: string; body: string }) => Promise.resolve(void (body ? kept.set(roomId, body) : kept.delete(roomId))),
  };
  return { kept, sync: new DraftSync(api as unknown as Api, scope) };
}
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('drafts on several devices', () => {
  it('send what is written here and take what was written elsewhere', async () => {
    const { kept, sync } = there();
    sync.start();
    await vi.runAllTimersAsync();
    writeDraft(key, 'Hello');
    await vi.runAllTimersAsync();
    expect(kept.get('r1')).toBe('Hello');
    kept.set('r1', 'Hello from the phone');
    kept.set('r2', 'Another');
    await sync.pull();
    expect([readDraft(key), readDraft(draftKey(scope, 'r2'))]).toEqual(['Hello from the phone', 'Another']);
    // Sent on the phone, so it is gone here too.
    kept.delete('r1');
    await sync.pull();
    expect(readDraft(key)).toBe('');
    sync.stop();
  });
  it('never replace what somebody has changed here, and bring nothing back after signing out', async () => {
    const { kept, sync } = there();
    kept.set('r1', 'Old');
    sync.start();
    await vi.runAllTimersAsync();
    writeDraft(key, 'Being written');
    kept.set('r1', 'Changed elsewhere');
    await sync.pull();
    expect(readDraft(key)).toBe('Being written');
    await vi.runAllTimersAsync();
    expect(kept.get('r1')).toBe('Being written');
    const answer = sync.pull();
    clearLocal('u1');
    await answer;
    expect(readDraft(key)).toBe('');
    sync.stop();
  });
});

it('suggests times by the clock of the person, not of the machine', () => {
  const now = new Date('2026-03-27T23:30:00Z');
  expect(wallClock(now, 'Asia/Karachi')).toBe('2026-03-28T04:30');
  expect(suggestions('Asia/Karachi', now).map(({ at }) => at.local)).toEqual(['2026-03-28T05:30', '2026-03-28T07:30', '2026-03-29T09:00', '2026-03-30T09:00']);
});
it('is quiet on chosen days and in chosen hours', () => {
  const [saturday, monday] = [new Date(2026, 11, 26, 12), new Date(2026, 11, 28, 12)];
  expect([isQuiet(null, saturday, [6, 0]), isQuiet(null, monday, [6, 0]), isQuiet({ from: '11:00', to: '13:00' }, monday, [])]).toEqual([true, false, true]);
});
it('recognizes a link to a message of this workspace only', () => {
  const [ws, room, id] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
  const link = `https://app.test/w/${ws}/c/${room}?m=${id}`;
  expect(linkedMessage(`See ${link}.`, ws, 'https://app.test')).toBe(id);
  for (const other of [link.replace(ws, room), link.replace('app.test', 'evil.test'), `${link}9`, 'nothing']) expect(linkedMessage(other, ws, 'https://app.test')).toBeNull();
});
