import type { Message } from '@threadbuz/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/data/api.ts';
import { Feed } from '../src/data/feed.ts';
import { absorb, countAfter, extend, fresh } from '../src/data/timeline.ts';
import { dice, fakeApi, offline, Room } from './room.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const direct = (room: Room) => fakeApi({ get: (async (path: string) => room.answer(path)) as Api['get'] });
const filled = (count: number) => {
  const room = new Room();
  for (let n = 0; n < count; n++) room.write();
  return room;
};
const bodies = (messages: readonly Message[]) => messages.map((message) => message.body);

describe('the loaded part of a conversation', () => {
  const room = filled(10);
  const [older, middle, newer] = [room.messages.slice(0, 3), room.messages.slice(3, 7), room.messages.slice(7)];
  const loaded = { messages: middle, hasOlder: true, hasNewer: true };

  it('leaves out what lies beyond a gap, and takes it with the page that closes the gap', () => {
    expect(absorb(loaded, [...older, ...newer])).toBe(loaded);
    expect(extend(loaded, older, { hasOlder: false }).messages).toEqual([...older, ...middle]);
    expect(extend(loaded, newer, { hasNewer: false }).messages).toEqual([...middle, ...newer]);
  });
  it('keeps the later copy, in whatever order the copies arrive', () => {
    const target = middle[1]!;
    const later = { ...target, body: 'Edited', updatedSeq: '40' };
    const latest = { ...target, body: 'Edited again', updatedSeq: '41' };
    expect(absorb(absorb(loaded, [latest]), [later, target]).messages[1]).toEqual(latest);
  });
  it('sorts late arrivals and returns the same object when nothing changed', () => {
    const open = { messages: [middle[0]!, middle[2]!], hasOlder: false, hasNewer: false };
    expect(absorb(open, [middle[3]!, middle[1]!]).messages).toEqual(middle);
    expect(absorb(open, structuredClone(open.messages))).toBe(open);
  });
  it('counts what others wrote after a position', () => {
    const messages = [...middle, { ...middle[0]!, id: 'mine', seq: '50', senderId: 'me' }, { ...middle[0]!, id: 'gone', seq: '51', deletedAt: 'x' }];
    expect(countAfter(messages, middle[1]!.seq, 'me')).toBe(2);
  });
});

describe('asking one question at a time', () => {
  it('shares one more run between all calls made meanwhile', async () => {
    let runs = 0;
    const ask = fresh(async () => {
      runs++;
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const all = [ask(), ask(), ask(), ask()];
    expect(runs).toBe(1);
    await pass(50);
    await Promise.all(all);
    expect(runs).toBe(2);
  });
  it('runs again after a failure', async () => {
    let runs = 0;
    const ask = fresh(() => (runs++ ? Promise.resolve() : Promise.reject(new Error('no'))));
    await expect(ask()).rejects.toThrow('no');
    await ask();
    expect(runs).toBe(2);
  });
});

describe('one conversation in a tab', () => {
  it('shows new, edited and deleted messages, and replies in their thread', async () => {
    const room = filled(3);
    const feed = new Feed(direct(room), room.id);
    await feed.open();
    const [first, second] = room.messages as [Message, Message];
    room.edit(first.id, 'Corrected');
    room.remove(second.id);
    room.write({ body: 'New' });
    const reply = room.write({ rootId: first.id, body: 'A reply' });
    await feed.hint(String(room.head));
    expect(feed.state.messages).toEqual(room.roots());
    expect(bodies(feed.state.messages)).toEqual(['Corrected', '', 'Message 3', 'New']);
    expect(feed.state.messages[0]).toMatchObject({ replyCount: 1 });
    await feed.openThread(first.id);
    expect(feed.state.thread).toMatchObject({ status: 'ready', root: { body: 'Corrected' }, messages: [{ id: reply.id }] });
    room.write({ rootId: first.id, body: 'Another reply' });
    await feed.hint(String(room.head));
    expect(bodies(feed.state.thread!.messages)).toEqual(['A reply', 'Another reply']);
    expect(feed.state.thread!.root).toMatchObject({ replyCount: 2 });
  });

  it('starts over when the log no longer reaches back', async () => {
    const room = filled(5);
    const feed = new Feed(direct(room), room.id);
    await feed.open();
    await feed.openThread(room.messages[0]!.id);
    for (let n = 0; n < 80; n++) room.write();
    room.forgotten = room.head - 10;
    await feed.check();
    expect(feed.state.messages).toEqual(room.roots().slice(-50));
    expect(feed.state).toMatchObject({ hasOlder: true, hasNewer: false, thread: { status: 'ready' } });
  });

  it('opens around an old message without pretending to know the present', async () => {
    const room = filled(200);
    const feed = new Feed(direct(room), room.id);
    await feed.open(room.messages[60]!.id);
    expect(feed.state).toMatchObject({ hasOlder: true, hasNewer: true });
    const shown = feed.state.messages.length;
    room.write({ body: 'Far ahead' });
    room.edit(room.messages[60]!.id, 'Changed here');
    await feed.hint(String(room.head));
    expect(feed.state.messages).toHaveLength(shown);
    expect(bodies(feed.state.messages)).toContain('Changed here');
    while (feed.state.hasNewer) await feed.loadNewer();
    expect(feed.state.messages.at(-1)!.body).toBe('Far ahead');
    // A link to a message that no longer exists shows the room and says so.
    await expect(feed.load(crypto.randomUUID())).rejects.toMatchObject({ code: 'not_found' });
    expect(feed.state.messages).toEqual(room.roots().slice(-50));
  });

  it('forgets everything when access ends, also what is still on its way', async () => {
    const room = filled(3);
    let refused = false;
    const feed = new Feed(fakeApi({ get: (async (path: string) => {
      const page = refused ? new Room().answer(path) : room.answer(path);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return page;
    }) as Api['get'] }), room.id);
    void feed.open();
    await pass(50);
    void feed.check();
    feed.purge();
    await pass(50);
    expect(feed.state).toMatchObject({ status: 'gone', messages: [], thread: null });
    void feed.load();
    await pass(50);
    expect(feed.state.status).toBe('ready');
    refused = true;
    void feed.check();
    await pass(50);
    expect(feed.state).toMatchObject({ status: 'gone', messages: [] });
  });

  it('never asks again by itself after loading more failed', async () => {
    const room = filled(120);
    let down = false;
    let asked = 0;
    const feed = new Feed(fakeApi({ get: (async (path: string) => {
      asked++;
      if (down) throw offline();
      return room.answer(path);
    }) as Api['get'] }), room.id);
    await feed.open();
    down = true;
    asked = 0;
    await feed.loadOlder();
    expect(feed.state).toMatchObject({ moreFailed: true, loadingOlder: false, status: 'ready' });
    expect(asked).toBe(1);
    down = false;
    await feed.loadOlder();
    expect(feed.state).toMatchObject({ moreFailed: false, hasOlder: true });
    expect(feed.state.messages).toHaveLength(100);
  });

  it('ends with exactly what the server has, whatever the network does', async () => {
    let lost = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const random = dice(seed);
      const room = filled(Math.floor(random() * 160));
      let rough = true;
      const slow = () => new Promise((resolve) => setTimeout(resolve, random() * 150));
      const feed = new Feed(fakeApi({ get: (async (path: string) => {
        await slow();
        if (rough && random() < 0.12) throw (lost++, offline());
        const page = structuredClone(room.answer(path));
        await slow();
        if (rough && random() < 0.12) throw (lost++, offline());
        return page;
      }) as Api['get'] }), room.id);
      feed.subscribe(() => {
        const seqs = feed.state.messages.map((message) => Number(message.seq));
        if (seqs.some((seq, index) => index && seq <= seqs[index - 1]!)) throw new Error(`seed ${seed}: out of order or repeated`);
      });
      const any = () => room.messages[Math.floor(random() * room.messages.length)];
      void feed.open();
      for (let step = 0; step < 120; step++) {
        const action = random();
        const target = any();
        if (action < 0.35) room.write(random() < 0.25 && target ? { rootId: target.rootId ?? target.id } : {});
        else if (action < 0.45 && target) room.edit(target.id, `Edited in step ${step}`);
        else if (action < 0.5 && target) room.remove(target.id);
        else if (action < 0.6) void feed.loadOlder();
        else if (action < 0.65) void feed.loadNewer();
        else if (action < 0.69 && target) void feed.load(target.rootId ?? target.id);
        else if (action < 0.72) void feed.load();
        else if (action < 0.77 && target) void feed.openThread(target.rootId ?? target.id);
        else if (action < 0.79) feed.closeThread();
        else if (action < 0.82) void feed.loadOlderReplies();
        else if (action < 0.83) room.forgotten = Math.floor(random() * room.head);
        // Some signals are lost, and some arrive long after their change.
        if (random() < 0.6) {
          const seq = String(room.head);
          setTimeout(() => void feed.hint(seq, random() < 0.9), random() * 300);
        }
        await pass(random() * 60);
      }
      // The network recovers, and the regular check comes round.
      await pass(2000);
      rough = false;
      void feed.check();
      await pass(20_000);

      const { status, messages, hasOlder, hasNewer, thread } = feed.state;
      expect(status, `seed ${seed}`).toBe('ready');
      const roots = room.roots();
      const from = messages.length ? roots.findIndex((message) => message.id === messages[0]!.id) : 0;
      expect(messages, `seed ${seed}`).toEqual(roots.slice(from, from + messages.length));
      expect({ hasOlder, hasNewer }, `seed ${seed}`).toEqual({ hasOlder: from > 0, hasNewer: from + messages.length < roots.length });
      if (thread?.status === 'ready') {
        const replies = room.replies(thread.rootId);
        expect(thread.messages, `seed ${seed}, thread`).toEqual(replies.slice(replies.length - thread.messages.length));
        expect(thread.root, `seed ${seed}, root`).toEqual(room.messages.find((message) => message.id === thread.rootId));
      }
    }
    expect(lost).toBeGreaterThan(500);
  });
});
