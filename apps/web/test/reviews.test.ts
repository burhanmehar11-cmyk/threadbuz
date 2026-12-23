import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bootstrap, Deliverable, Message, Room } from '@threadbuz/contracts';
import { keepRequest, requestQuery, versionPicture } from '../src/data/reviews.ts';
import { queryClient } from '../src/data/session.ts';
import type { WorkspaceStore } from '../src/data/workspace.ts';
import { decisionLine, mayShare, obstacleTo, reviewsOf, reviewStatus } from '../src/lib/reviews.ts';
import { plainText } from '../src/lib/richtext.ts';
import { parsePlace } from '../src/pages/workspace/context.ts';

vi.hoisted(() => void Object.assign(globalThis, { window: new EventTarget() }));

const boot = (change: { ready?: boolean; sharing?: boolean; role?: string; canShare?: boolean } = {}) =>
  ({
    me: { role: change.role ?? 'member', canShare: change.canShare ?? false },
    workspace: { sharingEnabled: change.sharing ?? true },
    reviews: { ready: change.ready ?? true, action: 0 },
  }) as Bootstrap;
const room = (sharingEnabled = true) => ({ sharingEnabled }) as Room;

describe('what stands between a message and a client', () => {
  it('is named one thing at a time, beginning with what has to be done first', () => {
    expect(obstacleTo(boot(), room())).toBeNull();
    expect(obstacleTo(boot({ ready: false, sharing: false }), room(false))).toBe('mail');
    expect(obstacleTo(boot({ sharing: false }), room(false))).toBe('workspace');
    expect(obstacleTo(boot(), room(false))).toBe('channel');
  });
  it('is not a question for owners and admins, but for members it is one', () => {
    expect([boot({ role: 'owner' }), boot({ role: 'admin' }), boot({ canShare: true }), boot()].map(mayShare)).toEqual([true, true, true, false]);
  });
  it('is a missing mail service when the server is older than this page', () => {
    const { reviews: _, ...older } = boot();
    expect(reviewStatus(older as Bootstrap)).toEqual({ ready: false, action: 0 });
    expect(reviewsOf({ id: 'one' } as Message)).toEqual([]);
  });
});

describe('a decision in the conversation', () => {
  it('says what was decided on, and by whom without a name nobody here knows', () => {
    const notice = { deliverableId: 'd', versionId: 'v', ordinal: 2, title: 'Launch post', feedback: '' };
    expect(decisionLine({ ...notice, outcome: 'approved' })).toBe('The client approved version 2 of “Launch post”');
    expect(decisionLine({ ...notice, outcome: 'changes_requested' })).toBe('The client asks for changes to version 2 of “Launch post”');
  });
});

describe('the text of a message as a caption', () => {
  it.each([
    ['*A little sunshine* in every ~old~ `sip`', 'A little sunshine in every old sip'],
    ['Read\n> what they _said_\n> twice\nand answer', 'Read\nwhat they said\ntwice\nand answer'],
    ['- one\n- **two**', '• one\n• two'],
    ['See https://sola.example/a?b=1.', 'See https://sola.example/a?b=1.'],
    ['   \n', ''],
  ])('%j is %j', (body, text) => expect(plainText(body)).toBe(text));
  it('keeps the names it mentions', () => {
    expect(plainText('For @Maya Chen: *final*', [{ userId: 'maya', label: 'Maya Chen' }])).toBe('For @Maya Chen: final');
  });
});

describe('addresses', () => {
  it.each([
    ['', { kind: 'reviews', tab: 'requests' }],
    ['/clients', { kind: 'reviews', tab: 'clients' }],
    ['/0190-ab', { kind: 'review', id: '0190-ab' }],
    ['/0190-ab/more', { kind: 'missing' }],
  ])('/reviews%s', (rest, place) => expect(parsePlace(`/w/one/reviews${rest}`, 'one')).toEqual(place));
});

describe('a request on the screen', () => {
  let answer: (deliverable: Deliverable) => void;
  const store = { id: 'w', userId: 'u', state: { connection: 'live' }, reviewsChanged: vi.fn(), api: { get: () => new Promise((resolve) => (answer = resolve)) } } as unknown as WorkspaceStore;
  const request = (state: string, change: object = {}) => ({ id: 'd', versions: [{ id: 'v', state, revision: 1, letter: null, sentAt: null, createdAt: new Date().toISOString(), ...change }] }) as unknown as Deliverable;
  beforeEach(() => queryClient.clear());

  it('is not taken back by an answer that is older than the change', async () => {
    const asked = queryClient.fetchQuery(requestQuery(store, 'd')).catch(() => null);
    keepRequest(store, request('pending'));
    answer(request('draft'));
    await asked;
    expect(queryClient.getQueryData<Deliverable>(requestQuery(store, 'd').queryKey)!.versions[0]!.state).toBe('pending');
    expect(store.reviewsChanged).toHaveBeenCalledOnce();
  });
  it('is looked at again while its letter is on the way, but not all day and not while everybody is gone', () => {
    const every = (deliverable: Deliverable, connection = 'live') =>
      (requestQuery({ ...store, state: { connection } } as WorkspaceStore, 'd').refetchInterval as (query: object) => number | false)({ state: { data: deliverable } });
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    expect(every(request('pending', { letter: 'sent' }))).toBe(false);
    expect(every(request('pending', { letter: 'queued', sentAt: minutesAgo(0) }))).toBe(2000);
    expect(every(request('pending', { letter: 'queued', sentAt: minutesAgo(5) }))).toBe(30_000);
    expect(every(request('pending', { letter: 'queued', sentAt: minutesAgo(0) }), 'resting')).toBe(false);
  });
  it('shows a new picture under a new address', () => {
    expect(versionPicture(store, { id: 'v', revision: 1 })).not.toBe(versionPicture(store, { id: 'v', revision: 2 }));
  });
});
