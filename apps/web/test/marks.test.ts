import type { Message } from '@threadbuz/contracts';
import { describe, expect, it } from 'vitest';
import type { Api } from '../src/data/api.ts';
import { Marks, withReaction } from '../src/data/marks.ts';
import { listed } from '../src/lib/activity.ts';

const ME = 'me';
const message = (over: Partial<Message> = {}) => ({ id: 'm1', reactions: [], pinned: false, saved: false, ...over }) as unknown as Message;
function desk() {
  const asked: { call: string; answer: (message: Message) => void; refuse: () => void }[] = [];
  const ask = (method: string) => (path: string, body?: unknown) =>
    new Promise((answer, reject) => asked.push({ call: `${method} ${decodeURIComponent(path)}${body ? ` ${JSON.stringify(body)}` : ''}`, answer, refuse: () => reject(new Error('no')) }));
  const shown: Message[] = [];
  const marks = new Marks({ put: ask('PUT'), del: ask('DELETE') } as unknown as Api, ME, (item) => shown.push(item));
  return { asked, shown, marks };
}
const tick = () => new Promise((done) => setTimeout(done));

describe('reactions, pins and saved messages', () => {
  it('counts people, not clicks', () => {
    const one = withReaction(message(), '👍', ME, true);
    expect(one.reactions).toEqual([{ emoji: '👍', count: 1, mine: true, userIds: [ME] }]);
    expect(withReaction(one, '👍', ME, true)).toBe(one);
    expect(withReaction(one, '👍', ME, false).reactions).toEqual([]);
    const both = withReaction(message({ reactions: [{ emoji: '👍', count: 1, mine: false, userIds: ['zoe'] }] }), '👍', ME, true);
    expect(both.reactions).toEqual([{ emoji: '👍', count: 2, mine: true, userIds: ['zoe', ME] }]);
  });
  it('shows a click at once and sends one change after the other', async () => {
    const { asked, shown, marks } = desk();
    const done = marks.react(message(), '👍');
    expect(shown.at(-1)!.reactions[0]).toMatchObject({ count: 1, mine: true });
    const undone = marks.react(shown.at(-1)!, '👍');
    expect(shown.at(-1)!.reactions).toEqual([]);
    await tick();
    expect(asked.map(({ call }) => call)).toEqual(['PUT /messages/m1/reactions/👍']);
    asked[0]!.answer(message({ revision: 2 }));
    await done;
    // The first answer is already out of date and must not bring the reaction back.
    expect(shown.at(-1)!.reactions).toEqual([]);
    await tick();
    expect(asked[1]!.call).toBe('DELETE /messages/m1/reactions/👍');
    asked[1]!.answer(message({ revision: 3 }));
    await undone;
    expect(shown.at(-1)!.revision).toBe(3);
  });
  it('takes back what was refused', async () => {
    const { asked, shown, marks } = desk();
    const done = marks.save(message(), 'open');
    expect(shown.at(-1)!.saved).toBe(true);
    await tick();
    expect(asked[0]!.call).toBe('PUT /messages/m1/saved {"state":"open"}');
    asked[0]!.refuse();
    await expect(done).rejects.toThrow('no');
    expect(shown.at(-1)!.saved).toBe(false);
  });
  it('names a few people and counts the rest', () => {
    expect([listed(['Zoe']), listed(['Zoe', 'Leo']), listed(['Zoe', 'Leo', 'Maya', 'Ayaan'])]).toEqual(['Zoe', 'Zoe and Leo', 'Zoe, Leo and 2 others']);
  });
});
