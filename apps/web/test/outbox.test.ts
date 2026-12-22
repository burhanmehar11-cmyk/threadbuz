import type { SendMessageResult } from '@threadbuz/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Api } from '../src/data/api.ts';
import { Outbox } from '../src/data/outbox.ts';
import { dice, fakeApi, offline, Room } from './room.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** What a browser keeps between visits. */
function memory(limit = Infinity): Storage {
  const items = new Map<string, string>();
  return {
    get length() { return items.size; },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => { if (items.size >= limit) throw new DOMException('full', 'QuotaExceededError'); items.set(key, value); },
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
  };
}

type Answer = (body: string, tries: number) => 'ok' | 'lost' | ApiError;
/** A server that recognises repeats, and a queue in front of it. */
function setup(answer: Answer = () => 'ok', options: { storage?: Storage; room?: Room; took?: number } = {}) {
  const room = options.room ?? new Room();
  const requests: { at: number; body: string; id: string }[] = [];
  const shown: string[] = [];
  const api = fakeApi({ post: (async (path: string, input: { clientMessageId: string; body: string }) => {
    expect(path).toBe(`/rooms/${room.id}/messages`);
    requests.push({ at: Date.now(), body: input.body, id: input.clientMessageId });
    if (options.took) await new Promise((resolve) => setTimeout(resolve, options.took));
    const verdict = answer(input.body, requests.filter((request) => request.id === input.clientMessageId).length);
    if (verdict instanceof ApiError) throw verdict;
    const have = room.messages.find((message) => message.clientMessageId === input.clientMessageId);
    const message = have ?? room.write({ clientMessageId: input.clientMessageId, body: input.body, senderId: 'me' });
    if (verdict === 'lost') throw offline();
    return { messageId: message.id, seq: message.seq, duplicate: !!have, message } satisfies SendMessageResult;
  }) as Api['post'] });
  const storage = options.storage ?? memory();
  const outbox = new Outbox(api, { userId: 'me', workspaceId: 'here' }, (message) => void shown.push(message.body), storage);
  outbox.start();
  const say = (body: string, roomId = room.id) => outbox.add({ roomId, rootId: null, body, files: [], mentionIds: [] });
  return { room, requests, shown, storage, outbox, say, bodies: () => room.messages.map((message) => message.body), sent: () => requests.map((request) => request.body) };
}
const refused = (code: 'invalid' | 'not_found' | 'rate_limited' | 'unauthenticated', detail: { retryAfter?: number } = {}) => new ApiError(code as never, 'The server says no.', { status: 400, ...detail });

describe('messages on their way', () => {
  it('leave one after another, and are shown only until they have arrived', async () => {
    const { say, outbox, bodies, shown, storage, room } = setup(undefined, { took: 50 });
    for (const text of ['one', 'two', 'three']) say(text);
    expect(outbox.view(room.id, null, 'me').map((message) => [message.body, message.local?.state])).toEqual([['one', 'sending'], ['two', 'sending'], ['three', 'sending']]);
    expect(storage.length).toBe(3);
    await pass(200);
    expect(bodies()).toEqual(['one', 'two', 'three']);
    expect(shown).toEqual(['one', 'two', 'three']);
    expect(outbox.state.items).toEqual([]);
    expect(storage.length).toBe(0);
  });

  it('are repeated under the same id until the server confirms, without overtaking', async () => {
    const { say, requests, bodies, outbox } = setup((body, tries) => (body === 'one' && tries < 4 ? 'lost' : 'ok'));
    say('one');
    say('two');
    await pass(60_000);
    expect(requests.map((request) => request.body)).toEqual(['one', 'one', 'one', 'one', 'two']);
    expect(new Set(requests.slice(0, 4).map((request) => request.id)).size).toBe(1);
    expect(bodies()).toEqual(['one', 'two']);
    expect(outbox.state.items).toEqual([]);
    // Pauses grow, so a struggling server is not hammered.
    const pauses = requests.slice(1, 4).map((request, index) => request.at - requests[index]!.at);
    expect(pauses[2]).toBeGreaterThan(pauses[0]! * 2);
  });

  it('go on at once when the connection returns, or when another answer proves that they arrived', async () => {
    let up = false;
    const { say, sent, outbox, room } = setup(() => (up ? 'ok' : 'lost'));
    say('one');
    await pass(9000);
    const tries = sent().length;
    up = true;
    outbox.resume();
    await pass(0);
    expect(sent()).toHaveLength(tries + 1);

    up = false;
    say('two');
    say('three');
    await pass(0);
    up = true;
    // The event log shows "two" before its own answer came through.
    outbox.delivered(room.messages);
    await pass(0);
    expect(sent().slice(-2)).toEqual(['two', 'three']);
    expect(outbox.state.items).toEqual([]);
  });

  it('start every message with a short pause, whatever happened to the one before', async () => {
    const { say, requests, outbox, room } = setup((_, tries) => (tries < 3 ? 'lost' : 'ok'));
    say('one');
    await pass(2000);
    outbox.delivered(room.messages);
    say('two');
    await pass(1300);
    expect(requests.filter((request) => request.body === 'two')).toHaveLength(2);
  });

  it('stop at a refusal that repeating cannot change, and let the next one pass', async () => {
    const { say, outbox, bodies, room } = setup((body) => (body === 'bad' ? refused('invalid') : 'ok'));
    say('bad');
    say('good');
    await pass(1000);
    expect(bodies()).toEqual(['good']);
    expect(outbox.view(room.id, null, 'me')).toMatchObject([{ body: 'bad', local: { state: 'failed', error: 'The server says no.' } }]);
    outbox.discard(outbox.state.items[0]!.clientMessageId);
    expect(outbox.state.items).toEqual([]);
  });

  it('can be tried again by hand', async () => {
    let allowed = false;
    const { say, outbox, bodies } = setup(() => (allowed ? 'ok' : refused('not_found')));
    say('one');
    await pass(10);
    expect(outbox.state.items[0]).toMatchObject({ state: 'failed', error: 'This conversation is no longer available to you.' });
    allowed = true;
    outbox.retry(outbox.state.items[0]!.clientMessageId);
    await pass(10);
    expect(bodies()).toEqual(['one']);
  });

  it('wait as long as the server asks', async () => {
    const { say, requests } = setup((_, tries) => (tries === 1 ? refused('rate_limited', { retryAfter: 20 }) : 'ok'));
    say('one');
    await pass(19_000);
    expect(requests).toHaveLength(1);
    await pass(2000);
    expect(requests).toHaveLength(2);
  });

  it('do not hold up other conversations', async () => {
    const { say, outbox } = setup(() => 'lost');
    say('stuck');
    await pass(10);
    const other = new Room();
    const post = vi.fn(async () => ({ message: other.write({ body: 'elsewhere' }) }));
    const second = new Outbox(fakeApi({ post: post as unknown as Api['post'] }), { userId: 'me', workspaceId: 'here' }, () => undefined, memory());
    second.start();
    second.add({ roomId: other.id, rootId: null, body: 'elsewhere', files: [], mentionIds: [] });
    await pass(0);
    expect(post).toHaveBeenCalledTimes(1);
    expect(outbox.state.items).toHaveLength(1);
  });
});

describe('unsent messages and this browser', () => {
  it('survive closing the tab, and belong to one account and workspace', async () => {
    const storage = memory();
    const room = new Room();
    const before = setup(() => 'lost', { storage, room });
    before.say('one');
    before.say('two');
    await pass(10);
    before.outbox.stop();
    storage.setItem('threadbuz.unsent.v1:someone-else:here:x', JSON.stringify({ clientMessageId: crypto.randomUUID(), body: 'Not mine' }));
    storage.setItem('threadbuz.unsent.v1:me:here:broken', '{');
    await pass(60_000);
    expect(before.requests).toHaveLength(1);

    const after = setup(undefined, { storage, room });
    await pass(10);
    // The server had already stored the first one. Its repeat did not create another.
    expect(after.bodies()).toEqual(['one', 'two']);
    expect(after.outbox.state.items).toEqual([]);
  });

  it('are not sent by themselves long after they were written', async () => {
    const storage = memory();
    const room = new Room();
    const before = setup(() => refused('unauthenticated'), { storage, room });
    before.say('Are you still there?');
    await pass(10);
    before.outbox.stop();
    await pass(11 * 60_000);
    const after = setup(undefined, { storage, room });
    await pass(10);
    expect(after.requests).toEqual([]);
    expect(after.outbox.state.items[0]).toMatchObject({ state: 'failed', error: 'This wasn’t sent yet.' });
    after.outbox.retry(after.outbox.state.items[0]!.clientMessageId);
    await pass(10);
    expect(after.bodies()).toEqual(['Are you still there?']);
  });

  it('disappear in every tab once one of them has delivered them', async () => {
    const page = new EventTarget();
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
    vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
    const { say, outbox } = setup(() => 'lost');
    say('one');
    await pass(10);
    const key = `threadbuz.unsent.v1:me:here:${outbox.state.items[0]!.clientMessageId}`;
    page.dispatchEvent(Object.assign(new Event('storage'), { key: 'something else', newValue: null }));
    expect(outbox.state.items).toHaveLength(1);
    page.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: null }));
    expect(outbox.state.items).toEqual([]);
  });

  it('are still sent when the browser has no room to keep them', async () => {
    const { say, bodies } = setup(undefined, { storage: memory(0) });
    say('one');
    await pass(10);
    expect(bodies()).toEqual(['one']);
  });
});

it('delivers everything once and in order, whatever the network does', async () => {
  for (let seed = 1; seed <= 200; seed++) {
    const random = dice(seed);
    let rough = true;
    const test = setup(() => (!rough || random() < 0.5 ? 'ok' : random() < 0.7 ? 'lost' : offline()), { took: random() * 300 });
    const written = Array.from({ length: 12 }, (_, index) => `${index}`);
    for (const text of written) {
      test.say(text);
      if (random() < 0.2) test.outbox.resume();
      if (random() < 0.2) test.outbox.delivered(test.room.messages);
      await pass(random() * 2000);
    }
    rough = false;
    await pass(120_000);
    expect(test.bodies(), `seed ${seed}`).toEqual(written);
    expect(test.outbox.state.items, `seed ${seed}`).toEqual([]);
    test.outbox.stop();
  }
});
